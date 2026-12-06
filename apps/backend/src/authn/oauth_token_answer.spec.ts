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

  // The guard depends on the request function of the oauth library. A
  // library with no such function must stop the start of the service, not
  // run with no guard.
  it.each<[string, object]>([
    ['has no OAuth client', {}],
    ['has an OAuth client that is null', { _oauth2: null }],
    ['has an OAuth client with no request function', { _oauth2: {} }],
    ['has an OAuth client whose request function is not a function', { _oauth2: { _request: 'text' } }],
    ['has an OAuth client that cannot be changed', { _oauth2: Object.freeze({ _request: () => 'the request function of the library' }) }],
  ])('refuses a strategy that %s', (_label, strategy) => {
    expect(() => {
      guardTokenRequestsOf(strategy);
    }).toThrow(new Error('This login strategy has no OAuth client with a request function, so its token request cannot be guarded.'));
  });
});
