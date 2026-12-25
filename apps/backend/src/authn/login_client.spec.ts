import type { ServerResponse } from 'node:http';
import { BadGatewayException, InternalServerErrorException } from '@nestjs/common';
import * as client from 'openid-client';
import type { TokenEndpointResponse } from 'openid-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startLoginServer } from '../../test/helpers/login_test_servers';
import type { Asked } from '../../test/helpers/login_test_servers';
import { callbackAddressOf, LOGIN_ANSWER_SIZE_LIMIT, LOGIN_SERVER_TIME_LIMIT, loginClientOf, LoginStrategy } from './login_client';
import type { LoginSettings } from './login_client';

const JSON_HEADERS = { 'content-type': 'application/json' };
const SERVER_TEXT = 'a text that only the login server knows';

const SETTINGS: LoginSettings = {
  authorizationURL: 'https://login.example.test/authorize',
  callbackURL: 'https://heimdall.example.test/authn/example/callback',
  clientID: 'the-client-id',
  clientSecret: 'the-client-secret',
  issuer: 'https://login.example.test',
  name: 'example',
  profileURL: 'https://login.example.test/profile',
  scope: 'read_user',
  tokenURL: 'https://login.example.test/token',
};
const NO_PROFILE = new BadGatewayException('The login server of the example login gave no profile that Heimdall can read.');
const NOT_BEARER = new BadGatewayException('The login server of the example login gave a token that is not a bearer token.');

const servers: { stop: () => Promise<void> }[] = [];

// A token answer of the token address, as openid-client gives it: the type
// in lowercase.
function bearer(accessToken: string): TokenEndpointResponse {
  return { access_token: accessToken, token_type: 'bearer' };
}

// An express request, as far as the library reads it: the app's trust proxy
// function (no proxy is trusted, as by default), the header getter, the
// session.
function expressRequestOf(host: string, url: string) {
  const headers = new Map([['host', host]]);
  return {
    app: { get: () => isAProxyTrusted },
    get: (name: string) => headers.get(name.toLowerCase()),
    headers: Object.fromEntries(headers),
    method: 'GET',
    originalUrl: url,
    protocol: 'http',
    session: {},
    url,
  };
}

// What a promise is rejected with.
async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('The promise was not rejected.');
}

// The trust proxy function of an express app that trusts no proxy.
function isAProxyTrusted() {
  return false;
}

function json(body: unknown, status = 200) {
  return (response: ServerResponse) => {
    response.writeHead(status, JSON_HEADERS).end(JSON.stringify(body));
  };
}

// A login server on this machine that gives one answer to every request, and
// the settings of a client for it.
async function loginServerThatAnswers(answer: (response: ServerResponse) => void) {
  const asked: Asked[] = [];
  const server = await startLoginServer((request, response) => {
    asked.push(request);
    answer(response);
  });
  servers.push(server);
  const settings: LoginSettings = {
    ...SETTINGS,
    authorizationURL: `${server.origin}/authorize`,
    issuer: server.origin,
    profileURL: `${server.origin}/profile`,
    tokenURL: `${server.origin}/token`,
  };
  return { asked, settings };
}

// One request of passport to a strategy: the strategy with the functions that
// passport adds for the request.
function requestAttemptOf(strategy: LoginStrategy) {
  const attempt = Object.create(strategy);
  return Object.assign(attempt, {
    error: vi.fn(),
    fail: vi.fn(),
    redirect: vi.fn(),
    success: vi.fn(),
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => server.stop()));
});

