// The services outside the application that the end-to-end tests use, and
// one check of each before a run.
//
// CI starts these services as containers. A developer machine often has none
// of them. Without this check, each test of an absent service fails after its
// command timeout, and Cypress then runs it again for every retry.
//
// The check asks each service one time if something listens on its port.
// - On a developer machine the tests of an absent service are skipped.
// - When services are required (CI), an absent service ends the run with an
//   error before any test, because a skip there would hide a broken service.
//
// This module has no import of a test runner, so any runner can use it.
import { connect } from 'node:net';

export type Service = { host: string; name: string; port: number };

// The S3 gateway of the tests. Its address is here and nowhere else: the
// configuration gives it to the spec.
export const S3_ENDPOINT = 'http://127.0.0.1:7070';

// The setting that makes an absent service an error: CI sets it to
// "required".
export const REQUIRED_SETTING = 'HEIMDALL_E2E_SERVICES';

export function areServicesRequired(environment: Record<string, string | undefined>): boolean {
  return environment.HEIMDALL_E2E_SERVICES === 'required';
}

// Ask each service one time. The answer names each service as present (true)
// or absent (false). When services are required, an absent service is an
// error that names it.
export async function checkServices(
  services: Service[],
  options: { required: boolean; timeLimit: number },
): Promise<Record<string, boolean>> {
  const answers = await Promise.all(
    services.map(async service => ({ isPresent: await isListening(service, options.timeLimit), service })),
  );
  const absent = answers.filter(answer => !answer.isPresent).map(answer => answer.service);
  if (options.required && absent.length > 0) {
    const named = absent.map(service => `${service.name} (${service.host}:${service.port})`).join(', ');
    throw new Error(`The end-to-end tests require these services, and they do not answer: ${named}.`);
  }
  return Object.fromEntries(answers.map(answer => [answer.service.name, answer.isPresent]));
}

// One attempt to connect to the port of the service, with a time limit.
export function isListening(service: Service, timeLimit: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: service.host, port: service.port });
    const end = (isPresent: boolean) => {
      socket.destroy();
      resolve(isPresent);
    };
    socket.setTimeout(timeLimit);
    socket.once('connect', () => {
      end(true);
    });
    socket.once('timeout', () => {
      end(false);
    });
    socket.once('error', () => {
      end(false);
    });
  });
}

// The services, with the addresses that the tests use: LDAP and Splunk from
// the settings of the tests, the S3 gateway from this module.
export function servicesOfTheTests(settings: Record<string, string | undefined>): Service[] {
  const { LDAP_HOST: ldapHost, LDAP_PORT: ldapPort, SPLUNK_HOST_URL: splunkAddress } = settings;
  if (ldapHost === undefined || ldapPort === undefined || splunkAddress === undefined) {
    throw new Error('The settings of the tests have no LDAP_HOST and LDAP_PORT, or no SPLUNK_HOST_URL.');
  }
  const splunk = new URL(splunkAddress);
  const s3 = new URL(S3_ENDPOINT);
  return [
    { host: ldapHost, name: 'ldap', port: Number(ldapPort) },
    { host: splunk.hostname, name: 'splunk', port: Number(splunk.port) },
    { host: s3.hostname, name: 's3', port: Number(s3.port) },
  ];
}

// The settings that the tests run with: the text of the settings file of the
// tests (apps/backend/test/.env-ci), and the environment, which wins over
// the file.
export function settingsOfTheTests(
  textOfTheSettingsFile: string,
  environment: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const fromFile = new Map<string, string>();
  for (const line of textOfTheSettingsFile.split('\n')) {
    const separator = line.indexOf('=');
    if (separator > 0) {
      fromFile.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
    }
  }
  return { ...Object.fromEntries(fromFile), ...environment };
}
