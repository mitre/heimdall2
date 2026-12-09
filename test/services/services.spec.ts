import { createServer } from 'node:net';
import type { Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  areServicesRequired,
  checkServices,
  isListening,
  REQUIRED_SETTING,
  S3_ENDPOINT,
  servicesOfTheTests,
  settingsOfTheTests,
  splunkAddressOf,
} from './services';
import type { Service } from './services';

// Lines as the settings file of the tests has them (apps/backend/test/.env-ci).
const SETTINGS_FILE = [
  '# The LDAP server of the tests',
  'LDAP_ENABLED=true',
  'LDAP_HOST=localhost',
  'LDAP_PORT=10389',
  '',
  'SPLUNK_HOST_URL=https://localhost:8089',
].join('\n');
const GOOD_SETTINGS = { LDAP_HOST: 'localhost', LDAP_PORT: '10389', SPLUNK_HOST_URL: 'https://localhost:8089' };

const servers: Server[] = [];

function closed(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

// A connection that the test controls: it records what the check does with
// it, and the test says what happens to it.
function controlledConnection() {
  const handlers = new Map<string, () => void>();
  const attempts: { host: string; port: number }[] = [];
  const timeLimits: number[] = [];
  const ended = { times: 0 };
  const connection = {
    destroy: () => {
      ended.times += 1;
    },
    once: (event: string, handler: () => void) => {
      handlers.set(event, handler);
    },
    setTimeout: (timeLimit: number) => {
      timeLimits.push(timeLimit);
    },
  };
  return {
    attempts,
    connectTo: (target: { host: string; port: number }) => {
      attempts.push(target);
      return connection;
    },
    ended,
    happens: (event: 'connect' | 'error' | 'timeout') => {
      handlers.get(event)?.();
    },
    timeLimits,
  };
}

// A port of this machine with a listener.
async function portWithAListener(): Promise<number> {
  const server = createServer();
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The test server has no port.');
  }
  return address.port;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => closed(server)));
});

describe('The check of one service', () => {
  it('reports a service as present when something listens on its port', async () => {
    const port = await portWithAListener();

    await expect(isListening({ host: '127.0.0.1', name: 'ldap', port }, 1000)).resolves.toBe(true);
  });

  it.each<['connect' | 'error' | 'timeout', boolean]>([
    ['connect', true],
    ['error', false],
    ['timeout', false],
  ])('makes one attempt with the time limit, and after "%s" gives %s and ends the connection', async (event, isPresent) => {
    const connection = controlledConnection();

    const answer = isListening({ host: 'ldap.example.test', name: 'ldap', port: 10_389 }, 1500, connection.connectTo);
    const endedBeforeTheEvent = connection.ended.times;
    connection.happens(event);

    await expect(answer).resolves.toBe(isPresent);
    expect(connection.attempts).toEqual([{ host: 'ldap.example.test', port: 10_389 }]);
    expect(connection.timeLimits).toEqual([1500]);
    expect(endedBeforeTheEvent).toBe(0);
    expect(connection.ended.times).toBe(1);
  });
});

