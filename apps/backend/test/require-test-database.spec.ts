import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import config from '../vitest.config';
import requireTestDatabase from './require-test-database';
import mutationConfig from './vitest.mutation.config';

// The environment wins over apps/backend/.env, so these cases do not depend
// on the file of the developer or of CI.
describe('requireTestDatabase', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubEnv('DATABASE_URL', undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    'heimdall-server-test',
    'heimdallts_testing_service_db',
    'HEIMDALL_TEST'
  ])('accepts the test database %s', (name) => {
    vi.stubEnv('DATABASE_NAME', name);
    expect(() => requireTestDatabase()).not.toThrow();
  });

  it.each(['heimdall-server-development', 'heimdall-server-production', 'heimdall-latest'])(
    'refuses %s and names it',
    (name) => {
      vi.stubEnv('DATABASE_NAME', name);
      expect(() => requireTestDatabase()).toThrow(`would use "${name}"`);
    }
  );

  it('refuses the database of DATABASE_URL and does not show the password', () => {
    vi.stubEnv('DATABASE_NAME', undefined);
    vi.stubEnv(
      'DATABASE_URL',
      'postgres://owner:not-shown@localhost:5432/heimdall'
    );
    let message = '';
    try {
      requireTestDatabase();
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('would use "heimdall"');
    expect(message).not.toContain('not-shown');
  });

  it('runs before the tests of both vitest configurations', () => {
    const setup = ['./test/require-test-database.ts'];
    expect(config.test?.globalSetup).toEqual(setup);
    expect(mutationConfig.test?.globalSetup).toEqual(setup);
  });
});
