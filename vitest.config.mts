import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/lib/__tests__/**/*.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
    alias: [
      { find: /^@\/lib\/(.*)$/, replacement: resolve(__dirname, 'src/lib/$1') },
      { find: /^@\/app\/(.*)$/, replacement: resolve(__dirname, 'src/app/$1') },
      { find: /^@\/types\/(.*)$/, replacement: resolve(__dirname, 'src/types/$1') },
      { find: /^@\/(.*)$/, replacement: resolve(__dirname, 'src/$1') },
    ],
  },
});
