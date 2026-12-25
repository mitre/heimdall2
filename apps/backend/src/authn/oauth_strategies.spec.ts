import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { BadGatewayException, InternalServerErrorException, UnauthorizedException } from '@nestjs/common';
import * as client from 'openid-client';
import passport from 'passport';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { refuseSecretsIn, startHeimdall, startLoginServer, watchOutput } from '../../test/helpers/login_test_servers';
import type { Asked } from '../../test/helpers/login_test_servers';
import { ConfigService } from '../config/config.service';
import { GroupsService } from '../groups/groups.service';
import { AuthnService } from './authn.service';
import { GithubStrategy } from './github.strategy';
import { GitlabStrategy } from './gitlab.strategy';
import { GoogleStrategy } from './google.strategy';
import { OidcStrategy } from './oidc.strategy';
import { OktaStrategy } from './okta.strategy';

// The login strategies that exchange a code for a token. Each one is built as
// the application builds it, and one login with a code is driven through
// passport against a login server on this machine. The first block is for the
// strategies on the oauth library, whose token request has a guard of
// Heimdall. The second block is for the strategies on openid-client, which
// checks every answer of the login server itself.

const ACCESS_TOKEN = 'an-access-token';
const CLIENT_ID = 'the-client-id-of-this-test';
const CLIENT_SECRET = 'the-client-secret-of-this-test';
const CODE = 'the-code-of-this-test';
const FAILED = 'Failed to obtain access token';
const JSON_HEADERS = { 'content-type': 'application/json' };
// What no login may write: also the access token of the token answer.
const SECRETS = { 'access token': ACCESS_TOKEN, 'client secret': CLIENT_SECRET, code: CODE };
const SERVER_TEXT = 'a text that only the login server knows';

type Answer = (response: ServerResponse) => void;
type Login = {
  // Build the strategy for a login server at this address. passport gets it
  // under its name when it is built.
  build: (origin: string, services: { authnService: AuthnService; groupsService: GroupsService }) => object;
  name: string;
  // The login library reads an ID token and the profile of the account
  // (Okta, OIDC). The library of the others only exchanges the code.
  readsIdToken: boolean;
};

const USER_STORE_FAULT = new Error('The user store of this spec has a fault.');

// The settings that a strategy reads. A setting that is not given is not
// configured.
function configWith(values: Record<string, string>, externalUrl = 'http://heimdall.test'): ConfigService {
  const config: ConfigService = Object.create(ConfigService.prototype);
  config.defaultGithubBaseURL = 'https://github.com/';
  config.defaultGithubAPIURL = 'https://api.github.com/';
  vi.spyOn(config, 'get').mockImplementation(key => new Map(Object.entries(values)).get(key));
  vi.spyOn(config, 'getExternalUrl').mockReturnValue(externalUrl);
  return config;
}

// A token answer that the Okta and OIDC library accepts for the login server
// at this address: an access token and an ID token with the claims that the
// library asks for. The library does not check the signature.
function goodToken(origin: string): Answer {
  const now = Math.floor(Date.now() / 1000);
  const claims = { aud: CLIENT_ID, exp: now + 600, iat: now, iss: origin, sub: 'the-subject' };
  return json({
    access_token: 'an-access-token',
    id_token: `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`,
    token_type: 'bearer',
  });
}

function json(body: unknown, status = 200): Answer {
  return (response) => {
    response.writeHead(status, JSON_HEADERS).end(JSON.stringify(body));
  };
}

// A fault of the login server, as text.
function serverFault(response: ServerResponse) {
  response.writeHead(500, { 'content-type': 'text/plain' }).end(SERVER_TEXT);
}

// A user store that has a fault for every login.
function userStoreWithAFault() {
  const authnService: AuthnService = Object.create(AuthnService.prototype);
  const validateOrCreateUser = vi.spyOn(authnService, 'validateOrCreateUser').mockRejectedValue(USER_STORE_FAULT);
  return { authnService, validateOrCreateUser };
}

// The time at which a GitLab account confirmed its email address, as GitLab
// gives it in the profile.
const CONFIRMED_AT = '2026-01-05T08:00:58.000Z';

// The state of these four logins is 24 characters: letters and digits from
// passport-oauth2, and base64 text, which has "+" and "/" too, from
// passport-openidconnect.
const PASSPORT_STATE = /^[+\/0-9A-Za-z]{24}$/v;

const LOGINS: Login[] = [
  {
    build: (origin, { authnService }) => new GithubStrategy(authnService, configWith({
      GITHUB_CLIENTID: CLIENT_ID,
      GITHUB_CLIENTSECRET: CLIENT_SECRET,
      GITHUB_ENTERPRISE_INSTANCE_API_URL: origin,
      GITHUB_ENTERPRISE_INSTANCE_BASE_URL: origin,
    })),
    name: 'github',
    readsIdToken: false,
  },
  {
    // The Google strategy has no setting for the token address: the library
    // fixes it to Google's. The spec points the library's OAuth client at the
    // login server on this machine. This is the one place where the spec
    // reaches into a library.
    build: (origin, { authnService }) => {
      const strategy = new GoogleStrategy(authnService, configWith({
        GOOGLE_CLIENTID: CLIENT_ID,
        GOOGLE_CLIENTSECRET: CLIENT_SECRET,
      }));
      const client: unknown = Reflect.get(strategy, '_oauth2');
      if (typeof client !== 'object' || client === null) {
        throw new Error('The Google strategy has no OAuth client.');
      }
      Reflect.set(client, '_accessTokenUrl', `${origin}/token`);
      return strategy;
    },
    name: 'google',
    readsIdToken: false,
  },
  {
    build: (origin, { authnService }) => new OktaStrategy(authnService, configWith({
      OKTA_AUTHORIZATION_URL: `${origin}/authorize`,
      OKTA_CLIENTID: CLIENT_ID,
      OKTA_CLIENTSECRET: CLIENT_SECRET,
      OKTA_ISSUER_URL: origin,
      OKTA_TOKEN_URL: `${origin}/token`,
      OKTA_USER_INFO_URL: `${origin}/userinfo`,
    })),
    name: 'okta',
    readsIdToken: true,
  },
  {
    build: (origin, { authnService, groupsService }) => new OidcStrategy(authnService, configWith({
      OIDC_AUTHORIZATION_URL: `${origin}/authorize`,
      OIDC_CLIENT_SECRET: CLIENT_SECRET,
      OIDC_CLIENTID: CLIENT_ID,
      OIDC_ISSUER: origin,
      OIDC_TOKEN_URL: `${origin}/token`,
      OIDC_USER_INFO_URL: `${origin}/userinfo`,
    }), groupsService),
    name: 'oidc',
    readsIdToken: true,
  },
];

