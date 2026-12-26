import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { runCommand, runWithService } from './run.mjs';

describe('The life of the test service around a command', () => {
  it('starts the service, runs the work with it, removes it and returns the result', async () => {
    const calls = [];
    const result = await runWithService({
      start: () => {
        calls.push('start');
        return Promise.resolve('service');
      },
      stop: () => {
        calls.push('stop');
        return Promise.resolve();
      },
      work: (service) => {
        calls.push(`work with ${service}`);
        return Promise.resolve(3);
      },
    });

    expect(result).toBe(3);
    expect(calls).toEqual(['start', 'work with service', 'stop']);
  });

  it('removes the service when the work fails, and reports the failure of the work', async () => {
    const calls = [];

    await expect(runWithService({
      start: () => Promise.resolve('service'),
      stop: () => {
        calls.push('stop');
        return Promise.resolve();
      },
      work: () => Promise.reject(new Error('the command could not start')),
    })).rejects.toThrow('the command could not start');
    expect(calls).toEqual(['stop']);
  });

  it('removes what was started when the start itself fails', async () => {
    const calls = [];

    await expect(runWithService({
      start: () => Promise.reject(new Error('the image is missing')),
      stop: () => {
        calls.push('stop');
        return Promise.resolve();
      },
      work: () => Promise.resolve(0),
    })).rejects.toThrow('the image is missing');
    expect(calls).toEqual(['stop']);
  });

  it('reports the two failures when the work and the removal fail', async () => {
    await expect(runWithService({
      start: () => Promise.resolve('service'),
      stop: () => Promise.reject(new Error('a container remains')),
      work: () => Promise.reject(new Error('the command could not start')),
    })).rejects.toThrow('the command could not start; a container remains');
  });

  it('fails when the work passed and the removal failed', async () => {
    await expect(runWithService({
      start: () => Promise.resolve('service'),
      stop: () => Promise.reject(new Error('a container remains')),
      work: () => Promise.resolve(0),
    })).rejects.toThrow('a container remains');
  });
});

describe('The command that the harness runs', () => {
  it('gets the extra environment and its exit status is returned', async () => {
    const status = await runCommand(
      [process.execPath, '-e', 'process.exitCode = process.env.SPLUNK_PORT === "32770" ? 7 : 1'],
      { SPLUNK_PORT: '32770' },
    );

    expect(status).toBe(7);
  });

  it('keeps each word of the command as one argument, without a shell', async () => {
    const status = await runCommand(
      [process.execPath, '-e', 'process.exitCode = process.argv[1] === "a b && exit 9" ? 0 : 1', 'a b && exit 9'],
      {},
    );

    expect(status).toBe(0);
  });

  // The command would end by itself with status 0 after five seconds. Status
  // 1 before that time shows that the interruption ended it.
  it('ends the command and returns status 1 when the run is interrupted', async () => {
    const interruption = new AbortController();
    const started = Date.now();
    const running = runCommand(
      [process.execPath, '-e', 'setTimeout(() => {}, 5000)'],
      {},
      interruption.signal,
    );
    setTimeout(() => {
      interruption.abort();
    }, 300);

    await expect(running).resolves.toBe(1);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('does not run the command when the run is already interrupted', async () => {
    const status = await runCommand(
      [process.execPath, '-e', 'process.exitCode = 0'],
      {},
      AbortSignal.abort(),
    );

    expect(status).toBe(1);
  });

  it('rejects when the command cannot be started', async () => {
    await expect(runCommand(['/nonexistent/command-for-the-siem-harness'], {})).rejects.toThrow('ENOENT');
  });
});
