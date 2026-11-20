import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { indexPath } from './index-admission.js';

export const GITNEXUS_META_MAX_BYTES = 4 * 1024 * 1024;
export type GraphSignal = {status:'fresh'; confirmed:ReadonlySet<string>} | {status:'missing'|'stale'|'unsupported'|'invalid'|'timeout'};
interface Options {root:string;head:string;paths:readonly string[];readEligible(path:string):Promise<Buffer|null>;deadlineMs?:number}
async function metadata(root: string) {
  const dir = join(root,'.gitnexus');
  const before = await lstat(dir);
  if (!before.isDirectory()) throw new Error('invalid directory');
  const file = await open(join(dir,'meta.json'),constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const [stat, after] = await Promise.all([file.stat(),lstat(dir)]);
    const sameDirectory = before.ino === after.ino && before.dev === after.dev;
    if (!sameDirectory || !stat.isFile() || stat.size > GITNEXUS_META_MAX_BYTES) throw new Error('invalid metadata');
    const bytes = Buffer.alloc(stat.size + 1);
    const {bytesRead} = await file.read(bytes);
    if (bytesRead !== stat.size) throw new Error('metadata changed');
    return JSON.parse(bytes.subarray(0,bytesRead).toString());
  } finally { await file.close(); }
}
async function confirm(options: Options, expired: () => boolean): Promise<GraphSignal> {
  const meta = await metadata(options.root);
  if (meta?.repoPath !== options.root || !/^[\da-f]{40,64}$/.test(options.head)) return {status:'invalid'};
  if (meta.lastCommit !== options.head) return {status:'stale'};
  if (!meta.fileHashes || typeof meta.fileHashes !== 'object' || Array.isArray(meta.fileHashes)) return {status:'unsupported'};
  const dirty = meta.indexCoverage?.dirtyPaths;
  if (!Array.isArray(dirty) || !dirty.every(p => typeof p === 'string')) return {status:'unsupported'};
  const confirmed = new Set<string>();
  for (const path of options.paths.slice(0,32)) {
    if (expired()) return {status:'timeout'};
    if (!indexPath(path) || dirty.includes(path) || !Object.hasOwn(meta.fileHashes,path)) continue;
    const bytes = await options.readEligible(path);
    if (bytes && createHash('sha256').update(bytes).digest('hex') === meta.fileHashes[path]) confirmed.add(path);
  }
  return {status:'fresh',confirmed};
}
export async function readGitNexusSignal(options: Options): Promise<GraphSignal> {
  const until = performance.now() + (options.deadlineMs ?? 100);
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([confirm(options,() => performance.now() >= until),new Promise<GraphSignal>(resolve => {
      timer = setTimeout(() => resolve({status:'timeout'}),Math.max(0,until-performance.now()));
    })]);
  } catch (error) { return {status:(error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid'}; }
  finally { clearTimeout(timer); }
}
