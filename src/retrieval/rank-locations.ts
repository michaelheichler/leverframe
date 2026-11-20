import type { IndexHit } from './workspace-index.js';
import type { TurnSignalSnapshot } from './turn-signals.js';

export interface RankCandidate extends IndexHit { lexical: number }
interface Ranking { query: string; candidates: readonly RankCandidate[]; signals?: TurnSignalSnapshot }
function weight(hit: RankCandidate, signals?: TurnSignalSnapshot) {
  const path = signals?.paths.find(row => row.path === hit.path);
  const overlap = path?.ranges.some(r => r.startLine <= hit.endLine && r.endLine >= hit.startLine);
  const text = hit.text.toLowerCase();
  return (path?.weight ?? 0) * (overlap ? 2 : 1) + Number(!!signals?.terms.some(term => text.includes(term)));
}
export function rankLocations({query, candidates, signals}: Ranking): RankCandidate[] {
  const named = new Set(query.split(/[\s`"'(),]+/).map(word => word.replace(/[.:!?]+$/, '').replace(/:\d+(?:-\d+)?$/, '')));
  const rows = [...candidates].sort((a,b) => Number(named.has(b.path)) - Number(named.has(a.path)) || b.lexical - a.lexical ||
    Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)) || a.startLine - b.startLine);
  const ordered: {hit: RankCandidate; score: number}[] = [];
  for (const hit of rows) {
    const score = weight(hit, signals);
    let at = ordered.length;
    while (at > Math.max(0, ordered.length - 2) && ordered[at-1].score < score && !named.has(ordered[at-1].hit.path)) at--;
    ordered.splice(at, 0, {hit, score});
  }
  return ordered.map(row => row.hit);
}
