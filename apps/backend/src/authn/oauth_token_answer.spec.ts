import type { ServerResponse } from 'node:http';
import passport from 'passport';
import { Strategy } from 'passport-oauth2';
import type { VerifyCallback } from 'passport-oauth2';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { refuseSecretsIn, startHeimdall, startLoginServer, watchOutput } from '../../test/helpers/login_test_servers';
import { guardTokenRequestsOf } from './oauth_token_answer';

const ACCESS_TOKEN = 'the-access-token-of-this-test';
const CLIENT_SECRET = 'the-client-secret-of-this-test';
const FAILED = 'Failed to obtain access token';
const JSON_HEADERS = { 'content-type': 'application/json' };
const SECRETS = { 'access token': ACCESS_TOKEN, 'client secret': CLIENT_SECRET };
const SERVER_TEXT = 'a text that only the login server knows';
const STRATEGY = 'guard-test';

type Answer = (response: ServerResponse) => void;
type Received = { accessToken: string; profile: unknown; refreshToken: string; results: unknown };

// A login strategy as the login libraries build one on passport-oauth2: the
// token exchange of the base class, and a profile request through the client
// that the base class gives to its subclasses.
class ProfileReadingStrategy extends Strategy {
  constructor(
    private readonly origin: string,
    received: Received[],
  ) {
    super(
      {
        authorizationURL: `${origin}/authorize`,
        clientID: 'the-client-id-of-this-test',
        clientSecret: CLIENT_SECRET,
        tokenURL: `${origin}/token`,
      },
      (accessToken: string, refreshToken: string, results: unknown, profile: unknown, done: VerifyCallback) => {
        received.push({ accessToken, profile, refreshToken, results });
        done(null, { id: 'the-user' });
      },
    );
  }

  override userProfile(accessToken: string, done: (error?: unknown, profile?: unknown) => void) {
    this._oauth2.get(`${this.origin}/profile`, accessToken, (error, body) => {
      done(error, { body });
    });
  }
}

function json(body: unknown, status = 200): Answer {
  return (response) => {
    response.writeHead(status, JSON_HEADERS).end(JSON.stringify(body));
  };
}

function text(body: string, status = 200, type = 'text/plain'): Answer {
  return (response) => {
    response.writeHead(status, { 'content-type': type }).end(body);
  };
}

const TOKEN_AS_JSON = json({
  access_token: ACCESS_TOKEN,
  refresh_token: 'the-refresh-token',
  scope: 'email',
  token_type: 'bearer',
});
const TOKEN_AS_FORM = text(
  `access_token=${ACCESS_TOKEN}&refresh_token=the-refresh-token&scope=email&token_type=bearer`,
  200,
  'application/x-www-form-urlencoded',
);
const PROFILE = json({ login: 'ada' });
const FORM = 'application/x-www-form-urlencoded';

// A client like the one of the oauth library, with the guard on it. Its
// request function ends at once with the given values; request() makes the
// token request and callback is what the login library would get.
function guardedClientThatEndsWith(error: unknown, data?: unknown, response?: unknown, reportFailedAnswer?: (statusCode: number) => void) {
  type Callback = (error?: unknown, data?: unknown, response?: unknown) => void;
  const client = {
    _request: (_method: string, _url: string, _headers: unknown, _body: unknown, _accessToken: unknown, end: Callback) => {
      end(error, data, response);
    },
  };
  guardTokenRequestsOf({ _oauth2: client }, reportFailedAnswer);
  const callback = vi.fn();
  return {
    callback,
    request: () => {
      client._request('POST', 'https://login.example.test/token', {}, '', undefined, callback);
    },
  };
}

