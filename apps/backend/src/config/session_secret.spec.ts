import type { Server } from 'node:http';
import express from 'express';
import session from 'express-session';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { originOf, stopped } from '../../test/helpers/login_test_servers';
import { SESSION_SECRET_MINIMUM_BYTES, sessionSecretOf } from './session_secret';

const GOOD_SECRET = 'a'.repeat(64);
const RANDOM_KEY = /^[0-9a-f]{128}$/v;
const MISSING = 'SESSION_SECRET is not set. Heimdall signs the session cookie with a random key that only this process knows,'
  + ' so a login in progress fails when the backend restarts or when the login continues on another replica.'
  + ' Run heimdall-ctl setup, or set SESSION_SECRET to 64 random bytes in hex.';
const TOO_SHORT = 'SESSION_SECRET is shorter than 32 bytes. Replace its value in the settings of the backend with 64 random bytes in hex (openssl rand -hex 64).';

// The settings of the backend, as ConfigService gives them. The keys that the
// function asks for are kept.
function settingsWith(values: Record<string, string>) {
  const asked: string[] = [];
  return {
    asked,
    settings: {
      get: (key: string) => {
        asked.push(key);
        return new Map(Object.entries(values)).get(key);
      },
    },
  };
}

const servers: Server[] = [];

// One replica of the backend, as far as its session goes: express-session
// with the secret of the settings, and the store that all replicas share.
async function replica(secret: string, store: session.Store) {
  const app = express();
  app.use(session({ resave: false, saveUninitialized: false, secret, store }));
  app.get('/start', (request, response) => {
    Object.assign(request.session, { state: 'the state of a login' });
    response.json({});
  });
  app.get('/read', (request, response) => {
    response.json({ state: Reflect.get(request.session, 'state') ?? null });
  });
  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => {
      resolve(listening);
    });
  });
  servers.push(server);
  return originOf(server);
}

// A login starts on the first replica and continues on the second, with the
// session cookie of the browser.
async function stateSeenByTheSecondReplica(first: string, second: string) {
  const started = await fetch(`${first}/start`);
  const [cookie] = started.headers.getSetCookie().at(0)?.split(';', 1) ?? [''];
  const read = await fetch(`${second}/read`, { headers: { cookie } });
  const body: unknown = await read.json();
  return typeof body === 'object' && body !== null ? Reflect.get(body, 'state') : undefined;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => stopped(server)));
  vi.restoreAllMocks();
});

