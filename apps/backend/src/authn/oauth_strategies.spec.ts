import type { ServerResponse } from 'node:http';
import { UnauthorizedException } from '@nestjs/common';
import passport from 'passport';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { refuseSecretsIn, startHeimdall, startLoginServer, watchOutput } from '../../test/helpers/login_test_servers';
import { ConfigService } from '../config/config.service';
import { GroupsService } from '../groups/groups.service';
import { AuthnService } from './authn.service';
import { GithubStrategy } from './github.strategy';
import { GitlabStrategy } from './gitlab.strategy';
import { GoogleStrategy } from './google.strategy';
import { OidcStrategy } from './oidc.strategy';
import { OktaStrategy } from './okta.strategy';

// The five login strategies that exchange a code for a token with the oauth
// library. Each one is built as the application builds it, and one login
// with a code is driven through passport against a login server on this
// machine whose token address gives a bad answer.

const CLIENT_ID = 'the-client-id-of-this-test';
const CLIENT_SECRET = 'the-client-secret-of-this-test';
const CODE = 'the-code-of-this-test';
const FAILED = 'Failed to obtain access token';
const JSON_HEADERS = { 'content-type': 'application/json' };
const SECRETS = { 'client secret': CLIENT_SECRET, code: CODE };
const SERVER_TEXT = 'a text that only the login server knows';

type Answer = (response: ServerResponse) => void;
type Login = {
  // Build the strategy for a login server at this address. passport gets it
  // under its name when it is built.
  build: (origin: string, services: { authnService: AuthnService; groupsService: GroupsService }) => object;
  // The strategy keeps a state in the session between two requests.
  hasState: boolean;
  name: string;
};

const USER_STORE_FAULT = new Error('The user store of this spec has a fault.');

// The settings that a strategy reads. A setting that is not given is not
// configured.
function configWith(values: Record<string, string>): ConfigService {
  const config: ConfigService = Object.create(ConfigService.prototype);
  config.defaultGithubBaseURL = 'https://github.com/';
  config.defaultGithubAPIURL = 'https://api.github.com/';
  vi.spyOn(config, 'get').mockImplementation(key => new Map(Object.entries(values)).get(key));
  vi.spyOn(config, 'getExternalUrl').mockReturnValue('http://heimdall.test');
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

const LOGINS: Login[] = [
  {
    build: (origin, { authnService }) => new GithubStrategy(authnService, configWith({
      GITHUB_CLIENTID: CLIENT_ID,
      GITHUB_CLIENTSECRET: CLIENT_SECRET,
      GITHUB_ENTERPRISE_INSTANCE_API_URL: origin,
      GITHUB_ENTERPRISE_INSTANCE_BASE_URL: origin,
    })),
    hasState: false,
    name: 'github',
  },
  {
    build: (origin, { authnService }) => new GitlabStrategy(authnService, configWith({
      GITLAB_BASEURL: `${origin}/`,
      GITLAB_CLIENTID: CLIENT_ID,
      GITLAB_CLIENTSECRET: CLIENT_SECRET,
    })),
    hasState: false,
    name: 'gitlab',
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
    hasState: false,
    name: 'google',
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
    hasState: true,
    name: 'okta',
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
    hasState: true,
    name: 'oidc',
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

  // One login with a code. A strategy that keeps a state gets the state from
  // a first request, as a browser does.
  async function loginWithACode() {
    const groupsService: GroupsService = Object.create(GroupsService.prototype);
    login.build(loginServer.origin, { authnService: userStore.authnService, groupsService });
    if (!login.hasState) {
      return heimdall.visit({ code: CODE });
    }
    const sentToLoginServer = await heimdall.visit({});
    const state = new URL(sentToLoginServer.headers.get('location') ?? '').searchParams.get('state') ?? '';
    return heimdall.visit({ code: CODE, state });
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
    heimdall = await startHeimdall(login.name, { withSession: login.hasState });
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
  it.runIf(login.hasState).each<[string, Answer, number]>([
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
  it.runIf(login.hasState)('ends as a login error, not as the end of the process, when the user store has a fault', async () => {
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
  it.runIf(login.hasState)('refuses a login whose profile has no email and no name, and does not ask the user store', async () => {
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
  it.runIf(login.hasState).each<[string, unknown]>([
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

  // The GitLab strategy puts the access token into a header for its profile
  // request. Node refuses a line break in a header with an exception.
  it.runIf(login.name === 'gitlab')('ends as a login error, not as the end of the process, when the access token has a line break', async () => {
    tokenAnswer = json({ access_token: 'a-token\r\nx-injected: yes', token_type: 'bearer' });

    const answer = await loginWithACode();

    expect(tokenRequests).toBe(1);
    expect(answer.status).toBe(500);
    expect(heimdall.errors).toHaveLength(1);
    expect(heimdall.errors.at(0)).toMatchObject({ message: FAILED, name: 'InternalOAuthError' });
    expect(heimdall.users).toEqual([]);
  });

  // The login libraries of the other three write nothing, and read the
  // error description of the answer.
  it.skipIf(login.hasState)('keeps the error description of a refused code', async () => {
    tokenAnswer = json({ error: 'invalid_grant', error_description: SERVER_TEXT }, 400);

    await loginWithACode();

    expect(tokenRequests).toBe(1);
    expect(heimdall.errors).toHaveLength(1);
    expect(heimdall.errors.at(0)).toMatchObject({ code: 'invalid_grant', message: SERVER_TEXT, name: 'TokenError' });
  });

  it.skipIf(login.hasState)('keeps the status and the body of a failed token answer that is text', async () => {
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
});
