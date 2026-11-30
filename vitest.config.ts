import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'lcov'],
      exclude: [
        'node_modules/',
        'scripts/',
        'tests/',
        'website/',
        'examples/',
        'mcp-server/',
        '*.config.*',
        'dist/',
        // The CLI is exercised end-to-end against the packed build by
        // tests/package/cli.mjs (npm run test:package).
        'src/cli/',
        'src/types.ts',
      ],
      thresholds: {
        lines: 95,
        functions: 99,
        branches: 90,
        statements: 95,
      },
    },
  },
});
