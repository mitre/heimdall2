import AppConfig, { testDatabaseName } from '../config/app_config';

// The backend tests empty every table of the database they connect to
// (DatabaseService.cleanAll). Vitest runs this once before any test
// (globalSetup in vitest.config.ts) and stops when it throws. It asks the
// application's own configuration for the name, so DATABASE_NAME and
// DATABASE_URL count, from the environment and from apps/backend/.env.
export default function requireTestDatabase(): void {
  const name = new AppConfig().getDatabaseName();
  if (!testDatabaseName.test(name)) {
    throw new Error(
      `The backend tests delete all data in their database, and they would use "${name}". ` +
        'Its name must contain "test" or "testing" as a separate word delimited by hyphens or underscores. Remove DATABASE_NAME and DATABASE_URL from ' +
        'apps/backend/.env and the environment to use heimdall-server-test, or name a test database there.'
    );
  }
}
