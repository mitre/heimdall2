// Checks and settings for the SIEM test-service runner (run.mjs). Nothing in
// this file starts a container or writes a file.
// Source: mitre/hdf-libs test/siem/harness.mjs at commit 277d2fc84c, reduced
// to the Splunk service.
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';

const usage = 'usage: run.mjs --target splunk -- <command to run> [arguments]';

// The cleanup container (ryuk) that testcontainers starts to remove the
// service when the runner dies. The runner sets this image itself.
export const pinnedCleanupImage = 'testcontainers/ryuk:0.14.0@sha256:7c1a8a9a47c780ed0f983770a662f80deb115d95cce3e2daa3d12115b8cd28f0';

// commandEnvironment(connection): the variables that the command gets, so
// that a test can find the service. The scheme is http: the service listens
// on the loopback address only and is removed after the run.
export function commandEnvironment({ collectorPort, host, managementPort, password, token }) {
  return {
    SPLUNK_HEC_PORT: String(collectorPort),
    SPLUNK_HEC_TOKEN: token,
    SPLUNK_HOST: host,
    SPLUNK_PASSWORD: password,
    SPLUNK_PORT: String(managementPort),
    SPLUNK_SCHEME: 'http',
    SPLUNK_USERNAME: 'admin',
  };
}

// createRun(options): a new project name, password and collector token for
// one run, and the environment for the Compose command. The credentials
// exist in memory and in that environment only. Splunk gets its terms
// arguments only when options.acceptSplunk is true.
export function createRun({ acceptSplunk, image }) {
  const credentials = {
    password: `Hdf-${randomBytes(24).toString('hex')}!`,
    token: randomBytes(24).toString('hex'),
  };
  const composeEnvironment = {
    SPLUNK_GENERAL_TERMS: acceptSplunk ? '--accept-sgt-current-at-splunk-com' : '',
    SPLUNK_HEC_TOKEN: credentials.token,
    SPLUNK_PASSWORD: credentials.password,
    SPLUNK_START_ARGS: acceptSplunk ? '--accept-license' : '',
  };
  if (image) {
    composeEnvironment.HDF_SIEM_SPLUNK_IMAGE = image;
  }
  return {
    composeEnvironment,
    credentials,
    project: `heimdall-siem-${randomBytes(16).toString('hex')}`,
  };
}

// parseOptions(commandLine, environment): reads "--target splunk -- command
// ..." and the consent settings. It stops before anything starts when
// Splunk's terms are not accepted.
export function parseOptions(commandLine, environment) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args: commandLine,
    options: { target: { type: 'string' } },
  });
  if (values.target !== 'splunk') {
    throw new Error(`${usage}\nSpecify --target splunk`);
  }
  if (environment.HDF_SIEM_ACCEPT_SPLUNK_TERMS !== 'yes') {
    throw new Error('Splunk starts only after you accept its General Terms: set HDF_SIEM_ACCEPT_SPLUNK_TERMS=yes');
  }
  if (positionals.length === 0) {
    throw new Error(`${usage}\nName the command to run after "--"`);
  }
  return {
    acceptSplunk: true,
    allowEmulation: environment.HDF_SIEM_ALLOW_AMD64_EMULATION === 'yes',
    command: positionals,
    image: environment.HDF_SIEM_SPLUNK_IMAGE || undefined,
    target: values.target,
  };
}

// qualifyRuntime(info, options, environment): stops when the container
// runtime cannot run the service as tested. info is the output of
// "docker info".
export function qualifyRuntime(info, options, environment) {
  if (info.OSType !== 'linux') {
    throw new Error('Linux containers are required');
  }
  if (environment.TESTCONTAINERS_RYUK_DISABLED === 'true') {
    throw new Error('The cleanup container must stay enabled: remove TESTCONTAINERS_RYUK_DISABLED');
  }
  if (environment.RYUK_CONTAINER_IMAGE && environment.RYUK_CONTAINER_IMAGE !== pinnedCleanupImage) {
    throw new Error('The runner uses its own qualified cleanup image: remove RYUK_CONTAINER_IMAGE from the environment');
  }
  if (!['amd64', 'x86_64'].includes(info.Architecture) && !options.allowEmulation) {
    throw new Error('The Splunk image is AMD64 only. To run it with emulation on this runtime, set HDF_SIEM_ALLOW_AMD64_EMULATION=yes');
  }
}

// redact(value, secrets): the text without any of the secrets.
export function redact(value, secrets) {
  let result = String(value);
  const longestFirst = secrets.filter(Boolean).toSorted((a, b) => b.length - a.length);
  for (const secret of longestFirst) {
    result = result.replaceAll(secret, '[REDACTED]');
  }
  return result;
}
