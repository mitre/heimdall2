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
import { parseEnv } from 'node:util';

export type Service = { host: string; name: ServiceName; port: number };
export type ServiceName = 'ldap' | 's3' | 'splunk';

// What the check needs of a connection to a port.
type Connection = {
  destroy: () => void;
  once: (event: 'connect' | 'error' | 'timeout', handler: () => void) => void;
  setTimeout: (timeLimit: number) => void;
};

// How the check connects to a port: the network of this machine, or what a
// spec gives in its place.
type ConnectTo = (target: { host: string; port: number }) => Connection;

// The S3 gateway of the tests. Its address is here and nowhere else: the
// configuration gives it to the spec.
export const S3_ENDPOINT = 'http://127.0.0.1:7070';

// The setting that makes an absent service an error: CI sets it to
// "required".
export const REQUIRED_SETTING = 'HEIMDALL_E2E_SERVICES';

const FIRST_PORT = 1;
const LAST_PORT = 65_535;

// The port of Splunk when its address has none. The Splunk form of the
// application reads an address in this way
// (apps/frontend/src/components/global/upload_tabs/splunk/AuthStep.vue), so
// the check asks the port that the tests then use.
const SPLUNK_PORT_WITH_NO_PORT = 8089;

export function areServicesRequired(environment: Record<string, string | undefined>): boolean {
  return environment.HEIMDALL_E2E_SERVICES === 'required';
}

// Ask each service one time. The answer names each service as present (true)
// or absent (false). When services are required, an absent service is an
// error that names it.
export async function checkServices(
  services: Service[],
  options: { connectTo?: ConnectTo; required: boolean; timeLimit: number },
): Promise<Record<string, boolean>> {
  const answers = await Promise.all(
    services.map(async service => ({
      isPresent: await isListening(service, options.timeLimit, options.connectTo),
      service,
    })),
  );
  const absent = answers.filter(answer => !answer.isPresent).map(answer => answer.service);
  if (options.required && absent.length > 0) {
    const named = absent.map(service => `${service.name} (${service.host}:${service.port})`).join(', ');
    throw new Error(`The end-to-end tests require these services, and they do not answer: ${named}.`);
  }
  return Object.fromEntries(answers.map(answer => [answer.service.name, answer.isPresent]));
}

// One attempt to connect to the port of the service, with a time limit. A
// spec can give its own connection in place of the network.
export function isListening(
  service: Service,
  timeLimit: number,
  connectTo: ConnectTo = target => connect(target),
): Promise<boolean> {
  return new Promise((resolve) => {
    const connection = connectTo({ host: service.host, port: service.port });
    const end = (isPresent: boolean) => {
      connection.destroy();
      resolve(isPresent);
    };
    connection.setTimeout(timeLimit);
    connection.once('connect', () => {
      end(true);
    });
    connection.once('timeout', () => {
      end(false);
    });
    connection.once('error', () => {
      end(false);
    });
  });
}

// The services, with the addresses that the tests use: LDAP and Splunk from
// the settings of the tests, the S3 gateway from this module.
export function servicesOfTheTests(settings: Record<string, string | undefined>): Service[] {
  const { LDAP_HOST: ldapHost, LDAP_PORT: ldapPort } = settings;
  const splunkAddress = splunkAddressOf(settings);
  if (ldapHost === undefined || ldapPort === undefined || splunkAddress === undefined) {
    throw new Error('The settings of the tests have no LDAP_HOST and LDAP_PORT, or no SPLUNK_HOST_URL.');
  }
  const ldap: Service = { host: ldapHost, name: 'ldap', port: Number(ldapPort) };
  if (!hasUsablePort(ldap)) {
    throw new Error(`The settings of the tests give no usable address for ldap (${ldapHost}:${ldapPort}).`);
  }
  return [ldap, serviceAt('splunk', splunkAddress, SPLUNK_PORT_WITH_NO_PORT), serviceAt('s3', S3_ENDPOINT)];
}

// The settings that the tests run with: the text of the settings file of the
// tests (apps/backend/test/.env-ci), read as Node reads an env file, and the
// environment. A name that the environment has with a value wins over the
// file, as in the backend.
export function settingsOfTheTests(
  textOfTheSettingsFile: string,
  environment: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const withAValue = Object.entries(environment).filter(([, value]) => value !== undefined && value !== '');
  return { ...parseEnv(textOfTheSettingsFile), ...Object.fromEntries(withAValue) };
}

// The address of Splunk that the tests use. The check and the spec take it
// from here, so they cannot use two different addresses.
export function splunkAddressOf(settings: Record<string, string | undefined>): string | undefined {
  return settings.SPLUNK_HOST_URL;
}

function hasUsablePort(service: Service): boolean {
  return service.host !== ''
    && Number.isSafeInteger(service.port) && service.port >= FIRST_PORT && service.port <= LAST_PORT;
}

// The host and the port of an address. An address with no port has the given
// port; with none given, it is not usable. An IPv6 host is given with no
// brackets.
function serviceAt(name: ServiceName, address: string, portWithNoPort?: number): Service {
  if (!URL.canParse(address)) {
    throw new Error(`The settings of the tests give no usable address for ${name} (${address}).`);
  }
  const url = new URL(address);
  const service: Service = {
    host: url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname,
    name,
    port: Number(url.port || portWithNoPort),
  };
  if (!hasUsablePort(service)) {
    throw new Error(`The settings of the tests give no usable address for ${name} (${address}).`);
  }
  return service;
}
