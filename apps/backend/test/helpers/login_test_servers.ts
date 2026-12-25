import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import { formatWithOptions } from 'node:util';
import express from 'express';
import type { Request as BrowserRequest, Response as BrowserResponse, NextFunction } from 'express';
import session from 'express-session';
import passport from 'passport';
import { vi } from 'vitest';

// What the specs of the login strategies share: a login server on this
// machine, the side of Heimdall with passport, and a guard for what a test
// writes to the output of the service.

const CONSOLE_LEVELS = ['debug', 'error', 'info', 'log', 'warn'] as const;

// A request as a login server on this machine received it.
export type Asked = {
  authorization: null | string;
  body: string;
  method: string;
  path: string;
};

// The port that the system gave to a server on this machine.
export function originOf(server: Server): string {
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The test server has no port.');
  }
  return `http://127.0.0.1:${address.port}`;
}

// A guard for every test: no secret is in anything that was written. Call it
// after the mocks are restored, so that its own failure can be written.
export function refuseSecretsIn(written: string[], secrets: Record<string, string>) {
  const everythingWritten = written.join('\n');
  for (const [name, secret] of Object.entries(secrets)) {
    if (everythingWritten.includes(secret)) {
      throw new Error(`The ${name} was written to the console or to an output stream.`);
    }
  }
}

// The side of Heimdall, as far as a login needs it: an express application
// with one address that passport guards with the strategy of the given name,
// as the application's controller does. A browser is a fetch that follows no
// redirect and keeps the session cookie. The user that passport accepts is
// kept; an error that passport passes on is kept, and answered with 500.
// The same guard is at /authn/login and at the two addresses of the
// application for the strategy: /authn/<name> and /authn/<name>/callback.
export async function startHeimdall(strategy: string, options: { trustProxy?: boolean; withSession?: boolean } = {}) {
  const errors: unknown[] = [];
  const users: unknown[] = [];
  let cookie = '';
  const app = express();
  // A test server too gives no name and version of its framework.
  app.disable('x-powered-by');
  if (options.trustProxy === true) {
    app.set('trust proxy', true);
  }
  if (options.withSession === true) {
    app.use(session({ resave: false, saveUninitialized: true, secret: 'the-session-secret-of-this-test' }));
  }
  app.get(
    ['/authn/login', `/authn/${strategy}`, `/authn/${strategy}/callback`],
    passport.authenticate(strategy, { session: false }),
    (request: BrowserRequest, response: BrowserResponse) => {
      users.push(request.user);
      response.json({});
    },
  );
  // express knows an error handler by its four parameters.
  app.use((error: unknown, _request: BrowserRequest, response: BrowserResponse, next: NextFunction) => {
    errors.push(error);
    if (response.headersSent) {
      next(error);
      return;
    }
    response.status(500).json({});
  });
  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => {
      resolve(listening);
    });
  });
  const visit = async (query: Record<string, string>, { headers = {}, path = '/authn/login' }: { headers?: Record<string, string>; path?: string } = {}) => {
    const answer = await fetch(
      `${originOf(server)}${path}?${new URLSearchParams(query).toString()}`,
      { headers: cookie === '' ? headers : { ...headers, cookie }, redirect: 'manual' },
    );
    const [given] = answer.headers.getSetCookie();
    if (given !== undefined) {
      [cookie] = given.split(';', 1);
    }
    return answer;
  };
  return {
    // A browser that comes back with a code. It was sent to the login server
    // first, and brings the state that it got then.
    comeBackWith: async (code: string) => {
      const sentToLoginServer = await visit({});
      const state = new URL(sentToLoginServer.headers.get('location') ?? '').searchParams.get('state') ?? '';
      return visit({ code, state });
    },
    errors,
    origin: originOf(server),
    stop: () => stopped(server),
    users,
    visit,
  };
}

// A login server on this machine, on a port that the system gives. The spec
// says what it answers to each request.
export async function startLoginServer(answer: (asked: Asked, response: ServerResponse) => void) {
  const server = createServer((request, response) => {
    const sent: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      sent.push(chunk);
    });
    request.on('end', () => {
      answer(
        {
          authorization: request.headers.authorization ?? null,
          body: Buffer.concat(sent).toString(),
          method: request.method ?? '',
          path: request.url ?? '',
        },
        response,
      );
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return { origin: originOf(server), stop: () => stopped(server) };
}

export function stopped(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => {
      resolve();
    });
  });
}

// Everything that a test writes to the console or to the output streams,
// as text. Node formats a console call the same way; here an object is
// written to its full depth, so that a secret deep inside one is found.
// The console has streams of its own, which a logger can write to with no
// console call (winston does): those are watched too.
export function watchOutput(): string[] {
  const written: string[] = [];
  const streams = new Set<unknown>([
    process.stderr,
    process.stdout,
    Reflect.get(console, '_stderr'),
    Reflect.get(console, '_stdout'),
  ]);
  for (const stream of streams) {
    if (hasWrite(stream)) {
      vi.spyOn(stream, 'write').mockImplementation((chunk) => {
        written.push(String(chunk));
        return true;
      });
    }
  }
  for (const level of CONSOLE_LEVELS) {
    vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => {
      written.push(formatWithOptions({ depth: null }, ...parts));
    });
  }
  return written;
}

// A stream that text is written to.
function hasWrite(stream: unknown): stream is { write: (chunk: unknown) => boolean } {
  return typeof stream === 'object' && stream !== null && 'write' in stream && typeof stream.write === 'function';
}