describe('The client of a login server', () => {
  it('is built from the given addresses, the client ID and the client secret, with no request to the login server', async () => {
    const { asked, settings } = await loginServerThatAnswers(json({}));

    const { config } = loginClientOf(settings);

    expect(asked).toEqual([]);
    expect(config.serverMetadata()).toMatchObject({
      authorization_endpoint: settings.authorizationURL,
      issuer: settings.issuer,
      token_endpoint: settings.tokenURL,
    });
    expect(config.clientMetadata()).toMatchObject({ client_id: 'the-client-id', client_secret: 'the-client-secret' });
  });

  it('gives the options of the Passport strategy: the callback address, the name, the scope, and a session key of its own', () => {
    const { config, options } = loginClientOf(SETTINGS);

    expect(options).toEqual({
      callbackURL: 'https://heimdall.example.test/authn/example/callback',
      config,
      name: 'example',
      scope: 'read_user',
      sessionKey: 'the state of the example login',
    });
  });

  // With no callback address (EXTERNAL_URL not set), the strategy refuses
  // both legs of a login: the library would otherwise build the address from
  // the request.
  it('gives no callback address and a refusal that names EXTERNAL_URL when the callback is not set', () => {
    const { config, options, refusal } = loginClientOf({ ...SETTINGS, callbackURL: undefined });

    // Strict: the options have no callbackURL key at all, not a key with the
    // value undefined.
    expect(options).toStrictEqual({ config, name: 'example', scope: 'read_user', sessionKey: 'the state of the example login' });
    expect(refusal).toEqual(new InternalServerErrorException('The example login needs the setting EXTERNAL_URL: the http or https address of Heimdall, with no query and no fragment.'));
    expect(loginClientOf(SETTINGS).refusal).toBeUndefined();
  });

  // The refusal comes first, before the library reads anything of the
  // request: a malformed Host, or a callback with no stored state, would
  // otherwise end the login with another error.
  it.each([
    ['the first leg', 'heimdall.example.test', '/authn/example'],
    ['a callback with no stored state', 'heimdall.example.test', '/authn/example/callback?code=a-code&state=a-state'],
    ['a request with a malformed Host', '[', '/authn/example'],
  ])('ends %s with the refusal, before the library reads the request, when the callback is not set', (_label, host, url) => {
    const login = loginClientOf({ ...SETTINGS, callbackURL: undefined });
    const attempt = requestAttemptOf(new LoginStrategy(login, vi.fn()));

    attempt.authenticate(expressRequestOf(host, url), {});

    expect(attempt.error.mock.calls).toEqual([[login.refusal]]);
    expect(attempt.fail).not.toHaveBeenCalled();
    expect(attempt.redirect).not.toHaveBeenCalled();
  });

  // With no session middleware (no OAuth login and no Tenable configured), the
  // library would end the login with an error about sessions.
  it('ends a request with no session with the refusal when the callback is not set', () => {
    const login = loginClientOf({ ...SETTINGS, callbackURL: undefined });
    const attempt = requestAttemptOf(new LoginStrategy(login, vi.fn()));

    attempt.authenticate({ ...expressRequestOf('heimdall.example.test', '/authn/example'), session: undefined }, {});

    expect(attempt.error.mock.calls).toEqual([[login.refusal]]);
  });

  // passport gives a strategy the options of one request, and the library
  // reads them: a prompt is asked of the login server.
  it('gives the options of a request to the library: the prompt of the request is in the address that the browser is sent to', async () => {
    const attempt = requestAttemptOf(new LoginStrategy(loginClientOf(SETTINGS), vi.fn()));

    attempt.authenticate(expressRequestOf('heimdall.example.test', '/authn/example'), { prompt: 'login' });
    await vi.waitFor(() => {
      expect(attempt.redirect).toHaveBeenCalledTimes(1);
    });

    const address = new URL(String(attempt.redirect.mock.calls.at(0)?.at(0)));
    expect(`${address.origin}${address.pathname}`).toBe(SETTINGS.authorizationURL);
    expect(address.searchParams.get('prompt')).toBe('login');
    expect(attempt.error).not.toHaveBeenCalled();
  });

  // The Host of a request is what the client of the request says it is.
  it('sends the browser to the login server with the callback address of the settings, also for a request with a forged Host', async () => {
    const attempt = requestAttemptOf(new LoginStrategy(loginClientOf(SETTINGS), vi.fn()));

    attempt.authenticate(expressRequestOf('attacker.example', '/authn/example'), {});
    await vi.waitFor(() => {
      expect(attempt.redirect).toHaveBeenCalledTimes(1);
    });

    const address = new URL(String(attempt.redirect.mock.calls.at(0)?.at(0)));
    expect(address.searchParams.get('redirect_uri')).toBe(SETTINGS.callbackURL);
    expect(address.href).not.toContain('attacker.example');
    expect(attempt.error).not.toHaveBeenCalled();
  });

  // The library gives passport the description of a denial, and every other
  // value of the callback, as the reason of the failure. The error filter of
  // the application writes that reason to a cookie and to the log, and the
  // callback is a request that anybody can write.
  it('refuses a login that comes back as denied with a fixed reason, with no value of the callback in it', async () => {
    const fail = vi.fn();
    const strategy = new LoginStrategy(loginClientOf(SETTINGS), vi.fn());
    const attempt = Object.assign(requestAttemptOf(strategy), { fail });
    const query = new URLSearchParams({ error: 'access_denied', error_description: SERVER_TEXT, state: 'the-state' }).toString();
    const session = { 'the state of the example login': { code_verifier: 'v'.repeat(43), state: 'the-state' } };

    attempt.authenticate({ ...expressRequestOf('heimdall.example.test', `/authn/example/callback?${query}`), session }, {});
    await vi.waitFor(() => {
      expect(fail).toHaveBeenCalledTimes(1);
    });

    expect(fail.mock.calls).toEqual([[{ message: 'The login server refused the login.' }]]);
    expect(attempt.error).not.toHaveBeenCalled();
  });

  // The other reason that the library gives is its own fixed text.
  it('gives passport the reason of the library, as it is, for a callback with no stored state', async () => {
    const fail = vi.fn();
    const strategy = new LoginStrategy(loginClientOf(SETTINGS), vi.fn());
    const attempt = Object.assign(requestAttemptOf(strategy), { fail });

    attempt.authenticate(expressRequestOf('heimdall.example.test', '/authn/example/callback?code=a-code&state=a-state'), {});
    await vi.waitFor(() => {
      expect(fail).toHaveBeenCalledTimes(1);
    });

    expect(fail.mock.calls).toEqual([[{ message: 'Unable to verify authorization request state' }]]);
  });

  // The library reads the address of a request from its Host, or from a
  // forwarding header when the application trusts a proxy, before its own
  // error handling. The strategy gives it the callback address of the
  // settings with the query of the request, so no header is read.
  it.each(['[', 'attacker.example#', 'attacker.example/?code=1#'])('sends the browser to the login server, with the callback address of the settings, for a request with the Host "%s"', async (host) => {
    const attempt = requestAttemptOf(new LoginStrategy(loginClientOf(SETTINGS), vi.fn()));

    attempt.authenticate(expressRequestOf(host, '/authn/example'), {});
    await vi.waitFor(() => {
      expect(attempt.redirect).toHaveBeenCalledTimes(1);
    });

    const address = new URL(String(attempt.redirect.mock.calls.at(0)?.at(0)));
    expect(`${address.origin}${address.pathname}`).toBe(SETTINGS.authorizationURL);
    expect(address.searchParams.get('redirect_uri')).toBe(SETTINGS.callbackURL);
    expect(attempt.error).not.toHaveBeenCalled();
  });

  it.each([
    ['/authn/example/callback?code=a-code&state=a-state', 'https://heimdall.example.test/authn/example/callback?code=a-code&state=a-state'],
    ['/authn/example', 'https://heimdall.example.test/authn/example/callback'],
    ['/authn/example/callback?code=a-code#part', 'https://heimdall.example.test/authn/example/callback?code=a-code%23part'],
    ['/authn/example/callback?a=1?b=2', 'https://heimdall.example.test/authn/example/callback?a=1?b=2'],
    // The name of this value starts with a question mark: it is not a code.
    ['/authn/example/callback??code=a-code', 'https://heimdall.example.test/authn/example/callback??code=a-code'],
  ])('gives the library the callback address of the settings with the query of the request "%s", whatever the Host', (url, address) => {
    const attempt = requestAttemptOf(new LoginStrategy(loginClientOf(SETTINGS), vi.fn()));

    expect(attempt.currentUrl(expressRequestOf('attacker.example', url)).href).toBe(address);
  });

  // With no callback address every login is refused before this is asked.
  it('gives the address of the request, as the library does, when the settings have no callback address', () => {
    const login = loginClientOf({ ...SETTINGS, callbackURL: undefined });
    const attempt = requestAttemptOf(new LoginStrategy(login, vi.fn()));

    expect(attempt.currentUrl(expressRequestOf('heimdall.example.test', '/authn/example?a=b')).href).toBe('http://heimdall.example.test/authn/example?a=b');
  });

  // The same check as for EXTERNAL_URL: a callback with a query, a fragment, a
  // user name or a password is not the address of Heimdall.
  it.each([
    'authn/example/callback',
    '/authn/example/callback',
    '//other.example/callback',
    'ftp://heimdall.example.test/authn/example/callback',
    '',
    'https://',
    'https://heimdall.example.test/authn/example/callback?a=b',
    'https://heimdall.example.test/authn/example/callback#x',
    'https://heimdall.example.test/authn/example/callback?',
    'https://heimdall.example.test/authn/example/callback#',
    'https://heimdall.example.test/authn/example/callback?#',
    'https://user@heimdall.example.test/authn/example/callback',
    'https://:pass@heimdall.example.test/authn/example/callback',
  ])('refuses the callback "%s", which is not a plain http or https address', (callbackURL) => {
    expect(() => loginClientOf({ ...SETTINGS, callbackURL })).toThrow(
      new Error('The callbackURL of the example login is not a plain http or https address: no query, no fragment, no user name and no password.'),
    );
  });

  it('gives each request to the login server a time limit of 10 seconds, or the limit that is given', () => {
    expect(LOGIN_SERVER_TIME_LIMIT).toBe(10);
    expect(loginClientOf(SETTINGS).config.timeout).toBe(10);
    expect(loginClientOf({ ...SETTINGS, timeLimit: 3 }).config.timeout).toBe(3);
  });

  it('reads at most 1 MiB of an answer of the login server, or the limit that is given', async () => {
    expect(LOGIN_ANSWER_SIZE_LIMIT).toBe(1_048_576);
    const exactly = JSON.stringify({ pad: 'a'.repeat(LOGIN_ANSWER_SIZE_LIMIT - 10) });
    const { settings } = await loginServerThatAnswers((response) => {
      response.writeHead(200, JSON_HEADERS).end(exactly);
    });

    await expect(loginClientOf(settings).readProfile(bearer('an-access-token'))).resolves.toEqual({ pad: 'a'.repeat(LOGIN_ANSWER_SIZE_LIMIT - 10) });
    expect(Buffer.byteLength(exactly)).toBe(LOGIN_ANSWER_SIZE_LIMIT);
  });

  it.each([0, -1, 1.5, NaN, Infinity])('refuses the size limit %s', (sizeLimit) => {
    expect(() => loginClientOf({ ...SETTINGS, sizeLimit })).toThrow(
      new Error('The size limit of the example login is not a whole number of bytes above 0.'),
    );
  });

  // The library reads a limit of 0 as no limit.
  it.each([0, -1, NaN, Infinity])('refuses the time limit %s', (timeLimit) => {
    expect(() => loginClientOf({ ...SETTINGS, timeLimit })).toThrow(
      new Error('The time limit of the example login is not a number of seconds above 0.'),
    );
  });

  it.each(['authorizationURL', 'issuer', 'profileURL', 'tokenURL'] as const)('refuses settings whose %s is not an http or https address, and names the setting', (setting) => {
    for (const address of ['not an address', 'ftp://login.example.test/', 'file:///etc/hosts']) {
      expect(() => loginClientOf({ ...SETTINGS, [setting]: address })).toThrow(
        new Error(`The ${setting} of the example login is not an http or https address.`),
      );
    }
  });

  // The library refuses a request to an address that is not https. A login
  // server with an http address worked with the libraries before, so the
  // client permits http when an address that it sends a request or the
  // browser to is an http address, and only then. The issuer is a name: no
  // request goes to it.
  it('refuses a request to an http address when every address of the settings is https', async () => {
    const { asked, settings } = await loginServerThatAnswers(json({ email: 'ada@example.com' }));
    const { config } = loginClientOf(SETTINGS);

    const request = client.fetchProtectedResource(config, 'an-access-token', new URL(settings.profileURL), 'GET');

    await expect(request).rejects.toMatchObject({ code: 'OAUTH_HTTP_REQUEST_FORBIDDEN', name: 'ClientError' });
    expect(asked).toEqual([]);
  });

  it('refuses a request to an http address when only the issuer of the settings is an http address', async () => {
    const { asked, settings } = await loginServerThatAnswers(json({ email: 'ada@example.com' }));
    const { config } = loginClientOf({ ...SETTINGS, issuer: 'http://login.example.test' });

    const request = client.fetchProtectedResource(config, 'an-access-token', new URL(settings.profileURL), 'GET');

    await expect(request).rejects.toMatchObject({ code: 'OAUTH_HTTP_REQUEST_FORBIDDEN', name: 'ClientError' });
    expect(asked).toEqual([]);
  });

  it.each([
    ['authorizationURL', 'http://login.example.test/authorize'],
    ['profileURL', 'http://login.example.test/profile'],
    ['tokenURL', 'http://login.example.test/token'],
  ])('permits requests to http addresses when %s of the settings is an http address', async (setting, address) => {
    const { asked, settings } = await loginServerThatAnswers(json({ email: 'ada@example.com' }));
    const { config } = loginClientOf({ ...SETTINGS, [setting]: address });

    const answer = await client.fetchProtectedResource(config, 'an-access-token', new URL(settings.profileURL), 'GET');

    expect(answer.status).toBe(200);
    expect(asked).toHaveLength(1);
  });
});

