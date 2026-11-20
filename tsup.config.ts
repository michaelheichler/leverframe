import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { cli: 'src/cli.ts', 'claude-wrapper': 'src/claude-wrapper.ts', 'snapshot-worker': 'src/retrieval/snapshot-worker.mjs' },
  format: ['esm'],
  target: 'node22',
  clean: true,
  minify: true,
  sourcemap: false,
  banner: {
    js: '#!/usr/bin/env node',
  },
  external: [
    '@napi-rs/keyring',
    'ws',
    /^@ai-sdk\//,
    'open',
    'undici',
    'https-proxy-agent',
  ],
});
