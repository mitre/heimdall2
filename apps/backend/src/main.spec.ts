import { createHmac } from 'node:crypto';
import { ServerResponse } from 'node:http';
import { ExpressAdapter } from '@nestjs/platform-express';
import type { Express, Request, RequestHandler, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { watchOutput } from '../test/helpers/login_test_servers';
import { ConfigService } from './config/config.service';

const bootstrap = vi.hoisted((): { app: unknown } => ({ app: undefined }));
vi.mock('@nestjs/core', () => ({ NestFactory: { create: () => Promise.resolve(bootstrap.app) } }));
vi.mock('./app.module', () => ({ AppModule: class {} }));
// The session secret that the settings give. A test puts its own answer here.
// It keeps what the function was asked with. With a refusal, the function
// ends with it, as the real one does for a value that is too short.
const sessionSecret = vi.hoisted((): { askedWith: unknown[]; given: { secret: string; warning?: string }; refusal?: Error } => ({ askedWith: [], given: { secret: 'the-session-secret-of-this-spec-with-64-characters-in-it-0123456789' } }));
vi.mock('./config/session_secret', () => ({
  sessionSecretOf: (settings: unknown) => {
    sessionSecret.askedWith.push(settings);
    if (sessionSecret.refusal !== undefined) {
      throw sessionSecret.refusal;
    }
    return sessionSecret.given;
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  sessionSecret.askedWith = [];
  sessionSecret.given = { secret: 'the-session-secret-of-this-spec-with-64-characters-in-it-0123456789' };
  sessionSecret.refusal = undefined;
});

async function bootApp(values: Record<string, string>, tenable: string[] = []) {
  const { app, config, listen, use } = await startMain(values, tenable);
  await vi.waitFor(() => expect(listen).toHaveBeenCalled());
  const middleware: unknown[][] = use.mock.calls;
  const limiter = middleware.find(arguments_ => arguments_[0] === '/authn/login')![1] as RequestHandler;
  const session = middleware.find(arguments_ => typeof arguments_[0] === 'function' && arguments_[0].name === 'session')?.[0] as RequestHandler | undefined;
  return { app, config, limiter, session };
}

function login(app: Express, limiter: RequestHandler, peer: string, forwarded: string) {
  return new Promise<number>((resolve, reject) => {
    const clientRequest = request(app, peer, forwarded);
    const response = Object.assign(new ServerResponse(clientRequest), {
      send: (): Response => {
        resolve(response.statusCode);
        return response;
      },
      status: (code: number): Response => {
        response.statusCode = code;
        return response;
      },
    }) as Response;
    void limiter(clientRequest, response, (error?: unknown) => {
      if (error) {
        reject(error instanceof Error ? error : new Error('Login middleware failed'));
      } else {
        resolve(response.statusCode);
      }
    });
  });
}

function request(app: Express, peer: string, forwarded: string) {
  return Object.assign(Object.create(app.request), {
    app,
    headers: { 'x-forwarded-for': forwarded },
    method: 'POST',
    originalUrl: '/authn/login',
    socket: { remoteAddress: peer },
  }) as Request;
}

// The application as NestJS gives it to main.ts, with the settings of a test,
// and main.ts loaded so that its start runs.
async function startMain(values: Record<string, string>, tenable: string[] = []) {
  vi.resetModules();
  const config = Object.create(ConfigService.prototype) as ConfigService;
  const environment = new Map(Object.entries(values));
  vi.spyOn(config, 'get').mockImplementation(key => environment.get(key));
  vi.spyOn(config, 'getTenableHostUrl').mockReturnValue(tenable);
  vi.spyOn(config, 'getSplunkHostUrl').mockReturnValue('');
  vi.spyOn(config, 'getDbConfig').mockReturnValue({});
  vi.spyOn(config, 'getSSLConfig').mockReturnValue(false);
  const app = new ExpressAdapter().getInstance<Express>();
  const get = app.get.bind(app);
  Object.assign(app, {
    enableShutdownHooks: (): void => undefined,
    get: (key: unknown) => typeof key === 'string' ? get(key) : config,
    getHttpAdapter: () => ({ getInstance: () => app }),
    useGlobalPipes: (): void => undefined,
  });
  const listen = vi.spyOn(app, 'listen').mockImplementation(() => undefined as never);
  const use = vi.spyOn(app, 'use');
  bootstrap.app = app;
  await import('./main.js');
  return { app, config, listen, use };
}

describe('login proxy configuration', () => {
  it.each(['nginx', 'bundled'])('gives each client behind managed %s its own login limit', async (mode) => {
    const { app, limiter } = await bootApp({ HEIMDALL_PROXY_MODE: mode, NODE_ENV: 'production' });
    for (let attempt = 0; attempt < 20; attempt++) {
      expect(await login(app, limiter, '127.0.0.1', '192.0.2.1')).toBe(200);
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      expect(await login(app, limiter, '127.0.0.1', '192.0.2.2')).toBe(200);
    }
    expect(await login(app, limiter, '127.0.0.1', '192.0.2.1')).toBe(429);
    expect(await login(app, limiter, '127.0.0.1', '192.0.2.2')).toBe(429);
  });

  it('does not let a direct remote client evade its login limit by spoofing forwarding headers', async () => {
    const { app, limiter } = await bootApp({ HEIMDALL_PROXY_MODE: 'nginx', NODE_ENV: 'production' });
    for (let attempt = 0; attempt < 20; attempt++) {
      expect(await login(app, limiter, '198.51.100.1', `192.0.2.${attempt + 1}`)).toBe(200);
    }
    expect(await login(app, limiter, '198.51.100.1', '192.0.2.100')).toBe(429);
    expect(request(app, '198.51.100.1', '192.0.2.100').ip).toBe('198.51.100.1');
  });

  it.each(['127.0.0.1', '::1', '::ffff:127.0.0.1'])('accepts the closest forwarded client through %s with OAuth enabled', async (peer) => {
    const { app } = await bootApp({ HEIMDALL_PROXY_MODE: 'bundled', NODE_ENV: 'production', OIDC_CLIENTID: 'configured' });
    expect(request(app, peer, '203.0.113.99, 192.0.2.1').ip).toBe('192.0.2.1');
    expect(request(app, '198.51.100.1', '203.0.113.99').ip).toBe('198.51.100.1');
  });

  it.each([
    ['127.0.0.1', [expect.stringContaining('; Secure')]],
    ['198.51.100.1', undefined],
  ])('uses bounded proxy trust for secure OAuth session cookies through %s', async (peer, cookie) => {
    const { app, session } = await bootApp({ HEIMDALL_PROXY_MODE: 'bundled', NODE_ENV: 'production', OIDC_CLIENTID: 'configured' });
    const request_ = request(app, peer, '192.0.2.1');
    request_.headers['x-forwarded-proto'] = 'https';
    const response = new ServerResponse(request_);
    await new Promise<void>((resolve, reject) => {
      session!(request_, response as Response, (error?: unknown) => {
        if (error) {
          reject(error instanceof Error ? error : new Error('Session middleware failed'));
        } else {
          resolve();
        }
      });
    });
    Object.assign(request_.session, { user: 'oauth-user' });
    response.writeHead(200);
    expect(response.getHeader('set-cookie')).toEqual(cookie);
  });

  it.each([
    [{ HEIMDALL_PROXY_MODE: 'external', NODE_ENV: 'production', OIDC_CLIENTID: 'configured' }, [], '192.0.2.1'],
    [{ NODE_ENV: 'production', OIDC_CLIENTID: 'configured' }, [], '192.0.2.1'],
    [{ NODE_ENV: 'production' }, ['https://tenable.example'], '192.0.2.1'],
    [{ HEIMDALL_PROXY_MODE: 'external', NODE_ENV: 'production' }, [], '198.51.100.1'],
    [{ NODE_ENV: 'development', OIDC_CLIENTID: 'configured' }, [], '198.51.100.1'],
  ] as [Record<string, string>, string[], string][])('preserves existing external/non-RPM trust for %j and %j', async (values, tenable, ip) => {
    const { app } = await bootApp(values, tenable);
    expect(request(app, '198.51.100.1', '192.0.2.1').ip).toBe(ip);
  });
});

describe('The session secret at the start of the backend', () => {
  // The cookie of express-session: s:<id>.<HMAC-SHA256 of the id with the secret, in base64 with no padding>.
  async function sessionCookieOf(values: Record<string, string>) {
    const { app, session } = await bootApp(values);
    const request_ = request(app, '127.0.0.1', '192.0.2.1');
    request_.headers['x-forwarded-proto'] = 'https';
    const response = new ServerResponse(request_);
    await new Promise<void>((resolve, reject) => {
      session!(request_, response as Response, (error?: unknown) => {
        if (error) {
          reject(error instanceof Error ? error : new Error('Session middleware failed'));
        } else {
          resolve();
        }
      });
    });
    Object.assign(request_.session, { user: 'oauth-user' });
    response.writeHead(200);
    const [cookie] = response.getHeader('set-cookie') as string[];
    const value = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1, cookie.indexOf(';')));
    const [id, signature] = value.slice(2).split('.', 2);
    return { id, signature };
  }

  // A value that is too short stops the start also on an installation that
  // uses no session yet: the function that refuses it is asked at every start.
  it.each<[string, Record<string, string>, string[]]>([
    ['no login server and no Tenable', { NODE_ENV: 'production' }, []],
    ['a login server', { NODE_ENV: 'production', OIDC_CLIENTID: 'configured' }, []],
    ['Tenable', { NODE_ENV: 'production' }, ['https://tenable.example']],
  ])('asks the settings of the application for the session secret one time at a start with %s', async (_label, values, tenable) => {
    const { config } = await bootApp(values, tenable);

    expect(sessionSecret.askedWith).toHaveLength(1);
    expect(sessionSecret.askedWith.at(0)).toBe(config);
  });

  // The real function ends with an error for a value that is too short. The
  // start of main.ts is a promise that nothing waits for, so Node gets its
  // error as an unhandled rejection and ends the process with exit 1. The
  // listeners of the test runner are put aside for this one test, so that the
  // rejection can be read here.
  it.each<[string, Record<string, string>, string[]]>([
    ['no login server and no Tenable', { NODE_ENV: 'production' }, []],
    ['a login server', { NODE_ENV: 'production', OIDC_CLIENTID: 'configured' }, []],
  ])('ends the start with the refusal of the session secret, and listens on no port, with %s', async (_label, values, tenable) => {
    sessionSecret.refusal = new Error('the refusal of the session secret of this spec');
    const listenersOfTheRunner = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    const rejected = new Promise<unknown>((resolve) => {
      process.once('unhandledRejection', resolve);
    });
    try {
      const { listen, use } = await startMain(values, tenable);

      expect(await rejected).toBe(sessionSecret.refusal);
      expect(listen).not.toHaveBeenCalled();
      const middleware: unknown[][] = use.mock.calls;
      expect(middleware.some(arguments_ => typeof arguments_[0] === 'function' && arguments_[0].name === 'session')).toBe(false);
    } finally {
      for (const listener of listenersOfTheRunner) {
        process.on('unhandledRejection', listener);
      }
    }
  });

  it('signs the session cookie with the secret that the settings give', async () => {
    const { id, signature } = await sessionCookieOf({ HEIMDALL_PROXY_MODE: 'bundled', NODE_ENV: 'production', OIDC_CLIENTID: 'configured' });

    expect(signature).toBe(createHmac('sha256', sessionSecret.given.secret).update(id).digest('base64').replaceAll('=', ''));
  });

  it('writes the warning of the session secret to the log one time when a session is used, and not when none is used', async () => {
    const WARNING = 'the warning of the session secret of this spec';
    sessionSecret.given = { secret: sessionSecret.given.secret, warning: WARNING };
    const written = watchOutput();
    const timesIn = (text: string) => text.split(WARNING).length - 1;

    await bootApp({ NODE_ENV: 'production', OIDC_CLIENTID: 'configured' });
    const withALoginServer = written.join('');
    written.length = 0;
    await bootApp({ NODE_ENV: 'production' }, ['https://tenable.example']);
    const withTenable = written.join('');
    written.length = 0;
    await bootApp({ NODE_ENV: 'production' });
    const withNoSession = written.join('');

    expect(timesIn(withALoginServer)).toBe(1);
    expect(timesIn(withTenable)).toBe(1);
    expect(timesIn(withNoSession)).toBe(0);
    // The secret is in none of the three logs, and no end of it.
    const logs = `${withALoginServer}${withTenable}${withNoSession}`;
    expect(logs).not.toContain(sessionSecret.given.secret);
    expect(logs).not.toContain(sessionSecret.given.secret.slice(0, 12));
    expect(logs).not.toContain(sessionSecret.given.secret.slice(-12));
  });
});