describe.each(LOGINS)('The token request of the $name login', (login) => {
  let heimdall: Awaited<ReturnType<typeof startHeimdall>>;
  let loginServer: Awaited<ReturnType<typeof startLoginServer>>;
  let userStore = userStoreWithAFault();
  let profileAnswer: Answer | undefined;
  let tokenAnswer: Answer = json(null);
  let tokenRequests = 0;
  let written: string[] = [];

  // One login with a code. Each of these strategies keeps a state in the
  // session, and gets it from a first request, as a browser does.
  async function loginWithACode() {
    const groupsService: GroupsService = Object.create(GroupsService.prototype);
    login.build(loginServer.origin, { authnService: userStore.authnService, groupsService });
    return heimdall.comeBackWith(CODE);
  }

  beforeEach(async () => {
    userStore = userStoreWithAFault();
    profileAnswer = undefined;
    tokenRequests = 0;
    loginServer = await startLoginServer(({ method }, response) => {
      if (method === 'POST') {
        tokenRequests += 1;
        tokenAnswer(response);
        return;
      }
      if (profileAnswer !== undefined) {
        profileAnswer(response);
        return;
      }
      response.writeHead(404, JSON_HEADERS).end(JSON.stringify({ message: 'Not Found' }));
    });
    heimdall = await startHeimdall(login.name, { withSession: true });
    written = watchOutput();
  });

  afterEach(async () => {
    passport.unuse(login.name);
    await heimdall.stop();
    await loginServer.stop();
    vi.restoreAllMocks();
    refuseSecretsIn(written, SECRETS);
  });

  // With no guard, this answer ends the process: the oauth library reads a
  // field of null inside a network callback.
  it('ends as a login error, not as the end of the process, when the token address answers the JSON value null', async () => {
    tokenAnswer = json(null);

    const answer = await loginWithACode();

    expect(tokenRequests).toBe(1);
    expect(answer.status).toBe(500);
    expect(heimdall.errors).toHaveLength(1);
    expect(heimdall.errors.at(0)).toMatchObject({ message: FAILED, name: 'InternalOAuthError' });
    expect(heimdall.users).toEqual([]);
  });

  // The login library of Okta and OIDC writes the body of a failed token
  // answer to the console. The strategies of that library pass the failure
  // on with no body, and write one line of their own.
  it.runIf(login.readsIdToken).each<[string, Answer, number]>([
    ['status 400 and a JSON error', json({ error: 'invalid_grant', error_description: SERVER_TEXT }, 400), 400],
    ['status 500 and text', serverFault, 500],
  ])('writes nothing that the login server sent when the token address answers with %s', async (_label, answer, statusCode) => {
    tokenAnswer = answer;

    await loginWithACode();

    expect(tokenRequests).toBe(1);
    expect(heimdall.errors).toHaveLength(1);
    expect(heimdall.errors.at(0)).toMatchObject({ message: FAILED, name: 'InternalOAuthError' });
    expect(heimdall.errors.at(0)).toHaveProperty('oauthError', { statusCode });
    // The logger of the strategy writes a moment after it is called.
    await vi.waitFor(() => {
      expect(written.join('\n')).toContain(
        `The token request of the ${login.name} login failed with HTTP ${statusCode}. The answer of the login server is not written.`,
      );
    });
    expect(written.join('\n')).not.toContain(SERVER_TEXT);
  });

  // These two strategies give the login library an async function. Its
  // failure must reach passport as a login error. With no catch, the failure
  // is a rejected promise that nothing handles, and Node ends the process.
  it.runIf(login.readsIdToken)('ends as a login error, not as the end of the process, when the user store has a fault', async () => {
    tokenAnswer = goodToken(loginServer.origin);
    profileAnswer = json({
      email: 'ada@example.com',
      email_verified: true,
      family_name: 'Lovelace',
      given_name: 'Ada',
      name: 'Ada Lovelace',
      sub: 'the-subject',
    });

    const answer = await loginWithACode();

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([USER_STORE_FAULT]);
    expect(heimdall.users).toEqual([]);
  });

  // An account of the login server can have no email and no name.
  it.runIf(login.readsIdToken)('refuses a login whose profile has no email and no name, and does not ask the user store', async () => {
    tokenAnswer = goodToken(loginServer.origin);
    profileAnswer = json({ sub: 'the-subject' });

    const answer = await loginWithACode();

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([
      new UnauthorizedException(login.name === 'okta'
        ? 'Incorrect Username or Password'
        : 'Please verify your name and email with your identity provider before logging into Heimdall.'),
    ]);
    expect(userStore.validateOrCreateUser).not.toHaveBeenCalled();
    expect(heimdall.users).toEqual([]);
  });

  // The Okta strategy reads the name of the profile. The login library gives
  // no name when the account has no name claim.
  it.runIf(login.name === 'okta')('refuses a login whose profile has an email and no name, and does not ask the user store', async () => {
    tokenAnswer = goodToken(loginServer.origin);
    profileAnswer = json({ email: 'ada@example.com', sub: 'the-subject' });

    const answer = await loginWithACode();

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([new UnauthorizedException('Incorrect Username or Password')]);
    expect(userStore.validateOrCreateUser).not.toHaveBeenCalled();
  });

  // The library of these two reads the ID token of the answer with no check
  // of what it is, inside a network callback.
  it.runIf(login.readsIdToken).each<[string, unknown]>([
    ['a number', 42],
    ['a token whose middle part is the JSON value null', `header.${Buffer.from('null').toString('base64url')}.signature`],
  ])('ends as a login error, not as the end of the process, when the ID token is %s', async (_label, idToken) => {
    tokenAnswer = json({ access_token: 'an-access-token', id_token: idToken, token_type: 'bearer' });

    const answer = await loginWithACode();

    expect(tokenRequests).toBe(1);
    expect(answer.status).toBe(500);
    expect(heimdall.errors).toHaveLength(1);
    expect(heimdall.errors.at(0)).toMatchObject({ message: FAILED, name: 'InternalOAuthError' });
    expect(heimdall.users).toEqual([]);
  });

  // The login libraries of the others write nothing, and read the
  // error description of the answer.
  it.skipIf(login.readsIdToken)('keeps the error description of a refused code', async () => {
    tokenAnswer = json({ error: 'invalid_grant', error_description: SERVER_TEXT }, 400);

    await loginWithACode();

    expect(tokenRequests).toBe(1);
    expect(heimdall.errors).toHaveLength(1);
    expect(heimdall.errors.at(0)).toMatchObject({ code: 'invalid_grant', message: SERVER_TEXT, name: 'TokenError' });
  });

  it.skipIf(login.readsIdToken)('keeps the status and the body of a failed token answer that is text', async () => {
    tokenAnswer = serverFault;

    await loginWithACode();

    expect(tokenRequests).toBe(1);
    expect(heimdall.errors).toHaveLength(1);
    expect(heimdall.errors.at(0)).toMatchObject({
      message: FAILED,
      name: 'InternalOAuthError',
      oauthError: { data: SERVER_TEXT, statusCode: 500 },
    });
  });

  // The state of a login. The strategy gives the login server a value that
  // it keeps in the session of the browser, and takes a code only together
  // with that value. A callback that another site makes the browser send
  // has no such value, so its code is not used.
  it('sends the browser to the login server with a state', async () => {
    const groupsService: GroupsService = Object.create(GroupsService.prototype);
    login.build(loginServer.origin, { authnService: userStore.authnService, groupsService });

    const sentToLoginServer = await heimdall.visit({});

    expect(sentToLoginServer.status).toBe(302);
    expect(new URL(sentToLoginServer.headers.get('location') ?? '').searchParams.get('state')).toMatch(PASSPORT_STATE);
  });

  it.each<[string, boolean, Record<string, string>]>([
    ['no state, after the login was started', true, { code: CODE }],
    ['a state that the strategy did not give, after the login was started', true, { code: CODE, state: 'the-state-of-another-login' }],
    ['a state, in a browser that started no login', false, { code: CODE, state: 'the-state-of-another-login' }],
  ])('refuses a code that comes with %s, and makes no token request', async (_label, started, query) => {
    const groupsService: GroupsService = Object.create(GroupsService.prototype);
    login.build(loginServer.origin, { authnService: userStore.authnService, groupsService });
    if (started) {
      // The first request gives the browser its session and the state.
      await heimdall.visit({});
    }

    const answer = await heimdall.visit(query);

    expect(tokenRequests).toBe(0);
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(heimdall.users).toEqual([]);
    expect(userStore.validateOrCreateUser).not.toHaveBeenCalled();
  });
});

