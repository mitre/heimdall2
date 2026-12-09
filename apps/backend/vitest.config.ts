import swc from 'unplugin-swc';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The copies of the specs that a mutation test run works on.
    exclude: [...configDefaults.exclude, '.stryker-tmp/**'],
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
