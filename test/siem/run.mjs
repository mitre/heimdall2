// Starts Splunk for a test run, runs one command with the address and the
// login of that Splunk in its environment, and removes Splunk again.
//
//   node test/siem/run.mjs --target splunk -- <command> [arguments]
//
// See README.md. Source: mitre/hdf-libs test/siem/run.mjs at commit
// 277d2fc84c, reduced to the Splunk service and to "run a command".
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DockerComposeEnvironment, Wait } from 'testcontainers';
import { commandEnvironment, createRun, parseOptions, pinnedCleanupImage, qualifyRuntime, redact } from './harness.mjs';

const folder = path.dirname(fileURLToPath(import.meta.url));
const execFileAsync = promisify(execFile);
const service = 'splunk-1';
const resourceListings = [['ps', '-aq'], ['network', 'ls', '-q'], ['volume', 'ls', '-q']];

// main({ commandLine, environment }): the whole run. Returns the exit status
// of the command. Throws, with the credentials removed from the message,
// when the checks refuse the run or the service cannot start or be removed.
export async function main({ commandLine = process.argv.slice(2), environment = process.env } = {}) {
  const options = parseOptions(commandLine, environment);
  const information = await execFileAsync('docker', ['info', '--format', '{{json .}}'], { timeout: 30_000 });
  qualifyRuntime(JSON.parse(information.stdout), options, environment);
  // testcontainers reads this when it starts its cleanup container.
  process.env.RYUK_CONTAINER_IMAGE = pinnedCleanupImage;
  const run = createRun(options);
  const interruption = new AbortController();
  const interrupt = () => {
    interruption.abort();
  };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  const state = { started: undefined };
  try {
    return await runWithService({
      start: async () => {
        state.started = await new DockerComposeEnvironment(folder, 'compose.yaml')
          .withProjectName(run.project)
          .withEnvironment(run.composeEnvironment)
          .withStartupTimeout(600_000)
          .withWaitStrategy(service, Wait.forHealthCheck())
          .up(['splunk']);
        return state.started;
      },
      stop: async () => {
        await (state.started
          ? state.started.down({
            removeVolumes: true,
            timeout: 30_000,
          })
          : removeProject(run));
        await assertNothingRemains(run.project);
      },
      work: (started) => {
        const container = started.getContainer(service);
        const connection = {
          collectorPort: container.getMappedPort(8088),
          host: container.getHost(),
          managementPort: container.getMappedPort(8089),
          password: run.credentials.password,
          token: run.credentials.token,
        };
        console.log(`Splunk is ready on ${connection.host}: management port ${connection.managementPort}, collector port ${connection.collectorPort}`);
        if (options.image) {
          console.log(`Splunk image: ${options.image} (from HDF_SIEM_SPLUNK_IMAGE; this is NOT the pinned image)`);
        }
        return runCommand(options.command, commandEnvironment(connection), interruption.signal);
      },
    });
  } catch (error) {
    throw new Error(redact(asError(error).message, Object.values(run.credentials)), { cause: error });
  } finally {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}

// runCommand(command, extraEnvironment, signal): runs the command without a
// shell and resolves with its exit status. When the signal aborts, the
// command is ended and the status is 1.
export function runCommand(command, extraEnvironment, signal) {
  const [file, ...commandArguments] = command;
  return new Promise((resolve, reject) => {
    const child = spawn(file, commandArguments, {
      env: {
        ...process.env,
        ...extraEnvironment,
      },
      signal,
      stdio: 'inherit',
    });
    child.on('error', (error) => {
      if (error.name === 'AbortError') {
        resolve(1);
      } else {
        reject(error);
      }
    });
    child.on('exit', (code) => {
      resolve(code ?? 1);
    });
  });
}

// runWithService({ start, stop, work }): start the service, do the work with
// it, and remove the service in every case. The result is the result of the
// work. A failure of the work and a failure of the removal are both reported.
export async function runWithService({ start, stop, work }) {
  const outcome = await attempt(async () => work(await start()));
  const removal = await attempt(stop);
  if (outcome.failure && removal.failure) {
    throw new AggregateError(
      [outcome.failure, removal.failure],
      `${outcome.failure.message}; ${removal.failure.message}`,
      { cause: removal.failure },
    );
  }
  const failure = outcome.failure ?? removal.failure;
  if (failure) {
    throw failure;
  }
  return outcome.result;
}

function asError(value) {
  return value instanceof Error ? value : new Error(String(value));
}

// assertNothingRemains(project): fails when a container, network or volume
// of this run is still there after the removal.
async function assertNothingRemains(project) {
  for (const listing of resourceListings) {
    const remaining = await execFileAsync('docker', [...listing, '--filter', `label=com.docker.compose.project=${project}`], { timeout: 60_000 });
    if (remaining.stdout.trim()) {
      throw new Error(`Resources of ${project} remain after the removal (docker ${listing.join(' ')})`);
    }
  }
}

// attempt(action): the result of the action, or the error it failed with.
async function attempt(action) {
  try {
    return {
      failure: undefined,
      result: await action(),
    };
  } catch (error) {
    return {
      failure: asError(error),
      result: undefined,
    };
  }
}

// removeProject(run): removes what Compose made when the start did not
// finish, so that no started service object exists.
function removeProject(run) {
  return execFileAsync(
    'docker',
    ['compose', '--project-name', run.project, '-f', path.join(folder, 'compose.yaml'), 'down', '--volumes', '--timeout', '30'],
    {
      env: {
        ...process.env,
        ...run.composeEnvironment,
      },
      timeout: 120_000,
    },
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(asError(error).message);
    process.exitCode = 1;
  }
}