describe('The secret that signs the session cookie', () => {
  it('a session that one replica starts is read by another replica when both have the same SESSION_SECRET', async () => {
    const store = new session.MemoryStore();
    const settings = settingsWith({ SESSION_SECRET: GOOD_SECRET }).settings;
    const first = await replica(sessionSecretOf(settings).secret, store);
    const second = await replica(sessionSecretOf(settings).secret, store);

    await expect(stateSeenByTheSecondReplica(first, second)).resolves.toBe('the state of a login');
  });

  it('a session that one replica starts is not read by another replica when SESSION_SECRET is not set', async () => {
    const store = new session.MemoryStore();
    const settings = settingsWith({}).settings;
    const first = await replica(sessionSecretOf(settings).secret, store);
    const second = await replica(sessionSecretOf(settings).secret, store);

    await expect(stateSeenByTheSecondReplica(first, second)).resolves.toBeNull();
  });

  it('is SESSION_SECRET when it is set, with no warning', () => {
    expect(sessionSecretOf(settingsWith({ SESSION_SECRET: GOOD_SECRET }).settings)).toEqual({ secret: GOOD_SECRET });
  });

  // HMAC-SHA256 signs the cookie: the express-session documentation asks for
  // at least 32 bytes of entropy.
  it.each([
    ['32 ASCII characters', 'a'.repeat(32)],
    ['16 characters of two bytes each', 'é'.repeat(16)],
  ])('accepts a SESSION_SECRET of exactly 32 bytes: %s', (_label, secret) => {
    expect(SESSION_SECRET_MINIMUM_BYTES).toBe(32);
    expect(Buffer.byteLength(secret)).toBe(32);
    expect(sessionSecretOf(settingsWith({ SESSION_SECRET: secret }).settings)).toEqual({ secret });
  });

  it.each([
    ['31 ASCII characters', 'b'.repeat(31)],
    ['16 characters of which 15 are two bytes', `${'é'.repeat(15)}b`],
  ])('refuses a SESSION_SECRET shorter than 32 bytes, with a message that has no part of it: %s', (_label, secret) => {
    expect(Buffer.byteLength(secret)).toBe(31);
    const refusal = (() => {
      try {
        sessionSecretOf(settingsWith({ SESSION_SECRET: secret }).settings);
      } catch (error) {
        return error;
      }
      throw new Error('The secret was not refused.');
    })();

    expect(refusal).toEqual(new Error(TOO_SHORT));
    expect(String(refusal)).not.toContain('bbb');
    expect(String(refusal)).not.toContain('éé');
  });

  // Spaces are not a key. A value of spaces around a short text is a short
  // value.
  it.each([
    ['one character and 31 spaces after it', `c${' '.repeat(31)}`],
    ['31 spaces and one character after them', `${' '.repeat(31)}c`],
    ['31 characters between two spaces', ` ${'c'.repeat(31)} `],
    // A byte order mark is a space at the end of a value (heimdall-ctl counts
    // in the same way).
    ['29 characters and a byte order mark after them', `${'c'.repeat(29)}\u{FEFF}`],
    ['30 characters between two no-break spaces', `\u{A0}${'c'.repeat(30)}\u{A0}`],
  ])('refuses a SESSION_SECRET that is shorter than 32 bytes without the spaces at its ends: %s', (_label, secret) => {
    expect(() => sessionSecretOf(settingsWith({ SESSION_SECRET: secret }).settings)).toThrow(new Error(TOO_SHORT));
  });

  it('gives a SESSION_SECRET of 32 bytes with a space at its end as it is', () => {
    const secret = `${'c'.repeat(32)} `;

    expect(sessionSecretOf(settingsWith({ SESSION_SECRET: secret }).settings)).toEqual({ secret });
  });

  // The next-line character is not a space at the end of a value: it is two
  // bytes of the value.
  it('counts a next-line character at the end of a SESSION_SECRET as a part of it', () => {
    const secret = `${'c'.repeat(31)}\u{85}`;

    expect(Buffer.byteLength(secret)).toBe(33);
    expect(sessionSecretOf(settingsWith({ SESSION_SECRET: secret }).settings)).toEqual({ secret });
  });

  it.each([
    ['not set', {}],
    ['empty', { SESSION_SECRET: '' }],
    ['32 spaces', { SESSION_SECRET: ' '.repeat(32) }],
    ['a tab and a line break', { SESSION_SECRET: '\t\n' }],
  ])('is a random key of 64 bytes for each process, with a warning, when SESSION_SECRET is %s', (_label, values) => {
    const first = sessionSecretOf(settingsWith(values).settings);
    const second = sessionSecretOf(settingsWith(values).settings);

    expect(first.secret).toMatch(RANDOM_KEY);
    expect(second.secret).toMatch(RANDOM_KEY);
    expect(first.secret).not.toBe(second.secret);
    expect(first.warning).toBe(MISSING);
    expect(second.warning).toBe(MISSING);
  });

  // JWT_SECRET signs tokens. A second use of it would give one key two
  // purposes (NIST SP 800-57 Part 1, section 5.2).
  it('reads SESSION_SECRET and nothing else, so JWT_SECRET is never the key of the session', () => {
    const { asked, settings } = settingsWith({ JWT_SECRET: GOOD_SECRET });

    const given = sessionSecretOf(settings);

    expect(asked).toEqual(['SESSION_SECRET']);
    expect(given.secret).toMatch(RANDOM_KEY);
    expect(given.secret).not.toContain(GOOD_SECRET);
    expect(given.warning).toBe(MISSING);
  });
});
