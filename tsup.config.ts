import { defineConfig } from 'tsup';

export default defineConfig([
  {
    // One build for both library entries so that code shared between
    // "@oxog/json" and "@oxog/json/plugins" (kernel, error classes, utils)
    // lives in a single chunk: `instanceof JsonError` works across entries.
    entry: {
      index: 'src/index.ts',
      'plugins/index': 'src/plugins/index.ts',
    },
    format: ['cjs', 'esm'],
    dts: true,
    splitting: true,
    sourcemap: true,
    treeshake: true,
    minify: false,
  },
  {
    entry: ['src/cli/index.ts'],
    outDir: 'dist/cli',
    format: ['esm'],
    banner: { js: '#!/usr/bin/env node' },
    sourcemap: true,
    treeshake: true,
    minify: false,
    dts: false,
  },
]);
