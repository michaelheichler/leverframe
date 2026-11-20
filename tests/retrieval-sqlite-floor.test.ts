import { expect, it } from 'vitest';

// Because Vite 5 drops the prefix and sqlite exists only as node:sqlite.
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');

it('ranks FTS5 matches by bm25 on the built-in SQLite and excludes rows without the term', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE VIRTUAL TABLE docs USING fts5(body)');
    const insert = db.prepare('INSERT INTO docs (rowid, body) VALUES (?, ?)');
    insert.run(1, 'term term');
    insert.run(2, 'term filler');
    insert.run(3, 'other');

    const rows = db
      .prepare('SELECT rowid AS id, bm25(docs) AS score FROM docs WHERE docs MATCH ? ORDER BY bm25(docs), rowid')
      .all('term') as { id: number; score: number }[];

    expect(rows.map(row => row.id)).toEqual([1, 2]);
    expect(rows[0].score).toBeLessThan(rows[1].score);
  } finally {
    db.close();
  }
});

it.each([
  ['retrying', 'retry'],
  ['processes', 'process'],
])('matches %s against a stored %s with the porter unicode61 tokenizer', (query, stored) => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("CREATE VIRTUAL TABLE docs USING fts5(body, tokenize='porter unicode61')");
    const insert = db.prepare('INSERT INTO docs (rowid, body) VALUES (?, ?)');
    insert.run(1, stored);
    insert.run(2, 'unrelated');

    const rows = db.prepare('SELECT rowid AS id FROM docs WHERE docs MATCH ?').all('"' + query + '"') as { id: number }[];

    expect(rows.map(row => row.id)).toEqual([1]);
  } finally {
    db.close();
  }
});