// The logins on openid-client.

// A token answer that is bad, and the error that the login ends with. The
// rows are those of the probe of 2026-12-06
// (rpm-rework-2026-12-02/npm59/openid-client-probe.mjs).
type BadToken = [label: string, answer: (origin: string) => Answer, error: Record<string, unknown>];

type ClientLogin = {
  // The path of the login server that the browser is sent to.
  authorizePath: string;
  build: (settings: Record<string, string>, services: { authnService: AuthnService }) => object;
  // The address of Heimdall that the login server sends the browser back to.
  callbackURL: string;
  // A profile answer of a correct account, and the user that it gives.
  goodProfile: Record<string, unknown>;
  name: string;
  // The refusal of an account whose email address the login server did not confirm.
  notConfirmed: string;
  profilePath: string;
  scope: string;
  // The settings of a login server at this address.
  settings: (origin: string) => Record<string, string>;
  tokenPath: string;
  user: { email: string; firstName: string; lastName: string };
};

const CLIENT_LOGINS: ClientLogin[] = [
  {
    authorizePath: '/oauth/authorize',
    build: (settings, { authnService }) => new GitlabStrategy(authnService, configWith(settings)),
    callbackURL: 'http://heimdall.test/authn/gitlab/callback',
    goodProfile: { confirmed_at: CONFIRMED_AT, email: 'ada@example.com', id: 7, name: 'Ada King Lovelace', username: 'ada' },
    name: 'gitlab',
    notConfirmed: 'GitLab has not confirmed the email address of this account. Confirm the address in GitLab, then log in to Heimdall again.',
    profilePath: '/api/v4/user',
    scope: 'read_user',
    settings: origin => ({ GITLAB_BASEURL: `${origin}/`, GITLAB_CLIENTID: CLIENT_ID, GITLAB_CLIENTSECRET: CLIENT_SECRET }),
    tokenPath: '/oauth/token',
    user: { email: 'ada@example.com', firstName: 'Ada', lastName: 'King Lovelace' },
  },
];

// A state and a PKCE challenge are text of the base64url letters.
const LOGIN_STATE = /^[\w\-]{20,}$/v;
const PKCE_CHALLENGE = /^[\w\-]{43}$/v;

const GOOD_PLAIN_TOKEN = { access_token: 'an-access-token', token_type: 'bearer' };

function closed(response: ServerResponse) {
  response.socket?.destroy();
}

function cutOff(response: ServerResponse) {
  response.writeHead(200, { ...JSON_HEADERS, 'content-length': '100' });
  response.write('{"access_to');
  response.socket?.destroy();
}

function emptyBody(response: ServerResponse) {
  response.writeHead(200, JSON_HEADERS).end('');
}

function htmlPage(response: ServerResponse) {
  response.writeHead(200, { 'content-type': 'text/html' }).end(`<html>${SERVER_TEXT}</html>`);
}

// An ID token with every claim that a client asks for, and the given claims
// over them. No client of this spec checks the signature.
function idTokenOf(origin: string, claims: Record<string, unknown>): string {
  const now = Math.floor(Date.now() / 1000);
  const all = { aud: CLIENT_ID, exp: now + 600, iat: now, iss: origin, sub: 'the-subject', ...claims };
  return `${jwtPart({ alg: 'RS256', typ: 'JWT' })}.${jwtPart(all)}.${Buffer.from('signature').toString('base64url')}`;
}

