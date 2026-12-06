// For a test that needs a service outside the application: the LDAP server,
// Splunk, or the S3 gateway.
//
// The configuration asks each service one time before the run
// (cypress.config.ts, with test/services/services.ts) and gives the answers
// to the specs. A test of a service that does not answer is skipped: Mocha
// reports it as pending and runs it zero times. In CI an absent service ends
// the run before any test, so nothing is skipped there.
//
// Use: itNeeds('ldap')('authenticates an ldap user', () => { ... });

type ServiceName = 'ldap' | 's3' | 'splunk';

export function itNeeds(service: ServiceName): Mocha.PendingTestFunction | Mocha.TestFunction {
  const answers: unknown = Cypress.expose('services');
  const isPresent = typeof answers === 'object' && answers !== null
    ? new Map<string, unknown>(Object.entries(answers)).get(service)
    : undefined;
  // No answer for the service is a fault of the configuration. Skipping then
  // would hide every test of the service.
  if (typeof isPresent !== 'boolean') {
    throw new TypeError(`The configuration gave no answer for the service ${service}. See cypress.config.ts.`);
  }
  return isPresent ? it : it.skip;
}

// The address of the S3 gateway of the tests, from the configuration.
export function s3Endpoint(): string {
  const endpoint: unknown = Cypress.expose('s3Endpoint');
  if (typeof endpoint !== 'string') {
    throw new TypeError('The configuration gave no address for the S3 gateway. See cypress.config.ts.');
  }
  return endpoint;
}
