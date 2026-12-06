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
} from './services';

// Lines as the settings file of the tests has them (apps/backend/test/.env-ci).
const SETTINGS_FILE = [
  '# The LDAP server of the tests',
  'LDAP_ENABLED=true',
  'LDAP_HOST=localhost',
  'LDAP_PORT=10389',
  '',
  'SPLUNK_HOST_URL=https://localhost:8089',
].join('\n');
// An address that no host answers (RFC 5737, a network for documentation).
const HOST_THAT_DOES_NOT_ANSWER = '192.0.2.1';

const servers: Server[] = [];

function closed(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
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

// A port of this machine with no listener: the system gave it, and its
// listener is closed.
async function portWithNoListener(): Promise<number> {
  const port = await portWithAListener();
  const server = servers.pop();
  if (server !== undefined) {
    await closed(server);
  }
  return port;
}

async function timed<T>(work: () => Promise<T>): Promise<{ milliseconds: number; result: T }> {
  const start = performance.now();
  const result = await work();
  return { milliseconds: performance.now() - start, result };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => closed(server)));
});

describe('The check of one service', () => {
  it('reports a service as absent when nothing listens on its port, after one attempt', async () => {
    const port = await portWithNoListener();

    const { milliseconds, result } = await timed(() => isListening({ host: '127.0.0.1', name: 'ldap', port }, 1000));

    expect(result).toBe(false);
    expect(milliseconds).toBeLessThan(1000);
  });

  it('reports a service as present when something listens on its port', async () => {
    const port = await portWithAListener();

    await expect(isListening({ host: '127.0.0.1', name: 'ldap', port }, 1000)).resolves.toBe(true);
  });

  it('reports a service as absent when its host does not answer, and waits no longer than the time limit', async () => {
    const { milliseconds, result } = await timed(
      () => isListening({ host: HOST_THAT_DOES_NOT_ANSWER, name: 'ldap', port: 10_389 }, 300),
    );

    expect(result).toBe(false);
    expect(milliseconds).toBeLessThan(1000);
  });
});

describe('The check of the services before a run', () => {
  it('gives each service as present or absent, with no error, when services are not required', async () => {
    const present = { host: '127.0.0.1', name: 'splunk', port: await portWithAListener() };
    const absent = { host: '127.0.0.1', name: 'ldap', port: await portWithNoListener() };

    await expect(checkServices([present, absent], { required: false, timeLimit: 1000 })).resolves.toEqual({
      ldap: false,
      splunk: true,
    });
  });

  it('ends with an error that names each absent service with its host and port when services are required', async () => {
    const present = { host: '127.0.0.1', name: 'splunk', port: await portWithAListener() };
    const ldap = { host: '127.0.0.1', name: 'ldap', port: await portWithNoListener() };
    const s3 = { host: '127.0.0.1', name: 's3', port: await portWithNoListener() };

    await expect(checkServices([present, ldap, s3], { required: true, timeLimit: 1000 })).rejects.toThrow(
      new Error(
        `The end-to-end tests require these services, and they do not answer: ldap (127.0.0.1:${ldap.port}), s3 (127.0.0.1:${s3.port}).`,
      ),
    );
  });

  it('ends with no error when services are required and all of them answer', async () => {
    const splunk = { host: '127.0.0.1', name: 'splunk', port: await portWithAListener() };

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

describe('The services that the end-to-end tests use', () => {
  it('are read from the settings file of the tests: LDAP and Splunk, and the S3 gateway of the module', () => {
    expect(servicesOfTheTests(settingsOfTheTests(SETTINGS_FILE, {}))).toEqual([
      { host: 'localhost', name: 'ldap', port: 10_389 },
      { host: 'localhost', name: 'splunk', port: 8089 },
      { host: '127.0.0.1', name: 's3', port: 7070 },
    ]);
    expect(S3_ENDPOINT).toBe('http://127.0.0.1:7070');
  });

  it('take a setting from the environment before the settings file', () => {
    const settings = settingsOfTheTests(SETTINGS_FILE, {
      LDAP_HOST: 'ldap.example.test',
      LDAP_PORT: '636',
      SPLUNK_HOST_URL: 'https://splunk.example.test:9443',
    });

    expect(servicesOfTheTests(settings)).toEqual([
      { host: 'ldap.example.test', name: 'ldap', port: 636 },
      { host: 'splunk.example.test', name: 'splunk', port: 9443 },
      { host: '127.0.0.1', name: 's3', port: 7070 },
    ]);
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

  it('read a comment line of the settings file as no setting of a service', () => {
    const settings = settingsOfTheTests(['# LDAP_PORT=1', 'LDAP_HOST=localhost', '#LDAP_PORT=2'].join('\n'), {});

    expect(settings.LDAP_HOST).toBe('localhost');
    expect(settings.LDAP_PORT).toBeUndefined();
  });
});
