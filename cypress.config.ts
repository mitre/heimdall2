import { readFileSync } from 'node:fs';
import {defineConfig} from 'cypress';
import installLogsPrinter from 'cypress-terminal-report/src/installLogsPrinter';
import {
  areServicesRequired,
  checkServices,
  REQUIRED_SETTING,
  S3_ENDPOINT,
  servicesOfTheTests,
  settingsOfTheTests,
  splunkAddressOf,
} from './test/services/services';

export default defineConfig({
  fixturesFolder: false,
  screenshotsFolder: 'test/screenshots',
  videosFolder: 'test/videos',
  video: true,
  chromeWebSecurity: false,
  e2e: {
    // Before the specs start, each service outside the application is asked
    // one time if it answers. The specs get the answers, and skip the tests
    // of a service that is absent. When services are required (CI), an
    // absent service ends the run here, before any test.
    async setupNodeEvents(on, config) {
      installLogsPrinter(on);
      const settings = settingsOfTheTests(
        readFileSync('apps/backend/test/.env-ci', 'utf8'),
        process.env,
      );
      const services = await checkServices(servicesOfTheTests(settings), {
        required: areServicesRequired(process.env),
        timeLimit: 2000,
      });
      for (const [name, isPresent] of Object.entries(services)) {
        if (!isPresent) {
          console.log(
            `The service ${name} does not answer. Its tests are skipped. Set ${REQUIRED_SETTING}=required to make an absent service an error.`,
          );
        }
      }
      config.expose = {
        ...config.expose,
        s3Endpoint: S3_ENDPOINT,
        services,
        splunkAddress: splunkAddressOf(settings),
      };
      return config;
    },
    baseUrl: 'http://127.0.0.1:3000',
    supportFile: 'test/support/index.ts',
    specPattern: 'test/integration/**/*.cy.{js,jsx,ts,tsx}'
  },
  // Extends timeout counter to 60s
  defaultCommandTimeout: 60000,
  requestTimeout: 30000,
  // Forces failed tests to retry up to 3 times
  retries: {runMode: 3}
});