describe('The callback address of a login', () => {
  it.each([
    ['https://heimdall.example.test', 'https://heimdall.example.test/authn/example/callback'],
    ['https://heimdall.example.test/', 'https://heimdall.example.test/authn/example/callback'],
    ['http://heimdall.example.test:8080//', 'http://heimdall.example.test:8080/authn/example/callback'],
    ['https://example.test/heimdall/', 'https://example.test/heimdall/authn/example/callback'],
  ])('is built from EXTERNAL_URL "%s"', (externalUrl, callback) => {
    expect(callbackAddressOf(externalUrl, '/authn/example/callback')).toBe(callback);
  });

  it.each([
    '',
    'heimdall.example.test',
    'ftp://heimdall.example.test',
    'https://',
    'http://',
    'https:///',
    'https:',
    'http:',
    'https://heimdall.example.test/?a=b',
    'https://heimdall.example.test/#x',
    'https://heimdall.example.test?',
    'https://heimdall.example.test/#',
    'https://heimdall.example.test/?#',
    'https://user:pass@heimdall.example.test',
    'https://user@heimdall.example.test',
    'https://:pass@heimdall.example.test',
  ])('is nothing for EXTERNAL_URL "%s"', (externalUrl) => {
    expect(callbackAddressOf(externalUrl, '/authn/example/callback')).toBeUndefined();
  });
});