describe('The check of the services before a run', () => {
  const LDAP: Service = { host: 'ldap.example.test', name: 'ldap', port: 10_389 };
  const S3: Service = { host: 's3.example.test', name: 's3', port: 7070 };
  const SPLUNK: Service = { host: 'splunk.example.test', name: 'splunk', port: 8089 };

  // A network where the given services answer and every other one refuses
  // the connection.
  function networkWith(present: Service[]) {
    return (target: { host: string; port: number }) => {
      const connection = controlledConnection();
      const isPresent = present.some(service => service.host === target.host && service.port === target.port);
      queueMicrotask(() => {
        connection.happens(isPresent ? 'connect' : 'error');
      });
      return connection.connectTo(target);
    };
  }

  it('gives each service as present or absent, with no error, when services are not required', async () => {
    const options = { connectTo: networkWith([SPLUNK]), required: false, timeLimit: 1000 };

    await expect(checkServices([SPLUNK, LDAP], options)).resolves.toEqual({ ldap: false, splunk: true });
  });

  it('ends with an error that names each absent service with its host and port when services are required', async () => {
    const options = { connectTo: networkWith([SPLUNK]), required: true, timeLimit: 1000 };

    await expect(checkServices([SPLUNK, LDAP, S3], options)).rejects.toThrow(
      new Error(
        'The end-to-end tests require these services, and they do not answer: ldap (ldap.example.test:10389), s3 (s3.example.test:7070).',
      ),
    );
  });

  it('ends with no error when services are required and all of them answer', async () => {
    const options = { connectTo: networkWith([SPLUNK]), required: true, timeLimit: 1000 };

    await expect(checkServices([SPLUNK], options)).resolves.toEqual({ splunk: true });
  });

  it('asks the network of this machine when it is given no other', async () => {
    const splunk: Service = { host: '127.0.0.1', name: 'splunk', port: await portWithAListener() };

    await expect(checkServices([splunk], { required: true, timeLimit: 1000 })).resolves.toEqual({ splunk: true });
  });
});

describe('The setting that makes an absent service an error', () => {
  it('is HEIMDALL_E2E_SERVICES with the value required, and nothing else', () => {
    expect(REQUIRED_SETTING).toBe('HEIMDALL_E2E_SERVICES');
    expect(areServicesRequired({ HEIMDALL_E2E_SERVICES: 'required' })).toBe(true);
    expect(areServicesRequired({ HEIMDALL_E2E_SERVICES: 'true' })).toBe(false);
    expect(areServicesRequired({ HEIMDALL_E2E_SERVICES: '' })).toBe(false);
    expect(areServicesRequired({ CI: 'true' })).toBe(false);
    expect(areServicesRequired({})).toBe(false);
  });
});

describe('The settings that the end-to-end tests run with', () => {
  it('are the settings file of the tests, read as Node reads an env file', () => {
    const text = [SETTINGS_FILE, '# LDAP_BINDDN=commented', 'LDAP_SEARCHBASE="ou=people,dc=example" # the base'].join('\n');

    expect(settingsOfTheTests(text, {})).toEqual({
      LDAP_ENABLED: 'true',
      LDAP_HOST: 'localhost',
      LDAP_PORT: '10389',
      LDAP_SEARCHBASE: 'ou=people,dc=example',
      SPLUNK_HOST_URL: 'https://localhost:8089',
    });
  });

  it('take a setting from the environment before the settings file', () => {
    expect(settingsOfTheTests(SETTINGS_FILE, { LDAP_HOST: 'ldap.example.test', OTHER: 'value' })).toEqual({
      LDAP_ENABLED: 'true',
      LDAP_HOST: 'ldap.example.test',
      LDAP_PORT: '10389',
      OTHER: 'value',
      SPLUNK_HOST_URL: 'https://localhost:8089',
    });
  });

  // The backend reads its settings in the same way: an empty value in the
  // environment does not hide the value of the file.
  it('keep the value of the settings file when the environment has the name with no value', () => {
    expect(settingsOfTheTests(SETTINGS_FILE, { LDAP_HOST: '', LDAP_PORT: undefined })).toEqual({
      LDAP_ENABLED: 'true',
      LDAP_HOST: 'localhost',
      LDAP_PORT: '10389',
      SPLUNK_HOST_URL: 'https://localhost:8089',
    });
  });
});

