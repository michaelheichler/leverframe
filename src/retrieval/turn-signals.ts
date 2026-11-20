import { relative, resolve } from 'node:path';
import { indexPath } from './index-admission.js';
import type { WorkspaceIndex } from './workspace-index.js';

export interface ToolPair { sessionId: string; toolUseId: string; name: string; input: Record<string,unknown>; isError: boolean; output: string }
export interface SignalRange { startLine: number; endLine: number }
export interface PathSignal { path: string; weight: number; ranges: readonly SignalRange[] }
export interface TurnSignalSnapshot { paths: readonly PathSignal[]; terms: readonly string[] }
export interface TurnSignalsOptions { root: string; index?: Pick<WorkspaceIndex,'observe'> }
export interface TurnSignals { beginTurn(id: string): void; record(pair: ToolPair): void; snapshot(id: string): TurnSignalSnapshot }
interface Observation { turn: number; path?: string; term?: string; weight: number; range?: SignalRange }
interface Session { turn: number; seen: Set<string>; rows: Observation[] }
function remember(session: Session, row: Omit<Observation,'turn'>) {
  const prior = session.rows.find(r => r.turn === session.turn && r.path === row.path && r.term === row.term);
  if (prior) { if (row.weight >= prior.weight) Object.assign(prior,row); return; }
  session.rows.push({...row, turn:session.turn});
  if (session.rows.length > 64) session.rows.shift();
}
function tokenLike(token: string) {
  if (/^(?:sk-ant-|sk-(?!ant-)|ghp_|gho_|github_pat_|npm_|glpat-|rk_live_|sk_live_)[A-Za-z0-9_-]{20,}/.test(token)) return true;
  if (token.startsWith('AKIA')) return /^AKIA[A-Z0-9]{16}$/.test(token);
  if (token.startsWith('AIza')) return /^AIza[A-Za-z0-9_-]{30,}/.test(token);
  if (/^(?:xoxb-|xoxp-)[A-Za-z0-9-]{10,}/.test(token)) return true;
  if (/^eyJ[\w-]*\.[\w-]+\.[\w-]+/.test(token) || /^[\da-f]{32,}$/i.test(token)) return true;
  if (!/^[A-Za-z0-9]{20,}$/.test(token)) return false;
  const digitRuns = token.match(/\d+/g)?.length ?? 0;
  if (digitRuns >= 4 && /[a-z]/.test(token) && /[A-Z]/.test(token)) return true;
  return token.length >= 32 && new Set(token).size >= 12 && (digitRuns > 0 || /[A-Z]/.test(token) && /[a-z]/.test(token));
}
function words(session: Session, text: string) {
  const tokens = text.slice(0,1024).replace(/\\[bBdDsSwW]/g,' ').match(/[A-Za-z0-9_./+=-]+/g) ?? [];
  const terms = new Set<string>();
  for (const token of tokens) {
    if (tokenLike(token)) continue;
    for (const term of token.toLowerCase().match(/[a-z_][a-z_0-9]*/g) ?? []) {
      if (term.length >= 2 && term.length <= 48) terms.add(term);
      if (terms.size === 8) break;
    }
    if (terms.size === 8) break;
  }
  for (const term of terms) remember(session,{term,weight:1});
}
function workspacePath(root: string, value: unknown) {
  if (typeof value !== 'string' || value.length > 4096) return;
  const path = relative(root,resolve(root,value));
  return indexPath(path) ? path : undefined;
}
function diagnostics(session: Session, pair: ToolPair, root: string) {
  const text = Buffer.from(pair.output.slice(0,8192)).subarray(0,8192).toString();
  const grep = pair.name === 'Grep' && !pair.isError;
  const fail = pair.name === 'Bash' && pair.isError && /^\s*FAIL\s+(\S+)\s+>\s+(.+)$/m.exec(text);
  if (!grep && !fail) return;
  words(session, fail ? fail[2] : typeof pair.input.pattern === 'string' ? pair.input.pattern : '');
  const paths = new Set<string>();
  const add = (raw: string, line?: number) => {
    const path = workspacePath(root,raw);
    if (!path || (!paths.has(path) && paths.size >= 4)) return;
    paths.add(path);
    remember(session,{path,weight:1,...(line ? {range:{startLine:line,endLine:line}} : {})});
  };
  if (fail) add(fail[1]);
  for (const line of text.split(/\r?\n/)) {
    const match = (grep ? /^(.+?):(\d+):/ : /^\s*❯\s+(\S+?):(\d+):\d+\s*$/).exec(line);
    if (match) add(match[1],Number(match[2]));
    else if (grep && (pair.input.output_mode ?? 'files_with_matches') === 'files_with_matches' && line && !/^Found \d+ files?/.test(line)) add(line);
  }
}
function recordPair(session: Session, pair: ToolPair, options: TurnSignalsOptions) {
  if (session.seen.has(pair.toolUseId)) return;
  session.seen.add(pair.toolUseId);
  if (session.seen.size > 256) session.seen.delete(session.seen.values().next().value!);
  if (pair.name === 'Bash' || pair.name === 'Grep') return diagnostics(session,pair,options.root);
  if (pair.isError || !['Read','Write','Edit','MultiEdit','NotebookEdit'].includes(pair.name)) return;
  const path = workspacePath(options.root,pair.input.file_path ?? pair.input.notebook_path);
  if (!path) return;
  const kind = pair.name === 'Read' ? 'read' : 'write';
  const {offset,limit} = pair.input;
  const validOffset = typeof offset === 'number' && Number.isSafeInteger(offset) && offset > 0;
  const validLimit = typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0;
  const range = validOffset && validLimit && Number.isSafeInteger(offset + (limit - 1))
    ? {startLine:offset,endLine:offset + (limit - 1)} : undefined;
  options.index?.observe({kind,path});
  remember(session,{path,weight:kind === 'read' ? 1 : 3,range});
}
function snapshot(session?: Session): TurnSignalSnapshot {
  const paths = new Map<string,{path:string;weight:number;ranges:SignalRange[]}>(), terms = new Set<string>();
  for (const row of session?.rows ?? []) {
    if (row.term) terms.add(row.term);
    if (!row.path) continue;
    const path = paths.get(row.path) ?? {path:row.path,weight:0,ranges:[]};
    path.weight += row.weight * (session!.turn - row.turn >= 4 ? 0.5 : 1);
    if (row.range) path.ranges.push({...row.range});
    paths.set(path.path,path);
  }
  return {paths:[...paths.values()],terms:[...terms]};
}
export function createTurnSignals(options: TurnSignalsOptions): TurnSignals {
  const sessions = new Map<string,Session>();
  function session(id: string) {
    const current = sessions.get(id) ?? {turn:0,seen:new Set<string>(),rows:[]};
    sessions.delete(id);
    sessions.set(id,current);
    if (sessions.size > 64) sessions.delete(sessions.keys().next().value!);
    return current;
  }
  return { beginTurn(id) { const s = session(id); s.turn++; s.rows = s.rows.filter(r => s.turn-r.turn < 8); },
    record(pair) { recordPair(session(pair.sessionId),pair,options); },
    snapshot(id) { return snapshot(sessions.has(id) ? session(id) : undefined); } };
}
