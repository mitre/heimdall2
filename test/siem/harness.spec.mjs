import { describe, expect, it } from 'vitest';
import {
  commandEnvironment,
  createRun,
  parseOptions,
  pinnedCleanupImage,
  qualifyRuntime,
  redact,
} from './harness.mjs';

const consent = { HDF_SIEM_ACCEPT_SPLUNK_TERMS: 'yes' };
const splunkTest = ['--target', 'splunk', '--', 'npm', 'run', 'test:ci'];
const generatedPassword = /^Hdf-[0-9a-f]{48}!$/v;
const generatedToken = /^[0-9a-f]{48}$/v;
const generatedProject = /^heimdall-siem-[0-9a-f]{32}$/v;
const pinnedImage = /^testcontainers\/ryuk:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/v;

describe('The options of the SIEM test-service runner', () => {
  it('refuses the splunk target unless HDF_SIEM_ACCEPT_SPLUNK_TERMS is yes', () => {
    expect(() => parseOptions(splunkTest, {})).toThrow('HDF_SIEM_ACCEPT_SPLUNK_TERMS=yes');
    expect(() => parseOptions(splunkTest, { HDF_SIEM_ACCEPT_SPLUNK_TERMS: 'true' })).toThrow('HDF_SIEM_ACCEPT_SPLUNK_TERMS=yes');
    expect(parseOptions(splunkTest, consent).acceptSplunk).toBe(true);
  });

  it('takes the command to run from the words after "--"', () => {
    expect(parseOptions(['--target', 'splunk', '--', 'npm', 'run', 'test:ci', '-w', 'a b'], consent).command).toEqual([
      'npm',
      'run',
      'test:ci',
      '-w',
      'a b',
    ]);
  });

  it('refuses a missing target, an unknown target and a missing command', () => {
    expect(() => parseOptions(['--', 'npm', 'test'], consent)).toThrow('--target splunk');
    expect(() => parseOptions(['--target', 'elasticsearch', '--', 'npm', 'test'], consent)).toThrow('--target splunk');
    expect(() => parseOptions(['--target', 'splunk'], consent)).toThrow('command to run');
  });

  it('reads the emulation consent and the image setting from the environment', () => {
    const plain = parseOptions(splunkTest, consent);

    expect(plain.allowEmulation).toBe(false);
    expect(plain.image).toBeUndefined();

    const local = parseOptions(splunkTest, {
      ...consent,
      HDF_SIEM_ALLOW_AMD64_EMULATION: 'yes',
      HDF_SIEM_SPLUNK_IMAGE: 'splunk/splunk:latest',
    });

    expect(local.allowEmulation).toBe(true);
    expect(local.image).toBe('splunk/splunk:latest');
  });
});

describe('A run of the SIEM test service', () => {
  it('generates a different password, collector token and project name for each run', () => {
    const first = createRun({ acceptSplunk: true });
    const second = createRun({ acceptSplunk: true });

    expect(first.credentials.password).toMatch(generatedPassword);
    expect(first.credentials.token).toMatch(generatedToken);
    expect(first.project).toMatch(generatedProject);
    expect(second.credentials.password).not.toBe(first.credentials.password);
    expect(second.credentials.token).not.toBe(first.credentials.token);
    expect(second.project).not.toBe(first.project);
  });

  it('gives the Compose command the credentials and, with consent, the terms arguments', () => {
    const run = createRun({ acceptSplunk: true });

    expect(run.composeEnvironment).toEqual({
      SPLUNK_GENERAL_TERMS: '--accept-sgt-current-at-splunk-com',
      SPLUNK_HEC_TOKEN: run.credentials.token,
      SPLUNK_PASSWORD: run.credentials.password,
      SPLUNK_START_ARGS: '--accept-license',
    });
  });

  it('gives Splunk no terms arguments without consent', () => {
    const run = createRun({ acceptSplunk: false });

    expect(run.composeEnvironment.SPLUNK_START_ARGS).toBe('');
    expect(run.composeEnvironment.SPLUNK_GENERAL_TERMS).toBe('');
  });

  it('names a local image for the Compose command only when one is given', () => {
    const pinned = createRun({ acceptSplunk: true });
    const local = createRun({
      acceptSplunk: true,
      image: 'splunk/splunk:latest',
    });

    expect(Object.keys(pinned.composeEnvironment)).not.toContain('HDF_SIEM_SPLUNK_IMAGE');
    expect(local.composeEnvironment.HDF_SIEM_SPLUNK_IMAGE).toBe('splunk/splunk:latest');
  });
});

describe('The check of the container runtime', () => {
  const options = { allowEmulation: false };
  const amd64 = {
    Architecture: 'x86_64',
    OSType: 'linux',
  };
  const arm64 = {
    Architecture: 'aarch64',
    OSType: 'linux',
  };

  it('pins the cleanup image by version and digest', () => {
    expect(pinnedCleanupImage).toMatch(pinnedImage);
  });

  it('accepts a Linux AMD64 runtime, with no cleanup image set or with the pinned one', () => {
    expect(() => {
      qualifyRuntime(amd64, options, {});
    }).not.toThrow();
    expect(() => {
      qualifyRuntime(amd64, options, { RYUK_CONTAINER_IMAGE: pinnedCleanupImage });
    }).not.toThrow();
  });

  it('stops on ARM unless HDF_SIEM_ALLOW_AMD64_EMULATION is yes, and names the setting', () => {
    expect(() => {
      qualifyRuntime(arm64, options, {});
    }).toThrow('HDF_SIEM_ALLOW_AMD64_EMULATION=yes');
    expect(() => {
      qualifyRuntime(arm64, { allowEmulation: true }, {});
    }).not.toThrow();
  });

  it('refuses a runtime that does not run Linux containers', () => {
    expect(() => {
      qualifyRuntime({
        Architecture: 'x86_64',
        OSType: 'windows',
      }, options, {});
    }).toThrow('Linux containers');
  });

  it('refuses a disabled cleanup container and a cleanup image that is not the pinned one', () => {
    expect(() => {
      qualifyRuntime(amd64, options, { TESTCONTAINERS_RYUK_DISABLED: 'true' });
    }).toThrow('cleanup container');
    expect(() => {
      qualifyRuntime(amd64, options, { RYUK_CONTAINER_IMAGE: 'testcontainers/ryuk:latest' });
    }).toThrow('RYUK_CONTAINER_IMAGE');
  });
});

describe('What the harness gives to the command and prints', () => {
  it('gives the command the address and the login of the service', () => {
    expect(commandEnvironment({
      collectorPort: 32_769,
      host: 'localhost',
      managementPort: 32_770,
      password: 'Hdf-secret!',
      token: 'abc123',
    })).toEqual({
      SPLUNK_HEC_PORT: '32769',
      SPLUNK_HEC_TOKEN: 'abc123',
      SPLUNK_HOST: 'localhost',
      SPLUNK_PASSWORD: 'Hdf-secret!',
      SPLUNK_PORT: '32770',
      SPLUNK_SCHEME: 'http',
      SPLUNK_USERNAME: 'admin',
    });
  });

  it('removes every secret from a message and keeps the reason', () => {
    const message = redact('login failed for admin:Hdf-secret! with token abc123', ['abc123', 'Hdf-secret!', '']);

    expect(message).toBe('login failed for admin:[REDACTED] with token [REDACTED]');
  });
});