describe('The services that the end-to-end tests use', () => {
  it('are LDAP and Splunk from the settings of the tests, and the S3 gateway of the module', () => {
    expect(servicesOfTheTests(settingsOfTheTests(SETTINGS_FILE, {}))).toEqual([
      { host: 'localhost', name: 'ldap', port: 10_389 },
      { host: 'localhost', name: 'splunk', port: 8089 },
      { host: '127.0.0.1', name: 's3', port: 7070 },
    ]);
    expect(S3_ENDPOINT).toBe('http://127.0.0.1:7070');
  });

  // The Splunk form of the application reads the port of an address in this
  // way (apps/frontend, upload_tabs/splunk/AuthStep.vue): the port of the
  // address, and 8089 when the address has none. An address with the port of
  // its scheme has none, as URL reads it.
  it.each([
    ['an address with a port', 'https://splunk.example.test:9443', 'splunk.example.test', 9443],
    ['an https address with no port', 'https://splunk.example.test', 'splunk.example.test', 8089],
    ['an https address with the port of https', 'https://splunk.example.test:443', 'splunk.example.test', 8089],
    ['an http address with no port', 'http://splunk.example.test', 'splunk.example.test', 8089],
    ['an IPv6 address', 'https://[::1]:8089', '::1', 8089],
  ])('read the host and the port of Splunk from %s, as the Splunk form of the application does', (_label, address, host, port) => {
    const settings = { ...GOOD_SETTINGS, SPLUNK_HOST_URL: address };

    expect(servicesOfTheTests(settings).find(service => service.name === 'splunk')).toEqual({ host, name: 'splunk', port });
    expect(splunkAddressOf(settings)).toBe(address);
  });

  it.each([
    ['the first port', '1', 1],
    ['the last port', '65535', 65_535],
  ])('accept %s as the port of LDAP', (_label, text, port) => {
    const services = servicesOfTheTests({ ...GOOD_SETTINGS, LDAP_PORT: text });

    expect(services.find(service => service.name === 'ldap')).toEqual({ host: GOOD_SETTINGS.LDAP_HOST, name: 'ldap', port });
  });

  it.each([
    ['no setting at all', {}],
    ['no LDAP_HOST', { LDAP_PORT: '10389', SPLUNK_HOST_URL: 'https://localhost:8089' }],
    ['no LDAP_PORT', { LDAP_HOST: 'localhost', SPLUNK_HOST_URL: 'https://localhost:8089' }],
    ['no SPLUNK_HOST_URL', { LDAP_HOST: 'localhost', LDAP_PORT: '10389' }],
  ])('refuse settings with %s', (_label, settings) => {
    expect(() => servicesOfTheTests(settings)).toThrow(
      new Error('The settings of the tests have no LDAP_HOST and LDAP_PORT, or no SPLUNK_HOST_URL.'),
    );
  });

  it.each([
    ['an LDAP port that is not a number', { ...GOOD_SETTINGS, LDAP_PORT: 'abc' }, 'ldap (localhost:abc)'],
    ['an LDAP port of 0', { ...GOOD_SETTINGS, LDAP_PORT: '0' }, 'ldap (localhost:0)'],
    ['an LDAP port above 65535', { ...GOOD_SETTINGS, LDAP_PORT: '70000' }, 'ldap (localhost:70000)'],
    ['an LDAP port with a fraction', { ...GOOD_SETTINGS, LDAP_PORT: '389.5' }, 'ldap (localhost:389.5)'],
    ['an empty LDAP host', { ...GOOD_SETTINGS, LDAP_HOST: '' }, `ldap (:${GOOD_SETTINGS.LDAP_PORT})`],
    ['a Splunk address that is not an address', { ...GOOD_SETTINGS, SPLUNK_HOST_URL: 'not an address' }, 'splunk (not an address)'],
    ['a Splunk address with the port 0', { ...GOOD_SETTINGS, SPLUNK_HOST_URL: 'https://splunk.example.test:0' }, 'splunk (https://splunk.example.test:0)'],
  ])('refuse settings with %s', (_label, settings, named) => {
    expect(() => servicesOfTheTests(settings)).toThrow(
      new Error(`The settings of the tests give no usable address for ${named}.`),
    );
  });
});
