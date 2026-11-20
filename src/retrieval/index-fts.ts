import { Worker } from 'node:worker_threads';
import type { IndexFileRecord } from './index-store.js';

interface Location { path: string; startLine: number; endLine: number }

const stopwords = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'does', 'for', 'from', 'how',
  'i', 'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'what', 'when',
  'where', 'which', 'why', 'with',
]);

function vocabulary(text: string, limit: number): string[] {
  const terms = new Set<string>();
  for (const [word] of text.matchAll(/[\p{L}\p{N}_]+/gu)) {
    const split = word.replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    for (const term of [word, ...split.split(/[ _]+/)]) {
      const lower = term.toLowerCase();
      if (lower && lower.length <= 64) terms.add(lower);
      if (terms.size === limit) return [...terms];
    }
  }
  return [...terms];
}

export function makeIndexRecord(path: string, sha256: string, text: string): IndexFileRecord {
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
  const pathTerms = vocabulary(path, 32).map(term => 'p:' + term);
  const chunks: IndexFileRecord['chunks'] = [];
  for (let offset = 0; offset < lines.length; offset += 30) {
    const body = lines.slice(offset, offset + 40).join('\n');
    if (!body.trim()) continue;
    const declaration =
      /\b(?:class|function|def|fn|func|const|let|type|interface|struct|enum)\s+([\p{L}_$][\p{L}\p{N}_$]*)/gu;
    const names = [...body.matchAll(declaration)].map(match => match[1]);
    const definitions = vocabulary(names.join(' '), 64).map(term => 'd:' + term);
    chunks.push({ startLine: offset + 1, endLine: Math.min(offset + 40, lines.length),
      terms: [...pathTerms, ...definitions, ...vocabulary(body, 256)] });
    if (offset + 40 >= lines.length) break;
  }
  return { path, sha256, chunks };
}

const workerSource = `
import { parentPort } from 'node:worker_threads';
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const db = new DatabaseSync(':memory:');
db.exec([
  'PRAGMA temp_store=MEMORY',
  'PRAGMA max_page_count=16384',
  'CREATE VIRTUAL TABLE hits USING fts5(p,d,b,path UNINDEXED,startLine UNINDEXED,endLine UNINDEXED)',
  'CREATE TABLE files(path TEXT PRIMARY KEY, first INTEGER, last INTEGER)',
].join(';'));
const insert = db.prepare('INSERT INTO hits VALUES(?,?,?,?,?,?)');
const span = db.prepare('SELECT first,last FROM files WHERE path=?');
const forget = db.prepare('DELETE FROM files WHERE path=?');
const clear = db.prepare('DELETE FROM hits WHERE rowid BETWEEN ? AND ?');
const save = db.prepare('INSERT INTO files VALUES(?,?,?)');
const search = db.prepare(
  'SELECT path,startLine,endLine FROM hits WHERE hits MATCH ? ' +
  'ORDER BY bm25(hits,12,8,1),path,startLine LIMIT 32'
);
function update(path, chunks) {
  db.exec('BEGIN');
  try {
    const old = span.get(path);
    if (old) { clear.run(old.first, old.last); forget.run(path); }
    let first, last;
    for (const chunk of chunks) {
      const columns = [[], [], []];
      for (const term of chunk.terms) {
        if (term.startsWith('p:')) columns[0].push(term.slice(2));
        else if (term.startsWith('d:')) columns[1].push(term.slice(2));
        else columns[2].push(term);
      }
      last = insert.run(...columns.map(terms => terms.join(' ')),path,chunk.startLine,chunk.endLine).lastInsertRowid;
      first ??= last;
    }
    if (first !== undefined) save.run(path,first,last);
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
parentPort.on('message', ({ id, op, value }) => {
  try {
    let rows = [];
    if (op === 'search') rows = search.all(value);
    if (op === 'replace') update(value.path,value.chunks);
    if (op === 'remove') update(value,[]);
    parentPort.postMessage({ id, rows });
  } catch { parentPort.postMessage({ id, error: true }); }
});
parentPort.postMessage({ id: 0, rows: [] });
`;

export async function openIndexFts() {
  const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(workerSource)), { execArgv: [] });
  const pending = new Map<number, { resolve(rows: Location[]): void; reject(error: Error): void }>();
  let next = 0;
  let stopped = false;
  function stop() {
    stopped = true;
    for (const callback of pending.values()) callback.reject(new Error('Retrieval worker stopped'));
    pending.clear();
  }
  worker.on('error', stop).on('exit', stop).on('message', ({ id, error, rows }) => {
    const callback = pending.get(id);
    pending.delete(id);
    if (error) callback?.reject(new Error('Retrieval index operation failed'));
    else callback?.resolve(rows);
  });
  function request(op?: string, value?: unknown): Promise<Location[]> {
    return new Promise((resolve, reject) => {
      if (stopped) throw new Error('Retrieval worker stopped');
      const id = next++;
      if (op) worker.postMessage({ id, op, value });
      pending.set(id, { resolve, reject });
    });
  }
  await request();
  return {
    async replace(record: IndexFileRecord) { await request('replace', record); },
    async remove(path: string) { await request('remove', path); },
    async search(query: string): Promise<Location[]> {
      const terms = new Set<string>();
      for (const [word] of query.slice(0, 2048).toLowerCase().matchAll(/[\p{L}\p{N}_]+/gu)) {
        if (word.length <= 64 && !stopwords.has(word)) terms.add(word);
        if (terms.size === 16) break;
      }
      return terms.size ? request('search', [...terms].map(term => '"' + term + '"').join(' OR ')) : [];
    },
    async close() { stop(); await worker.terminate(); },
  };
}
