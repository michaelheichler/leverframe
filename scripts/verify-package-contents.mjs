/** Because vendor agent runtimes must not ship. */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const packageVersion = JSON.parse(readFileSync('package.json', 'utf8')).version;
const root = mkdtempSync(join(tmpdir(), 'leverframe-package-'));
try {
  const output = execFileSync(
    npm,
    ['pack', '--json', '--ignore-scripts', '--pack-destination', root],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(output);
  const records = Array.isArray(parsed) ? parsed : Object.values(parsed);
  if (records.length !== 1) {
    throw new Error('npm pack returned an unexpected result');
  }

  const expected = [
    'LICENSE',
    'README.md',
    'THIRD_PARTY_NOTICES.md',
    'dist/claude-wrapper.js',
    'dist/cli.js',
    'dist/keyring-child.mjs',
    'dist/snapshot-worker.js',
    'docs/background-agents.md',
    'docs/assets/leverframe-orange-slate-logo.png',
    'docs/model-picker.png',
    'package.json',
    'scripts/claudeplus.py',
    'scripts/cache-session-report.mjs',
  ].sort();
  const actual = records[0].files.map(file => file.path).sort();
  const chunks = actual.filter(path => /^dist\/chunk-[A-Z0-9]+\.js$/.test(path));
  const nativeChunks = actual.filter(path => /^dist\/claude-bundle-native-[A-Z0-9]+\.js$/.test(path));
  const retrievalChunks = actual.filter(path => /^dist\/retrieval-command-[A-Z0-9]+\.js$/.test(path));
  const fixed = actual.filter(path => !chunks.includes(path) && !nativeChunks.includes(path) && !retrievalChunks.includes(path));
  if (chunks.length !== 2 || nativeChunks.length !== 1 || retrievalChunks.length !== 1
    || JSON.stringify(fixed) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected package contents:\n${actual.join('\n')}`);
  }
  if (records[0].unpackedSize > 4_000_000) {
    throw new Error(`Package is unexpectedly large: ${records[0].unpackedSize} bytes`);
  }

  for (const executable of ['dist/cli.js', 'dist/claude-wrapper.js']) {
    const firstLine = readFileSync(executable, 'utf8').split('\n', 1)[0];
    if (firstLine !== '#!/usr/bin/env node') {
      throw new Error(`${executable} is missing its Node shebang`);
    }
  }
  if (readFileSync('scripts/claudeplus.py', 'utf8').split('\n', 1)[0] !== '#!/usr/bin/env python3') {
    throw new Error('claudeplus is missing its Python shebang');
  }

  const consumer = join(root, 'consumer');
  mkdirSync(consumer);
  writeFileSync(join(consumer, 'package.json'), '{"private":true,"type":"module"}\n');
  const archive = join(root, records[0].filename);
  execFileSync(
    npm,
    ['install', '--ignore-scripts', '--no-audit', '--no-fund', archive],
    { cwd: consumer, stdio: 'pipe', env: Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'npm_config_allow_scripts'),
    ) },
  );
  const installedCli = join(
    consumer,
    'node_modules',
    '@michaelheichler',
    'leverframe',
    'dist',
    'cli.js',
  );
  const version = execFileSync(process.execPath, [installedCli, '--version'], {
    cwd: consumer,
    encoding: 'utf8',
  }).trim();
  if (version !== packageVersion) throw new Error(`Packed CLI returned unexpected version: ${version}`);
  const retrievalHelp = execFileSync(process.execPath, [installedCli, 'retrieval', '--help'], {
    cwd: consumer,
    encoding: 'utf8',
  });
  if (!retrievalHelp.includes('leverframe retrieval serve')) throw new Error('Packed CLI is missing retrieval.');
  // Because transitive SDK dependencies can add binaries.
  const dependencies = execFileSync(npm, ['ls', '--all', '--parseable'], {
    cwd: consumer, encoding: 'utf8',
  }).trim().split(/\r?\n/);
  // Because installed paths use either slash style.
  if (dependencies.some(path => /[\\/]node_modules[\\/](?:@github[\\/]copilot(?:[-\\/]|$)|google-antigravity(?:[\\/]|$)|@google[\\/]antigravity(?:[-\\/]|$))/.test(path))) {
    throw new Error('The installed package contains a vendor agent runtime dependency');
  }

  console.log(`Package contains no vendor agent runtime dependencies (${actual.length} files, ${records[0].unpackedSize} bytes)`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
