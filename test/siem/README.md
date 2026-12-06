# Splunk test service

Some tests need a Splunk server. This directory starts one for a test run and
removes it afterwards. The server is a container. It listens on the loopback
address only, on free ports that the container engine selects. It does not use
Splunk's default port 8089, because that port can belong to another Splunk on
your machine.

Source: `test/siem` of [mitre/hdf-libs](https://github.com/mitre/hdf-libs) at
commit `277d2fc84c`, reduced to the Splunk service.

## Before you start

- Use the Node.js version of this repository and run `npm ci`.
- You need a container engine with Docker Compose (Docker Desktop, OrbStack,
  Docker Engine). To use an engine that is not your default, set `DOCKER_HOST`.
- Read the current
  [Splunk General Terms](https://www.splunk.com/en_us/legal/splunk-general-terms.html).
  The service starts only after you accept them.
- The Splunk container has a memory limit of 4 GB. Splunk needs a few minutes
  to start.

## Run the hdf-converters tests with Splunk

Run this command from the repository root:

```sh
HDF_SIEM_ACCEPT_SPLUNK_TERMS=yes \
  npm run siem -w @heimdall/cypress-tests -- --target splunk -- \
  npm run test:ci -w @mitre/hdf-converters
```

The runner does these steps:

1. It checks the settings and the container engine.
2. It makes a new password and a new collector token for this run.
3. It starts Splunk and waits until the management port and the event
   collector answer.
4. It runs the command after the second `--`.
5. It removes Splunk, also when the command fails.
6. It ends with the exit status of the command.

The hdf-converters suite also has SonarQube tests. They need the mock server.
Start it in a second terminal before you run the suite:

```sh
npm run mock-json -w @heimdall/cypress-tests
```

## What the command gets

The runner gives these variables to the command:

- `SPLUNK_HOST`: the address of the service.
- `SPLUNK_PORT`: the management port.
- `SPLUNK_SCHEME`: `http`. The service is local and lives for one run.
- `SPLUNK_USERNAME`: `admin`.
- `SPLUNK_PASSWORD`: the password of this run.
- `SPLUNK_HEC_PORT`: the port of the event collector.
- `SPLUNK_HEC_TOKEN`: the collector token of this run.

A test that needs Splunk reads these variables. Without them, the test is
skipped. The password and the token are not written to a file, and the runner
does not print them.

## Settings

Set these in the environment of the command.

- `HDF_SIEM_ACCEPT_SPLUNK_TERMS=yes`: you accept the Splunk General Terms for
  this run. Without this setting the runner stops and starts nothing.
- `HDF_SIEM_ALLOW_AMD64_EMULATION=yes`: the Splunk image is for AMD64 only. On
  an ARM64 machine (for example a Mac with Apple silicon) the runner stops
  unless you set this.
- `HDF_SIEM_SPLUNK_IMAGE=<image>`: the name of a local image. Use it only when
  your engine cannot pull the pinned image. The runner then prints that the
  image is not the pinned one.

`compose.yaml` pins the Splunk image by version and digest. The runner pins
the cleanup container that Testcontainers uses. Do not set
`RYUK_CONTAINER_IMAGE` and do not disable the cleanup container: the runner
refuses the run.

## Test the runner itself

These tests do not need a container engine:

```sh
npm run test:siem -w @heimdall/cypress-tests
```

## If something goes wrong

- **"Splunk starts only after you accept its General Terms"**: set
  `HDF_SIEM_ACCEPT_SPLUNK_TERMS=yes`.
- **"The Splunk image is AMD64 only"**: set
  `HDF_SIEM_ALLOW_AMD64_EMULATION=yes`.
- **The engine cannot pull the image**: get the image in a way that your
  organization permits, load it into the engine, and set
  `HDF_SIEM_SPLUNK_IMAGE` to its name.
- **"Resources of heimdall-siem-… remain after the removal"**: list them with
  `docker ps -a --filter label=com.docker.compose.project=<project>` and
  remove them.