function jwtPart(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

// An answer of status 204, which has no body.
function noContent(response: ServerResponse) {
  response.writeHead(204).end();
}

const INVALID = { code: 'OAUTH_INVALID_RESPONSE', name: 'ClientError' };
const FETCH_FAILED = { message: 'fetch failed', name: 'TypeError' };

const BAD_TOKENS: BadToken[] = [
  ['the JSON value null', () => json(null), INVALID],
  ['an empty body', () => emptyBody, { code: 'OAUTH_PARSE_ERROR', name: 'ClientError' }],
  ['a JSON string', () => json(SERVER_TEXT), INVALID],
  ['a JSON number', () => json(42), INVALID],
  ['a JSON list', () => json([]), INVALID],
  ['an HTML page', () => htmlPage, { code: 'OAUTH_RESPONSE_IS_NOT_JSON', name: 'ClientError' }],
  ['status 204 with no body', () => noContent, { code: 'OAUTH_RESPONSE_IS_NOT_CONFORM', name: 'ClientError' }],
  ['a body that is cut off in the middle', () => cutOff, FETCH_FAILED],
  ['a connection that closes with no answer', () => closed, FETCH_FAILED],
  ['status 400 and a JSON error', () => json({ error: 'invalid_grant', error_description: SERVER_TEXT }, 400), { code: 'OAUTH_RESPONSE_BODY_ERROR', name: 'ResponseBodyError' }],
  ['status 500 and text', () => serverFault, { code: 'OAUTH_RESPONSE_IS_NOT_CONFORM', name: 'ClientError' }],
  ['a token object with no access token', () => json({ token_type: 'bearer' }), INVALID],
  ['a token object whose access token is a list', () => json({ ...GOOD_PLAIN_TOKEN, access_token: ['an-access-token'] }), INVALID],
  ['a token object whose ID token is a number', () => json({ ...GOOD_PLAIN_TOKEN, id_token: 42 }), INVALID],
  ['a token object whose ID token is not three parts', () => json({ ...GOOD_PLAIN_TOKEN, id_token: 'one-part' }), INVALID],
  ['an ID token whose middle part is the JSON value null', () => json({ ...GOOD_PLAIN_TOKEN, id_token: `${jwtPart({ alg: 'RS256' })}.${jwtPart(null)}.c2ln` }), INVALID],
  ['an ID token whose middle part is a JSON string', () => json({ ...GOOD_PLAIN_TOKEN, id_token: `${jwtPart({ alg: 'RS256' })}.${jwtPart('text')}.c2ln` }), INVALID],
  ['an ID token whose exp claim is an object', origin => json({ ...GOOD_PLAIN_TOKEN, id_token: idTokenOf(origin, { exp: { toString: null, valueOf: null } }) }), INVALID],
  ['an ID token whose exp claim is text', origin => json({ ...GOOD_PLAIN_TOKEN, id_token: idTokenOf(origin, { exp: 'soon' }) }), INVALID],
  ['an ID token of another issuer', origin => json({ ...GOOD_PLAIN_TOKEN, id_token: idTokenOf(origin, { iss: 'https://other.example' }) }), { code: 'OAUTH_JWT_CLAIM_COMPARISON_FAILED', name: 'ClientError' }],
];

// The error filter of the application writes the message of an error to a
// cookie and to the log, and its stack to the log.
function textOf(error: unknown): string {
  return error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
}

describe.each(CLIENT_LOGINS)('The $name login on openid-client', (login) => {
  const NO_PROFILE = new BadGatewayException(`The login server of the ${login.name} login gave no profile that Heimdall can read.`);
  let asked: Asked[] = [];
  let heimdall: Awaited<ReturnType<typeof startHeimdall>>;
  let loginServer: Awaited<ReturnType<typeof startLoginServer>>;
  let profileAnswer: Answer = json(login.goodProfile);
  let tokenAnswer: Answer = json(GOOD_PLAIN_TOKEN);
  let validateOrCreateUser = vi.spyOn(AuthnService.prototype, 'validateOrCreateUser');
  let written: string[] = [];
  const theUser = { id: 'the-user-of-this-spec' };

  function build() {
    const authnService: AuthnService = Object.create(AuthnService.prototype);
    login.build(login.settings(loginServer.origin), { authnService });
  }

  // The first request of a browser: Heimdall sends it to the login server.
  async function sentToTheLoginServer(): Promise<URL> {
    const answer = await heimdall.visit({});
    expect(answer.status).toBe(302);
    return new URL(answer.headers.get('location') ?? '');
  }

  // One login with a code: the browser comes back from the login server with
  // the code and the state of the first request.
  async function loginWithACode() {
    build();
    const address = await sentToTheLoginServer();
    const state = address.searchParams.get('state') ?? '';
    return heimdall.visit({ code: CODE, state });
  }

  const requestsTo = (path: string) => asked.filter(request => request.path === path);

  beforeEach(async () => {
    asked = [];
    profileAnswer = json(login.goodProfile);
    tokenAnswer = json(GOOD_PLAIN_TOKEN);
    validateOrCreateUser = vi.spyOn(AuthnService.prototype, 'validateOrCreateUser').mockResolvedValue(Object.assign(Object.create(null), theUser));
    loginServer = await startLoginServer((request, response) => {
      asked.push(request);
      if (request.method === 'POST' && request.path === login.tokenPath) {
        tokenAnswer(response);
        return;
      }
      if (request.method === 'GET' && request.path === login.profilePath) {
        profileAnswer(response);
        return;
      }
      response.writeHead(404, JSON_HEADERS).end(JSON.stringify({ message: 'Not Found' }));
    });
    heimdall = await startHeimdall(login.name, { withSession: true });
    written = watchOutput();
  });

  afterEach(async () => {
    passport.unuse(login.name);
    await heimdall.stop();
    await loginServer.stop();
    vi.restoreAllMocks();
    // Also the account of the profile: this login writes nothing of it.
    refuseSecretsIn(written, { ...SECRETS, 'email of the profile': String(login.goodProfile.email), 'name of the profile': String(login.goodProfile.name) });
  });

  it('sends the browser to the login server with the client, the scope, the callback address, a state and a PKCE S256 challenge', async () => {
    build();

    const address = await sentToTheLoginServer();

    expect(`${address.origin}${address.pathname}`).toBe(`${loginServer.origin}${login.authorizePath}`);
    expect(Object.fromEntries(address.searchParams)).toEqual({
      client_id: CLIENT_ID,
      code_challenge: expect.stringMatching(PKCE_CHALLENGE),
      code_challenge_method: 'S256',
      redirect_uri: login.callbackURL,
      response_type: 'code',
      scope: login.scope,
      state: expect.stringMatching(LOGIN_STATE),
    });
    expect(asked).toEqual([]);
  });

  it('accepts a correct login: it sends the code with the PKCE verifier, reads the profile with the access token, and gives the user of the account', async () => {
    build();
    const address = await sentToTheLoginServer();

    const answer = await heimdall.visit({ code: CODE, state: address.searchParams.get('state') ?? '' });

    expect(heimdall.errors).toEqual([]);
    expect(answer.status).toBe(200);
    expect(heimdall.users).toEqual([theUser]);
    expect(validateOrCreateUser.mock.calls).toEqual([[login.user.email, login.user.firstName, login.user.lastName, login.name]]);
    expect(asked.map(request => `${request.method} ${request.path}`)).toEqual([`POST ${login.tokenPath}`, `GET ${login.profilePath}`]);
    const sent = Object.fromEntries(new URLSearchParams(requestsTo(login.tokenPath).at(0)?.body));
    expect(sent).toEqual({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      code: CODE,
      code_verifier: expect.any(String),
      grant_type: 'authorization_code',
      redirect_uri: login.callbackURL,
    });
    expect(createHash('sha256').update(sent.code_verifier ?? '').digest('base64url')).toBe(address.searchParams.get('code_challenge'));
    expect(requestsTo(login.profilePath).at(0)?.authorization).toBe('Bearer an-access-token');
  });

  it('refuses a callback with a code when the session has no login state, and asks the login server nothing', async () => {
    build();

    const answer = await heimdall.visit({ code: CODE, state: 'a-state-that-nobody-gave' });

    expect(answer.status).toBe(401);
    expect(asked).toEqual([]);
    expect(heimdall.users).toEqual([]);
  });

  it('ends as a login error when the callback has another state than the first request, and asks the login server nothing', async () => {
    build();
    await sentToTheLoginServer();

    const answer = await heimdall.visit({ code: CODE, state: 'another-state' });

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toHaveLength(1);
    expect(heimdall.errors.at(0)).toMatchObject({ code: 'OAUTH_INVALID_RESPONSE', name: 'ClientError' });
    expect(asked).toEqual([]);
    expect(heimdall.users).toEqual([]);
  });

  it('uses a login state one time: a second callback with the same code and state is refused', async () => {
    build();
    const address = await sentToTheLoginServer();
    const state = address.searchParams.get('state') ?? '';
    await heimdall.visit({ code: CODE, state });

    const second = await heimdall.visit({ code: CODE, state });

    expect(second.status).toBe(401);
    expect(requestsTo(login.tokenPath)).toHaveLength(1);
    expect(heimdall.users).toHaveLength(1);
  });

  // A login server can name itself in the callback (RFC 9207). The client
  // compares that name with the issuer of its settings.
  it('accepts a callback that names the login server of the settings as its issuer', async () => {
    build();
    const address = await sentToTheLoginServer();

    const answer = await heimdall.visit({ code: CODE, iss: loginServer.origin, state: address.searchParams.get('state') ?? '' });

    expect(heimdall.errors).toEqual([]);
    expect(answer.status).toBe(200);
    expect(heimdall.users).toEqual([theUser]);
  });

  it('ends as a login error when the callback names another login server as its issuer, and asks the login server nothing', async () => {
    build();
    const address = await sentToTheLoginServer();

    const answer = await heimdall.visit({ code: CODE, iss: 'https://other.example.test', state: address.searchParams.get('state') ?? '' });

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toHaveLength(1);
    expect(heimdall.errors.at(0)).toMatchObject({ code: 'OAUTH_INVALID_RESPONSE', name: 'ClientError' });
    expect(asked).toEqual([]);
    expect(heimdall.users).toEqual([]);
  });

  it.each(BAD_TOKENS)('ends as a login error, and the backend stays up, when the token address answers with %s', async (_label, answerFor, error) => {
    tokenAnswer = answerFor(loginServer.origin);

    const answer = await loginWithACode();

    expect(requestsTo(login.tokenPath)).toHaveLength(1);
    expect(requestsTo(login.profilePath)).toEqual([]);
    expect(answer.status).toBe(500);
    expect(heimdall.errors).toHaveLength(1);
    expect(heimdall.errors.at(0)).toMatchObject(error);
    expect(textOf(heimdall.errors.at(0))).not.toContain(SERVER_TEXT);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
    expect(heimdall.users).toEqual([]);
    expect(written.join('\n')).not.toContain(SERVER_TEXT);
  });

  it('ends as a login error, and asks for no profile, when the token answer is larger than 1 MiB', async () => {
    tokenAnswer = json({ ...GOOD_PLAIN_TOKEN, pad: 'a'.repeat(1_048_576) });

    const answer = await loginWithACode();

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([new client.ClientError('The answer of the login server is larger than 1048576 bytes.')]);
    expect(requestsTo(login.profilePath)).toEqual([]);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
    expect(heimdall.users).toEqual([]);
  });

  it.each(['DPoP', 'dpop'])('ends as a login error, and asks for no profile, when the token is of the type "%s"', async (type) => {
    tokenAnswer = json({ ...GOOD_PLAIN_TOKEN, token_type: type });

    const answer = await loginWithACode();

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([new BadGatewayException(`The login server of the ${login.name} login gave a token that is not a bearer token.`)]);
    expect(requestsTo(login.profilePath)).toEqual([]);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });

  it('accepts a token of the type "Bearer", as the library makes it lowercase', async () => {
    tokenAnswer = json({ ...GOOD_PLAIN_TOKEN, token_type: 'Bearer' });

    const answer = await loginWithACode();

    expect(heimdall.errors).toEqual([]);
    expect(answer.status).toBe(200);
  });

  // The library refuses some answers by their status and does not read their
  // body. Heimdall reads every answer to its end, or to the size limit, so the
  // connection of a refused answer is let go at once and not kept until the
  // time limit.
  it('lets the connection of a refused token answer go at once, also when its body is large', async () => {
    // The answer is larger than the size limit and never ends, so only a
    // client that reads it and lets it go closes the connection.
    let isReleased = false;
    tokenAnswer = (response) => {
      response.on('close', () => {
        isReleased = !response.writableFinished;
      });
      response.writeHead(503, { 'content-type': 'text/plain' });
      response.write('x'.repeat(2 * 1_048_576));
    };
    const started = Date.now();

    const answer = await loginWithACode();

    // Well inside the time limit of 10 seconds: the connection is not let go
    // by the time limit.
    expect(Date.now() - started).toBeLessThan(2000);
    expect(answer.status).toBe(500);
    await vi.waitFor(() => {
      expect(isReleased).toBe(true);
    }, { timeout: 2000 });
  });

  it('ends as a login error within the time limit when the token address starts an answer and never ends it', { timeout: 20_000 }, async () => {
    tokenAnswer = (response) => {
      response.writeHead(200, { ...JSON_HEADERS, 'content-length': '100' });
      response.write('{"access_to');
    };
    const started = Date.now();

    const answer = await loginWithACode();

    // The time limit of a request to the login server is 10 seconds. The
    // login ends at that limit, not before it and not at a later limit of
    // the test or of the server, with the library's error for a time limit.
    expect(Date.now() - started).toBeGreaterThanOrEqual(9000);
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([expect.objectContaining({ code: 'OAUTH_TIMEOUT', name: 'ClientError' })]);
    expect(heimdall.users).toEqual([]);
  });

  it('ends as a login error when the callback has a code and no state, and asks the login server nothing', async () => {
    build();
    await sentToTheLoginServer();

    const answer = await heimdall.visit({ code: CODE });

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toHaveLength(1);
    expect(heimdall.errors.at(0)).toMatchObject({ code: 'OAUTH_INVALID_RESPONSE', name: 'ClientError' });
    expect(asked).toEqual([]);
    expect(heimdall.users).toEqual([]);
  });

  it('refuses the login when the login server sends the browser back with access_denied, and asks the login server nothing', async () => {
    build();
    const address = await sentToTheLoginServer();

    const answer = await heimdall.visit({ error: 'access_denied', state: address.searchParams.get('state') ?? '' });

    expect(answer.status).toBe(401);
    expect(heimdall.errors).toEqual([]);
    expect(asked).toEqual([]);
    expect(heimdall.users).toEqual([]);
  });

  // The access token goes into a header of the profile request. A line break
  // in a header is refused with an exception whose message has the token in
  // it. The login ends with an error that has no token text.
  it('ends as a login error with no token text in it, and the backend stays up, when the access token has a line break', async () => {
    tokenAnswer = json({ ...GOOD_PLAIN_TOKEN, access_token: 'a-token\r\nx-injected: yes' });

    const answer = await loginWithACode();

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([NO_PROFILE]);
    expect(textOf(heimdall.errors.at(0))).not.toContain('a-token');
    expect(requestsTo(login.profilePath)).toEqual([]);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
    expect(heimdall.users).toEqual([]);
  });

  it.each<[string, Answer]>([
    ['the JSON value null', json(null)],
    ['a JSON list', json([login.goodProfile])],
    ['a JSON string', json(SERVER_TEXT)],
    ['an HTML page', htmlPage],
    ['an empty body', emptyBody],
    ['status 401 and a JSON message', json({ message: SERVER_TEXT }, 401)],
    ['status 500 and text', serverFault],
    ['status 401 and a challenge with text of the login server', (response) => {
      response
        .writeHead(401, { ...JSON_HEADERS, 'www-authenticate': `Bearer error="invalid_token", error_description="${SERVER_TEXT}"` })
        .end(JSON.stringify({ message: SERVER_TEXT }));
    }],
    ['a body that is cut off in the middle', cutOff],
    ['a connection that closes with no answer', closed],
  ])('ends as a login error, and the backend stays up, when the profile address answers with %s', async (_label, answer) => {
    profileAnswer = answer;

    const browserAnswer = await loginWithACode();

    expect(requestsTo(login.profilePath)).toHaveLength(1);
    expect(browserAnswer.status).toBe(500);
    expect(heimdall.errors).toEqual([NO_PROFILE]);
    expect(textOf(heimdall.errors.at(0))).not.toContain(SERVER_TEXT);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
    expect(heimdall.users).toEqual([]);
    expect(written.join('\n')).not.toContain(SERVER_TEXT);
  });

  it.each<[string, Record<string, unknown>]>([
    ['no email', { ...login.goodProfile, email: undefined }],
    ['an email that is empty', { ...login.goodProfile, email: '' }],
    ['an email that is not text', { ...login.goodProfile, email: { value: 'ada@example.com' } }],
  ])('refuses a login whose profile has %s, and does not ask the user store', async (_label, profile) => {
    profileAnswer = json(profile);

    const answer = await loginWithACode();

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([new UnauthorizedException(`The account of the ${login.name} login has no email address that Heimdall can read.`)]);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
    expect(heimdall.users).toEqual([]);
  });

  // The login server gives the time at which the account confirmed its
  // email address, and nothing for an account that did not. An installation
  // can let such an account sign in, so the address in its profile can be
  // one that the person does not own.
  it.each<[string, Record<string, unknown>]>([
    ['no confirmation time', { ...login.goodProfile, confirmed_at: undefined }],
    ['a confirmation time of null', { ...login.goodProfile, confirmed_at: null }],
    ['a confirmation time that is empty', { ...login.goodProfile, confirmed_at: '' }],
    ['a confirmation time of spaces', { ...login.goodProfile, confirmed_at: ' '.repeat(3) }],
    ['a confirmation time that is not text', { ...login.goodProfile, confirmed_at: true }],
  ])('refuses a login whose profile has %s, and does not ask the user store', async (_label, profile) => {
    profileAnswer = json(profile);

    const answer = await loginWithACode();

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([new UnauthorizedException(login.notConfirmed)]);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
    expect(heimdall.users).toEqual([]);
  });

  it('ends as a login error, and the backend stays up, when the user store has a fault', async () => {
    validateOrCreateUser.mockRejectedValue(USER_STORE_FAULT);

    const answer = await loginWithACode();

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([USER_STORE_FAULT]);
    expect(heimdall.users).toEqual([]);
  });
});

describe('The callback address of the gitlab login', () => {
  let heimdall: Awaited<ReturnType<typeof startHeimdall>>;
  let written: string[] = [];

  beforeEach(async () => {
    heimdall = await startHeimdall('gitlab', { trustProxy: true, withSession: true });
    written = watchOutput();
  });

  afterEach(async () => {
    passport.unuse('gitlab');
    await heimdall.stop();
    vi.restoreAllMocks();
    refuseSecretsIn(written, SECRETS);
  });

  // The application trusts forwarding headers in production. A forged one
  // must not change the address that the login server sends the browser to.
  it.each([
    ['no slash at its end', 'https://heimdall.example.test'],
    ['a slash at its end', 'https://heimdall.example.test/'],
    ['two slashes at its end', 'https://heimdall.example.test//'],
  ])('is EXTERNAL_URL with the callback path, for an EXTERNAL_URL with %s', async (_label, externalUrl) => {
    const authnService: AuthnService = Object.create(AuthnService.prototype);
    new GitlabStrategy(authnService, configWith({ GITLAB_CLIENTID: CLIENT_ID }, externalUrl));

    const answer = await heimdall.visit({}, { path: '/authn/gitlab' });
    const address = new URL(answer.headers.get('location') ?? '');

    expect(address.searchParams.get('redirect_uri')).toBe('https://heimdall.example.test/authn/gitlab/callback');
  });

  it.each([
    ['a query', 'https://heimdall.example.test/base?tenant=one'],
    ['a fragment', 'https://heimdall.example.test/#part'],
    ['a user name', 'https://someone@heimdall.example.test'],
    ['no scheme', 'heimdall.example.test'],
    ['the ftp scheme', 'ftp://heimdall.example.test'],
  ])('refuses the login, as with no EXTERNAL_URL, when EXTERNAL_URL has %s', async (_label, externalUrl) => {
    const authnService: AuthnService = Object.create(AuthnService.prototype);
    new GitlabStrategy(authnService, configWith({ GITLAB_CLIENTID: CLIENT_ID }, externalUrl));

    const answer = await heimdall.visit({}, { path: '/authn/gitlab' });

    expect(answer.status).toBe(500);
    expect(answer.headers.get('location')).toBeNull();
    expect(heimdall.errors).toEqual([new InternalServerErrorException('The gitlab login needs the setting EXTERNAL_URL: the http or https address of Heimdall, with no query and no fragment.')]);
  });

  it('keeps the path of an EXTERNAL_URL, and builds with 50000 slashes at its end', async () => {
    const authnService: AuthnService = Object.create(AuthnService.prototype);
    new GitlabStrategy(authnService, configWith({ GITLAB_CLIENTID: CLIENT_ID }, `https://example.test/heimdall${'/'.repeat(50_000)}`));

    const answer = await heimdall.visit({}, { path: '/authn/gitlab' });
    const address = new URL(answer.headers.get('location') ?? '');

    expect(address.searchParams.get('redirect_uri')).toBe('https://example.test/heimdall/authn/gitlab/callback');
  });

  it('is EXTERNAL_URL, also when the request has a forged X-Forwarded-Host', async () => {
    const authnService: AuthnService = Object.create(AuthnService.prototype);
    new GitlabStrategy(authnService, configWith({ GITLAB_CLIENTID: CLIENT_ID }, 'https://heimdall.example.test'));

    const answer = await heimdall.visit({}, { headers: { 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'https' }, path: '/authn/gitlab' });
    const address = new URL(answer.headers.get('location') ?? '');

    expect(address.searchParams.get('redirect_uri')).toBe('https://heimdall.example.test/authn/gitlab/callback');
  });

  // The second leg: the token request names the callback address again, and
  // the login server compares it with the one of the first leg.
  it.each(['attacker.example', 'attacker.example#', 'attacker.example/?x=1#', '['])('is EXTERNAL_URL in the token request, also when the callback has the forged X-Forwarded-Host "%s"', async (forgedHost) => {
    vi.spyOn(AuthnService.prototype, 'validateOrCreateUser').mockResolvedValue(Object.create(null));
    const tokenRequests: string[] = [];
    const loginServer = await startLoginServer((request, response) => {
      if (request.method === 'POST') {
        tokenRequests.push(request.body);
      }
      const body = request.method === 'POST' ? GOOD_PLAIN_TOKEN : { confirmed_at: CONFIRMED_AT, email: 'ada@example.com', name: 'Ada Lovelace' };
      response.writeHead(200, JSON_HEADERS).end(JSON.stringify(body));
    });
    const authnService: AuthnService = Object.create(AuthnService.prototype);
    new GitlabStrategy(authnService, configWith({ GITLAB_BASEURL: loginServer.origin, GITLAB_CLIENTID: CLIENT_ID }, 'https://heimdall.example.test'));
    const forged = { 'x-forwarded-host': forgedHost, 'x-forwarded-proto': 'https' };
    const first = await heimdall.visit({}, { headers: forged, path: '/authn/gitlab' });
    const state = new URL(first.headers.get('location') ?? '').searchParams.get('state') ?? '';

    const answer = await heimdall.visit({ code: CODE, state }, { headers: forged, path: '/authn/gitlab/callback' });
    await loginServer.stop();

    expect(heimdall.errors).toEqual([]);
    expect(answer.status).toBe(200);
    expect(tokenRequests.map(body => new URLSearchParams(body).get('redirect_uri'))).toEqual(['https://heimdall.example.test/authn/gitlab/callback']);
  });
});

describe('The settings of the gitlab login', () => {
  let heimdall: Awaited<ReturnType<typeof startHeimdall>>;
  let written: string[] = [];

  async function sentTo(settings: Record<string, string>): Promise<URL> {
    const authnService: AuthnService = Object.create(AuthnService.prototype);
    new GitlabStrategy(authnService, configWith(settings));
    const answer = await heimdall.visit({});
    return new URL(answer.headers.get('location') ?? '');
  }

  beforeEach(async () => {
    heimdall = await startHeimdall('gitlab', { withSession: true });
    written = watchOutput();
  });

  afterEach(async () => {
    passport.unuse('gitlab');
    await heimdall.stop();
    vi.restoreAllMocks();
    refuseSecretsIn(written, SECRETS);
  });

  it.each<[string, Record<string, string>, string]>([
    ['GITLAB_CLIENTSECRET before GITLAB_SECRET', { GITLAB_CLIENTSECRET: 'the-newer-setting', GITLAB_SECRET: 'the-older-setting' }, 'the-newer-setting'],
    ['GITLAB_SECRET when GITLAB_CLIENTSECRET is not set', { GITLAB_SECRET: 'the-older-setting' }, 'the-older-setting'],
    ['the word disabled when neither is set', {}, 'disabled'],
  ])('takes the client secret from %s', async (_label, secretSettings, sent) => {
    const bodies: string[] = [];
    const loginServer = await startLoginServer((request, response) => {
      bodies.push(request.body);
      response.writeHead(500, JSON_HEADERS).end('{}');
    });
    const address = await sentTo({ GITLAB_BASEURL: loginServer.origin, GITLAB_CLIENTID: CLIENT_ID, ...secretSettings });

    await heimdall.visit({ code: CODE, state: address.searchParams.get('state') ?? '' });
    await loginServer.stop();

    expect(bodies.map(body => new URLSearchParams(body).get('client_secret'))).toEqual([sent]);
  });

  // GitLab gives every account a name. An answer with no name that is text
  // gives a user with empty names, and not the word undefined.
  it.each<[string, unknown]>([
    ['no name', undefined],
    ['a name that is not text', 42],
  ])('gives a user with empty names when the profile has %s', async (_label, name) => {
    const validateOrCreateUser = vi.spyOn(AuthnService.prototype, 'validateOrCreateUser').mockResolvedValue(Object.create(null));
    const loginServer = await startLoginServer((request, response) => {
      const body = request.method === 'POST' ? GOOD_PLAIN_TOKEN : { confirmed_at: CONFIRMED_AT, email: 'ada@example.com', name };
      response.writeHead(200, JSON_HEADERS).end(JSON.stringify(body));
    });
    const address = await sentTo({ GITLAB_BASEURL: loginServer.origin, GITLAB_CLIENTID: CLIENT_ID });

    await heimdall.visit({ code: CODE, state: address.searchParams.get('state') ?? '' });
    await loginServer.stop();

    expect(heimdall.errors).toEqual([]);
    expect(validateOrCreateUser.mock.calls).toEqual([['ada@example.com', '', '', 'gitlab']]);
  });

  // A GitLab installation under a path (a relative URL root of GitLab). The
  // path is kept for every address of the login, and GitLab names itself by
  // the address with its path.
  it.each(['/gitlab', '/gitlab/'])('logs in against a GitLab installation under a path, for GITLAB_BASEURL ending in "%s"', async (ending) => {
    const validateOrCreateUser = vi.spyOn(AuthnService.prototype, 'validateOrCreateUser').mockResolvedValue(Object.create(null));
    const paths: string[] = [];
    const loginServer = await startLoginServer((request, response) => {
      paths.push(`${request.method} ${request.path}`);
      const body = request.method === 'POST' ? GOOD_PLAIN_TOKEN : { confirmed_at: CONFIRMED_AT, email: 'ada@example.com', name: 'Ada Lovelace' };
      response.writeHead(200, JSON_HEADERS).end(JSON.stringify(body));
    });
    const address = await sentTo({ GITLAB_BASEURL: `${loginServer.origin}${ending}`, GITLAB_CLIENTID: CLIENT_ID });

    const answer = await heimdall.visit({ code: CODE, iss: `${loginServer.origin}/gitlab`, state: address.searchParams.get('state') ?? '' });
    await loginServer.stop();

    expect(address.pathname).toBe('/gitlab/oauth/authorize');
    expect(heimdall.errors).toEqual([]);
    expect(answer.status).toBe(200);
    expect(paths).toEqual(['POST /gitlab/oauth/token', 'GET /gitlab/api/v4/user']);
    expect(validateOrCreateUser).toHaveBeenCalledTimes(1);
  });

  // The callback address never comes from a request (Aaron, 2026-12-07):
  // with EXTERNAL_URL not set, a GitLab login is refused with a message that
  // names the setting, and the login server gets no request.
  it('refuses a GitLab login, with a message that names EXTERNAL_URL and no request to GitLab, when EXTERNAL_URL is not set', async () => {
    const asked: string[] = [];
    const loginServer = await startLoginServer((request, response) => {
      asked.push(request.path);
      response.writeHead(500, JSON_HEADERS).end('{}');
    });
    const authnService: AuthnService = Object.create(AuthnService.prototype);
    new GitlabStrategy(authnService, configWith({ GITLAB_BASEURL: loginServer.origin, GITLAB_CLIENTID: CLIENT_ID }, ''));

    const answer = await heimdall.visit({}, { path: '/authn/gitlab' });
    await loginServer.stop();

    expect(answer.status).toBe(500);
    expect(answer.headers.get('location')).toBeNull();
    expect(heimdall.errors).toEqual([new InternalServerErrorException('The gitlab login needs the setting EXTERNAL_URL: the http or https address of Heimdall, with no query and no fragment.')]);
    expect(asked).toEqual([]);
  });

  it('builds with no setting at all and EXTERNAL_URL not set, as the application does at its start', () => {
    const authnService: AuthnService = Object.create(AuthnService.prototype);

    expect(() => new GitlabStrategy(authnService, configWith({}, ''))).not.toThrow();
  });

  // The application builds every strategy at its start, also for a login
  // that is not configured.
  it('builds with no setting at all, for GitLab itself and a client that is named disabled', async () => {
    const address = await sentTo({});

    expect(`${address.origin}${address.pathname}`).toBe('https://gitlab.com/oauth/authorize');
    expect(address.searchParams.get('client_id')).toBe('disabled');
  });

  it('refuses a GITLAB_BASEURL that is not an address, and names the setting', () => {
    const authnService: AuthnService = Object.create(AuthnService.prototype);

    expect(() => new GitlabStrategy(authnService, configWith({ GITLAB_BASEURL: 'gitlab.example.test' }))).toThrow(
      new Error('The setting GITLAB_BASEURL is not an address.'),
    );
  });

  it.each([
    ['an address with a slash at its end', 'https://gitlab.example.test/', 'https://gitlab.example.test/oauth/authorize'],
    ['an address with no slash at its end', 'https://gitlab.example.test', 'https://gitlab.example.test/oauth/authorize'],
    ['an address with a path and a slash at its end', 'https://example.test/gitlab/', 'https://example.test/gitlab/oauth/authorize'],
    ['an address with a path and no slash at its end', 'https://example.test/gitlab', 'https://example.test/gitlab/oauth/authorize'],
    ['an address with a path and two slashes at its end', 'https://example.test/gitlab//', 'https://example.test/gitlab/oauth/authorize'],
  ])('reads GITLAB_BASEURL as the address of the GitLab installation, for %s', async (_label, baseURL, expected) => {
    const address = await sentTo({ GITLAB_BASEURL: baseURL, GITLAB_CLIENTID: CLIENT_ID });

    expect(`${address.origin}${address.pathname}`).toBe(expected);
    expect(address.searchParams.get('client_id')).toBe(CLIENT_ID);
  });
});
