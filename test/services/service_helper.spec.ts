import { afterEach, describe, expect, it, vi } from 'vitest';
import { itNeeds, s3Endpoint, splunkAddress } from '../support/helpers/service_helper';

// The helper runs inside Cypress, where Cypress and Mocha give it two
// globals. The spec gives it both.
const runTheTest = vi.fn();
const skipTheTest = vi.fn();

function cypressGives(values: Record<string, unknown>) {
  vi.stubGlobal('Cypress', { expose: (key: string) => new Map(Object.entries(values)).get(key) });
  vi.stubGlobal('it', Object.assign(runTheTest, { skip: skipTheTest }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('A test that needs a service outside the application', () => {
  it('runs when the service answers, and is skipped when it does not', () => {
    cypressGives({ services: { ldap: false, s3: true, splunk: false } });

    expect(itNeeds('s3')).toBe(runTheTest);
    expect(itNeeds('ldap')).toBe(skipTheTest);
    expect(itNeeds('splunk')).toBe(skipTheTest);
  });

  // No answer is a fault of the configuration. A skip would hide every test
  // of the service.
  it.each([
    ['no answers at all', {}],
    ['answers that are not an object', { services: 'ldap' }],
    ['answers that are null', { services: null }],
    ['no answer for the service', { services: { s3: true } }],
    ['an answer that is not true or false', { services: { ldap: 'yes' } }],
  ])('is an error when the configuration gives %s', (_label, values) => {
    cypressGives(values);

    expect(() => itNeeds('ldap')).toThrow(
      new TypeError('The configuration gave no answer for the service ldap. See cypress.config.ts.'),
    );
  });
});

describe('The addresses that the configuration gives to the specs', () => {
  it('are the address of the S3 gateway and the address of Splunk', () => {
    cypressGives({ s3Endpoint: 'http://127.0.0.1:7070', splunkAddress: 'https://localhost:8089' });

    expect(s3Endpoint()).toBe('http://127.0.0.1:7070');
    expect(splunkAddress()).toBe('https://localhost:8089');
  });

  it.each([
    ['no address', {}],
    ['an empty address', { s3Endpoint: '', splunkAddress: '' }],
    ['an address that is not text', { s3Endpoint: 7070, splunkAddress: 8089 }],
  ])('are an error when the configuration gives %s', (_label, values) => {
    cypressGives(values);

    expect(() => s3Endpoint()).toThrow(
      new TypeError('The configuration gave no address for the S3 gateway. See cypress.config.ts.'),
    );
    expect(() => splunkAddress()).toThrow(
      new TypeError('The configuration gave no address for Splunk. See cypress.config.ts.'),
    );
  });
});
