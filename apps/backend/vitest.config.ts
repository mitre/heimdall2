import swc from 'unplugin-swc';
import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {
    // Stops before the first test when the database is not a test database.
    globalSetup: ['./test/require-test-database.ts'],
    hookTimeout: 20000,
    testTimeout: 20000,
    fileParallelism: false,
    unstubEnvs: true
  },
  plugins: [
    swc.vite({
      module: {type: 'es6'},
    }),
  ],
});
