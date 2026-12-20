import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/integration/postgres/**/*.test.ts'],
    setupFiles: ['./tests/integration/postgres/setup.integration.ts'],
    alias: [
      { find: /^@\/lib\/(.*)$/, replacement: './src/lib/$1' },
      { find: /^@\/app\/(.*)$/, replacement: './src/app/$1' },
      { find: /^@\/types\/(.*)$/, replacement: './src/types/$1' },
    ],
  },
});