// An ID token as a login server gives it: three parts, the middle one is a
// JSON value in base64url.
function idTokenWith(claims: unknown): string {
  return `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
}

describe('The guard of the token request', () => {
  let heimdall: Awaited<ReturnType<typeof startHeimdall>>;
  let loginServer: Awaited<ReturnType<typeof startLoginServer>>;
  let profileAnswer: Answer = PROFILE;
  let tokenAnswer: Answer = TOKEN_AS_JSON;
  let written: string[] = [];

  // One login with a code, through passport, with a strategy that has the
  // guard or has none.
  async function loginWith(guard: 'no guard' | 'the guard' | 'the guard that removes the body') {
    const received: Received[] = [];
    const reported: number[] = [];
    const strategy = new ProfileReadingStrategy(loginServer.origin, received);
    if (guard === 'the guard') {
      guardTokenRequestsOf(strategy);
    } else if (guard === 'the guard that removes the body') {
      guardTokenRequestsOf(strategy, (statusCode) => {
        reported.push(statusCode);
      });
    }
    passport.use(STRATEGY, strategy);
    const errorsBefore = heimdall.errors.length;
    const answer = await heimdall.visit({ code: 'the-code' });
    return { errors: heimdall.errors.slice(errorsBefore), received, reported, status: answer.status };
  }

  beforeEach(async () => {
    profileAnswer = PROFILE;
    tokenAnswer = TOKEN_AS_JSON;
    loginServer = await startLoginServer(({ method }, response) => {
      (method === 'POST' ? tokenAnswer : profileAnswer)(response);
    });
    heimdall = await startHeimdall(STRATEGY);
    written = watchOutput();
  });

  afterEach(async () => {
    passport.unuse(STRATEGY);
    await heimdall.stop();
    await loginServer.stop();
    vi.restoreAllMocks();
    refuseSecretsIn(written, SECRETS);
  });

  // RFC 6749, section 5.1: a token answer is a JSON object. With no guard,
  // the JSON value null ends the process: the oauth library reads a field of
  // it inside a network callback.
  it.each<[string, Answer]>([
    ['the JSON value null', json(null)],
    ['a JSON string', json(SERVER_TEXT)],
    ['a JSON number', json(42)],
    ['a JSON list', json([{ access_token: ACCESS_TOKEN }])],
    ['the JSON value true', json(true)],
    ['the JSON value false', json(false)],
  ])('gives the library a failed request, not a token, when the token address answers %s', async (_label, answer) => {
    tokenAnswer = answer;

    const { errors, received, status } = await loginWith('the guard');

    expect(status).toBe(500);
    expect(errors).toHaveLength(1);
    expect(errors.at(0)).toMatchObject({
      message: FAILED,
      name: 'InternalOAuthError',
      oauthError: new Error('The token answer of the login server is not a JSON object.'),
    });
    expect(received).toEqual([]);
  });

  // A JSON object, or a form-encoded body, with a value of the wrong kind in
  // it. With no guard, an access token with a line break ends the process in
  // a strategy that puts the token into a header, and an ID token of the
  // wrong kind ends it in the library of the Okta and OIDC strategies.
  it.each<[string, Answer]>([
    ['an access token that is a list', json({ access_token: [ACCESS_TOKEN], token_type: 'bearer' })],
    ['an access token that is a number', json({ access_token: 42, token_type: 'bearer' })],
    ['an access token that is the JSON value null', json({ access_token: null, token_type: 'bearer' })],
    ['an access token that is empty', json({ access_token: '', token_type: 'bearer' })],
    ['an access token with a line break', json({ access_token: 'a-token\r\nx-injected: yes', token_type: 'bearer' })],
    ['an access token with a character that is not ASCII', json({ access_token: 'a-tök€n', token_type: 'bearer' })],
    ['a form-encoded access token with a line break', text('access_token=a-token%0D%0Ax-injected%3A+yes&token_type=bearer', 200, FORM)],
    ['an access token given two times in a form-encoded body', text('access_token=one&access_token=two&token_type=bearer', 200, FORM)],
    ['an ID token that is a number', json({ access_token: ACCESS_TOKEN, id_token: 42 })],
    ['an ID token with no second part', json({ access_token: ACCESS_TOKEN, id_token: 'one-part-only' })],
    ['an ID token whose middle part is the JSON value null', json({ access_token: ACCESS_TOKEN, id_token: idTokenWith(null) })],
    ['an ID token whose middle part is a JSON list', json({ access_token: ACCESS_TOKEN, id_token: idTokenWith([]) })],
    ['an ID token whose middle part is a JSON number', json({ access_token: ACCESS_TOKEN, id_token: idTokenWith(42) })],
    ['an ID token whose middle part is a JSON string', json({ access_token: ACCESS_TOKEN, id_token: idTokenWith('text') })],
    ['an ID token whose middle part is not JSON', json({ access_token: ACCESS_TOKEN, id_token: 'header.bm90IGpzb24.signature' })],
    ['an ID token given two times in a form-encoded body', text(`access_token=${ACCESS_TOKEN}&id_token=a.b.c&id_token=d.e.f`, 200, FORM)],
  ])('gives the library a failed request, not a token, when the token answer has %s', async (_label, answer) => {
    tokenAnswer = answer;

    const { errors, received, status } = await loginWith('the guard');

    expect(status).toBe(500);
    expect(errors).toHaveLength(1);
    expect(errors.at(0)).toMatchObject({
      message: FAILED,
      name: 'InternalOAuthError',
      oauthError: new Error('The token answer of the login server has a value of the wrong kind in it.'),
    });
    expect(received).toEqual([]);
  });

  it('changes nothing of a login whose token answer has an ID token with a JSON object in it', async () => {
    const idToken = idTokenWith({ iss: 'https://login.example.test', sub: 'ada' });
    tokenAnswer = json({ access_token: ACCESS_TOKEN, id_token: idToken, token_type: 'bearer' });

    const { errors, received } = await loginWith('the guard');

    expect(errors).toEqual([]);
    expect(received.map(login => login.results)).toEqual([
      { access_token: ACCESS_TOKEN, id_token: idToken, token_type: 'bearer' },
    ]);
  });

  // RFC 6749, appendix A.12: the characters from the space to the tilde.
  it('changes nothing of a login whose access token has the first and the last visible ASCII character', async () => {
    tokenAnswer = json({ access_token: 'a token~', token_type: 'bearer' });

    const { errors, received } = await loginWith('the guard');

    expect(errors).toEqual([]);
    expect(received.map(login => login.accessToken)).toEqual(['a token~']);
  });

  it.each<[string, Answer]>([
    ['a JSON object', TOKEN_AS_JSON],
    ['a form-encoded body', TOKEN_AS_FORM],
  ])('changes nothing of a login whose token answer is %s', async (_label, answer) => {
    tokenAnswer = answer;

    const withGuard = await loginWith('the guard');
    const withNoGuard = await loginWith('no guard');

    expect(withGuard.errors).toEqual([]);
    expect(withGuard.received).toEqual([
      {
        accessToken: ACCESS_TOKEN,
        profile: { body: '{"login":"ada"}' },
        refreshToken: 'the-refresh-token',
        results: { access_token: ACCESS_TOKEN, scope: 'email', token_type: 'bearer' },
      },
    ]);
    expect(withGuard.received).toEqual(withNoGuard.received);
  });

  it.each<[string, Answer, string]>([
    ['a JSON list', json([1, 2]), '[1,2]'],
    ['the JSON value null', json(null), 'null'],
  ])('does not change a profile answer that is %s: only the token request is guarded', async (_label, answer, body) => {
    profileAnswer = answer;

    const { errors, received } = await loginWith('the guard');

    expect(errors).toEqual([]);
    expect(received.map(login => login.profile)).toEqual([{ body }]);
  });

  it('passes a failed token answer on with its status and its body', async () => {
    tokenAnswer = json({ error: 'invalid_grant', error_description: SERVER_TEXT }, 400);
    const refused = await loginWith('the guard');
    tokenAnswer = text(SERVER_TEXT, 500);
    const failed = await loginWith('the guard');

    expect(refused.errors).toHaveLength(1);
    expect(refused.errors.at(0)).toMatchObject({ code: 'invalid_grant', message: SERVER_TEXT, name: 'TokenError' });
    expect(failed.errors).toHaveLength(1);
    expect(failed.errors.at(0)).toMatchObject({
      message: FAILED,
      name: 'InternalOAuthError',
      oauthError: { data: SERVER_TEXT, statusCode: 500 },
    });
  });

  // For a library that writes the body of a failed token answer to the
  // console.
  it.each<[string, Answer, number]>([
    ['status 400 and a JSON error', json({ error: 'invalid_grant', error_description: SERVER_TEXT }, 400), 400],
    ['status 500 and text', text(SERVER_TEXT, 500), 500],
  ])('passes a failed token answer with %s on with no body, and reports its status, when asked to', async (_label, answer, statusCode) => {
    tokenAnswer = answer;

    const { errors, received, reported } = await loginWith('the guard that removes the body');

    expect(errors).toHaveLength(1);
    expect(errors.at(0)).toMatchObject({ message: FAILED, name: 'InternalOAuthError' });
    expect(errors.at(0)).toHaveProperty('oauthError', { statusCode });
    expect(reported).toEqual([statusCode]);
    expect(received).toEqual([]);
  });

  it('changes nothing of a good login, and reports nothing, when it removes the body of a failed answer', async () => {
    const withGuard = await loginWith('the guard that removes the body');
    const withNoGuard = await loginWith('no guard');

    expect(withGuard.errors).toEqual([]);
    expect(withGuard.reported).toEqual([]);
    expect(withGuard.received).toHaveLength(1);
    expect(withGuard.received).toEqual(withNoGuard.received);
  });

  it('leaves a failed profile request as it is when it removes the body of a failed token answer', async () => {
    profileAnswer = text(SERVER_TEXT, 500);

    const { errors, received, reported } = await loginWith('the guard that removes the body');

    expect(errors).toEqual([{ data: SERVER_TEXT, statusCode: 500 }]);
    expect(reported).toEqual([]);
    expect(received).toEqual([]);
  });

  it('reports no status when the token address gives no answer', async () => {
    tokenAnswer = (response) => {
      response.socket?.destroy();
    };

    const { errors, reported } = await loginWith('the guard that removes the body');

    expect(errors).toHaveLength(1);
    expect(errors.at(0)).toMatchObject({ message: FAILED, name: 'InternalOAuthError', oauthError: expect.any(Error) });
    expect(reported).toEqual([]);
  });

  it('still reports a token answer that is not a JSON object as a failed request when it removes the body', async () => {
    tokenAnswer = json(null);

    const { errors, reported } = await loginWith('the guard that removes the body');

    expect(errors).toHaveLength(1);
    expect(errors.at(0)).toMatchObject({ message: FAILED, name: 'InternalOAuthError' });
    expect(reported).toEqual([]);
  });

  // The oauth library gives null for no error. A client that gives nothing
  // in its place has no error either: its answer is checked in the same way.
  it('checks the answer of a token request that the client ends with no error value', () => {
    const { callback, request } = guardedClientThatEndsWith(undefined, 'null');

    request();

    expect(callback.mock.calls).toEqual([[new Error('The token answer of the login server is not a JSON object.')]]);
  });

  // The check itself ends with no exception of its own: the oauth library
  // calls it inside a network callback.
  it.each<[string, unknown]>([
    ['a number', 42],
    ['the JSON value null', null],
    ['a JSON list', ['a.b.c']],
    ['a JSON object', { token: 'a.b.c' }],
  ])('gives a failed request, and no exception, for an ID token that is %s', (_label, idToken) => {
    const { callback, request } = guardedClientThatEndsWith(null, JSON.stringify({ access_token: ACCESS_TOKEN, id_token: idToken }));

    request();

    expect(callback.mock.calls).toEqual([[new Error('The token answer of the login server has a value of the wrong kind in it.')]]);
  });

  // The oauth library gives the body of an answer as text. A body that is
  // not text is not read, and is passed on as it is.
  // Without the check of the body, the number, null and true would be read
  // as JSON that is not an object, and refused.
  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['a number', 42],
    ['the value null', null],
    ['the value true', true],
  ])('passes on an answer whose body is %s, not text, with its response', (_label, body) => {
    const { callback, request } = guardedClientThatEndsWith(null, body, 'the response');

    request();

    expect(callback.mock.calls).toEqual([[null, body, 'the response']]);
  });

  // A failure of the oauth library is an object with a status that is a
  // number, or an Error. The guard that removes the body gets every other
  // value too, and passes it on as it is.
  it.each<[string, unknown]>([
    ['text', 'a failure that is text'],
    ['an Error', new Error('socket hang up')],
    ['an object with no status', { data: SERVER_TEXT }],
    ['an object whose status is text', { data: SERVER_TEXT, statusCode: '500' }],
  ])('passes on a failure that is %s as it is, and reports no status, when it removes the body', (_label, failure) => {
    const reported: number[] = [];
    const { callback, request } = guardedClientThatEndsWith(failure, undefined, undefined, (statusCode) => {
      reported.push(statusCode);
    });

    request();

    expect(callback.mock.calls).toEqual([[failure, undefined, undefined]]);
    // The same value, not a copy of it: an Error keeps its stack.
    expect(callback.mock.calls.at(0)?.at(0)).toBe(failure);
    expect(reported).toEqual([]);
  });

  // The guard depends on the request function of the oauth library. A
  // library with no such function must stop the start of the service, not
  // run with no guard.
  const NO_GUARD = 'This login strategy has no OAuth client with a request function, so its token request cannot be guarded.';

  it.each<[string, object]>([
    ['has no OAuth client', {}],
    ['has an OAuth client that is null', { _oauth2: null }],
    ['has an OAuth client with no request function', { _oauth2: {} }],
    ['has an OAuth client whose request function is not a function', { _oauth2: { _request: 'text' } }],
  ])('refuses a strategy that %s', (_label, strategy) => {
    expect(() => {
      guardTokenRequestsOf(strategy);
    }).toThrow(new TypeError(NO_GUARD));
  });

  it('refuses a strategy that has an OAuth client that cannot be changed', () => {
    const strategy = { _oauth2: Object.freeze({ _request: () => 'the request function of the library' }) };

    expect(() => {
      guardTokenRequestsOf(strategy);
    }).toThrow(new Error(NO_GUARD));
  });
});