describe('The profile request of a login', () => {
  it('asks the profile address with the access token, and gives the JSON object of the answer', async () => {
    const { asked, settings } = await loginServerThatAnswers(json({ email: 'ada@example.com', name: 'Ada Lovelace' }));

    const profile = await loginClientOf(settings).readProfile(bearer('an-access-token'));

    expect(profile).toEqual({ email: 'ada@example.com', name: 'Ada Lovelace' });
    expect(asked).toEqual([{ authorization: 'Bearer an-access-token', body: '', method: 'GET', path: '/profile' }]);
  });

  it.each<[string, (response: ServerResponse) => void]>([
    ['the JSON value null', json(null)],
    ['a JSON list', json([{ email: 'ada@example.com' }])],
    ['a JSON string', json(SERVER_TEXT)],
    ['a JSON number', json(42)],
    ['text that is not JSON', (response) => {
      response.writeHead(200, JSON_HEADERS).end(SERVER_TEXT);
    }],
    ['an empty body', (response) => {
      response.writeHead(200, JSON_HEADERS).end('');
    }],
    ['status 204 with no body', (response) => {
      response.writeHead(204).end();
    }],
    ['status 300', json({ email: 'ada@example.com' }, 300)],
    ['status 401', json({ message: SERVER_TEXT }, 401)],
    ['status 500', json({ email: 'ada@example.com' }, 500)],
    ['status 401 and a challenge with text of the login server', (response) => {
      response
        .writeHead(401, { ...JSON_HEADERS, 'www-authenticate': `Bearer error="invalid_token", error_description="${SERVER_TEXT}"` })
        .end(JSON.stringify({ message: SERVER_TEXT }));
    }],
    ['a connection that closes with no answer', (response) => {
      response.socket?.destroy();
    }],
  ])('refuses an answer of %s with an error that has no text of the login server', async (_label, answer) => {
    const { settings } = await loginServerThatAnswers(answer);

    const profile = loginClientOf(settings).readProfile(bearer('an-access-token'));

    await expect(profile).rejects.toEqual(NO_PROFILE);
  });

  // A line break in a header is refused with an exception whose message has
  // the token in it.
  it('refuses an access token with a line break with an error that has no token text, and asks the login server nothing', async () => {
    const { asked, settings } = await loginServerThatAnswers(json({ email: 'ada@example.com' }));

    const failure = await failureOf(loginClientOf(settings).readProfile(bearer('a-token\r\nx-injected: yes')));

    expect(failure).toEqual(NO_PROFILE);
    expect(failure instanceof Error ? `${failure.message}\n${failure.stack ?? ''}` : '').not.toContain('a-token');
    expect(asked).toEqual([]);
  });

  it.each<[string, (body: string) => (response: ServerResponse) => void]>([
    ['with its length in a header', body => (response) => {
      response.writeHead(200, JSON_HEADERS).end(body);
    }],
    ['in parts with no length', body => (response) => {
      response.writeHead(200, JSON_HEADERS);
      const parts = body.match(/.{1,100}/gv) ?? [];
      for (const part of parts) {
        response.write(part);
      }
      response.end();
    }],
  ])('refuses an answer one byte larger than the size limit, sent %s', async (_label, answerWith) => {
    const body = JSON.stringify({ pad: 'a'.repeat(1000 - 10 + 1) });
    const { settings } = await loginServerThatAnswers(answerWith(body));

    const profile = loginClientOf({ ...settings, sizeLimit: 1000 }).readProfile(bearer('an-access-token'));

    expect(Buffer.byteLength(body)).toBe(1001);
    await expect(profile).rejects.toEqual(NO_PROFILE);
  });

  // The profile request replaces this error with a fixed one. The token
  // request of the library does not, so its text is what an operator reads.
  it('says the size limit in the error of an answer that is larger than the limit', async () => {
    const { settings } = await loginServerThatAnswers((response) => {
      response.writeHead(200, JSON_HEADERS).end('a'.repeat(1001));
    });
    const fetchOfTheClient = loginClientOf({ ...settings, sizeLimit: 1000 }).config[client.customFetch];
    if (fetchOfTheClient === undefined) {
      throw new Error('The client has no fetch of its own.');
    }

    const answer = fetchOfTheClient(settings.profileURL, { body: undefined, headers: {}, method: 'GET', redirect: 'manual' });

    // An error of the library's own class: the library passes it on as it
    // is, and gives every other error a text of its own.
    await expect(answer).rejects.toEqual(new client.ClientError('The answer of the login server is larger than 1000 bytes.'));
    await expect(answer).rejects.toBeInstanceOf(client.ClientError);
  });

  it('accepts an answer of exactly the size limit', async () => {
    const body = JSON.stringify({ pad: 'a'.repeat(1000 - 10) });
    const { settings } = await loginServerThatAnswers((response) => {
      response.writeHead(200, JSON_HEADERS).end(body);
    });

    await expect(loginClientOf({ ...settings, sizeLimit: 1000 }).readProfile(bearer('an-access-token'))).resolves.toEqual({ pad: 'a'.repeat(990) });
  });

  // The library accepts a DPoP token. Heimdall sends a token as a bearer
  // token, so a token of another type is refused before any request.
  it.each(['dpop', 'mac', ''] as const)('refuses a token of the type "%s" with no request to the login server', async (type) => {
    const { asked, settings } = await loginServerThatAnswers(json({ email: 'ada@example.com' }));

    const profile = loginClientOf(settings).readProfile({ access_token: 'an-access-token', token_type: type });

    await expect(profile).rejects.toEqual(NOT_BEARER);
    expect(asked).toEqual([]);
  });

  it('accepts an answer of status 299', async () => {
    const { settings } = await loginServerThatAnswers(json({ email: 'ada@example.com' }, 299));

    await expect(loginClientOf(settings).readProfile(bearer('an-access-token'))).resolves.toEqual({ email: 'ada@example.com' });
  });

  it('ends with an error within the time limit when the login server starts an answer and never ends it', async () => {
    const { settings } = await loginServerThatAnswers((response) => {
      response.writeHead(200, { ...JSON_HEADERS, 'content-length': '100' });
      response.write('{"email":');
    });
    const started = Date.now();

    const profile = loginClientOf({ ...settings, timeLimit: 1 }).readProfile(bearer('an-access-token'));

    await expect(profile).rejects.toEqual(NO_PROFILE);
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(Date.now() - started).toBeLessThan(4000);
  });
});
