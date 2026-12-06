import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { format } from 'node:util';
import { BadGatewayException, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import express from 'express';
import type { Request as BrowserRequest, Response as BrowserResponse, NextFunction } from 'express';
import passport from 'passport';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '../config/config.service';
import type { User } from '../users/user.model';
import { AuthnService } from './authn.service';
import { githubAddresses, GithubStrategy } from './github.strategy';

const ACCESS_TOKEN = 'gho_AccessTokenOfTheUserInThisTest';
const CLIENT_ID = 'client-id-of-this-heimdall';
const CLIENT_SECRET = 'client-secret-of-this-heimdall';
const CONSOLE_LEVELS = ['debug', 'error', 'info', 'log', 'warn'] as const;
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };
const NOT_VERIFIED = 'Please verify your email with Github before logging into Heimdall.';
const NO_PRIMARY = 'GitHub did not return one primary email address for this account.';
const NO_PROFILE = 'GitHub did not return a usable profile for this account.';
const NO_USABLE_ANSWER = 'Heimdall got no usable answer from GitHub.';
const PAGE_TOO_LONG = 'GitHub returned a page of email addresses that is longer than Heimdall asked for.';
const RATE_LIMITED = 'GitHub limits the requests of Heimdall for this account at this time. Try again later.';
const TOO_MANY_PAGES = 'GitHub returned more pages of email addresses than Heimdall reads.';
const WARNING_OF_THE_CLIENT = 'The GitHub client gave a warning for a request of the GitHub login.';

type Answer = (url: URL) => Promise<Response> | Response;

// The user that the application's own user store gives back.
const knownUser: User = Object.create(null);

// What a proxy with a fault can give in place of GitHub's answer.
function binaryData(): Response {
  return new Response(new Uint8Array([0, 1, 2]), { headers: { 'content-type': 'application/octet-stream' } });
}

function emailEntry(email: string, flags: { primary: unknown; verified: unknown }) {
  return { email, visibility: null, ...flags };
}

// The email list in pages, as GitHub gives it: each page but the last names
// the next page in its link header. A test can give the address that the
// header names, as a GitHub behind a proxy can.
function emailPages(pages: unknown[], addressOfNextPage = (next: URL) => next.href): Answer {
  return (url) => {
    const page = Number(url.searchParams.get('page') ?? '1');
    const next = new URL(url);
    next.searchParams.set('page', String(page + 1));
    return Response.json(pages.at(page - 1) ?? [], {
      headers: page < pages.length
        ? { ...JSON_HEADERS, link: `<${addressOfNextPage(next)}>; rel="next"` }
        : JSON_HEADERS,
    });
  };
}

function failedAtGithub(status: number) {
  return `GitHub answered the request of Heimdall with an error (HTTP ${status}).`;
}

function json(body: unknown, options: { headers?: Record<string, string>; status?: number } = {}): Answer {
  return () => Response.json(body, { headers: { ...JSON_HEADERS, ...options.headers }, status: options.status ?? 200 });
}

// A login with the access token of the test, after the exchange of the code:
// what passport calls when it has the token.
async function loginWith(api?: string) {
  const { strategy, validateOrCreateUser } = await strategyWith({ api });
  return { login: strategy.validate(ACCESS_TOKEN), validateOrCreateUser };
}

function noAnswer(): Promise<Response> {
  return Promise.reject(new TypeError('fetch failed'));
}

// The port that the system gave to a server on this machine.
function originOf(server: Server): string {
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The test server has no port.');
  }
  return `http://127.0.0.1:${address.port}`;
}

function refusedByGithub(status: number) {
  return `GitHub refused the access of Heimdall to the account (HTTP ${status}).`;
}

// A guard for every test: no secret is in anything that was written. Call it
// after the mocks are restored, so that its own failure can be written.
function refuseSecretsIn(written: string[]) {
  const everythingWritten = written.join('\n');
  for (const [name, secret] of [['access token', ACCESS_TOKEN], ['client secret', CLIENT_SECRET]]) {
    if (everythingWritten.includes(secret)) {
      throw new Error(`The ${name} was written to the console or to an output stream.`);
    }
  }
}

// The settings that the strategy reads: the GitHub application of this
// deployment (its client id and secret) and the two GitHub addresses. An
// address that is not given is not configured.
function settings(deployment: { api?: string; site?: string; withoutApplication?: boolean } = {}) {
  const values = new Map([
    ['GITHUB_CLIENTID', deployment.withoutApplication ? undefined : CLIENT_ID],
    ['GITHUB_CLIENTSECRET', deployment.withoutApplication ? undefined : CLIENT_SECRET],
    ['GITHUB_ENTERPRISE_INSTANCE_API_URL', deployment.api],
    ['GITHUB_ENTERPRISE_INSTANCE_BASE_URL', deployment.site],
  ]);
  const config: ConfigService = Object.create(ConfigService.prototype);
  config.defaultGithubBaseURL = 'https://github.com/';
  config.defaultGithubAPIURL = 'https://api.github.com/';
  vi.spyOn(config, 'get').mockImplementation(key => values.get(key));
  return config;
}

// What a network that wants a sign-in gives in place of GitHub's answer.
function signInPage(): Response {
  return new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } });
}

// A GitHub on this machine, on a port that the system gives: the token
// exchange and the two API addresses. It records each request, and the form
// of each token exchange. A test can replace an answer.
async function startGithub() {
  const requests: { authorization: null | string; method: string; path: string }[] = [];
  const tokenExchanges: Record<string, string>[] = [];
  const answers = new Map<string, unknown>([
    ['GET /user', { login: 'ada', name: 'Ada King Lovelace' }],
    ['GET /user/emails', [emailEntry('primary@example.com', { primary: true, verified: true })]],
    ['POST /login/oauth/access_token', { access_token: ACCESS_TOKEN, scope: 'user:email', token_type: 'bearer' }],
  ]);
  const server = createServer((request, response) => {
    const method = request.method ?? '';
    const path = request.url ?? '';
    const sent: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      sent.push(chunk);
    });
    request.on('end', () => {
      requests.push({ authorization: request.headers.authorization ?? null, method, path });
      if (method === 'POST') {
        const form = new URLSearchParams(Buffer.concat(sent).toString());
        tokenExchanges.push(Object.fromEntries(form));
      }
      const answer = answers.get(`${method} ${new URL(path, 'http://github.test').pathname}`);
      // An answer that is an address sends the client to that address.
      if (answer instanceof URL) {
        response.writeHead(302, { location: answer.href });
        response.end();
        return;
      }
      response.writeHead(answer === undefined ? 404 : 200, JSON_HEADERS);
      response.end(JSON.stringify(answer ?? { message: 'Not Found' }));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return { answers, origin: originOf(server), requests, stop: () => stopped(server), tokenExchanges };
}

// The side of Heimdall, as far as the login needs it: an express application
// with one address that passport guards with the strategy named github, as
// the application's controller does. A browser is a fetch that follows no
// redirect. An error that passport passes on is kept, and answered with 500.
async function startHeimdall() {
  const errors: unknown[] = [];
  const app = express();
  app.get(
    '/authn/github',
    passport.authenticate('github', { session: false }),
    (request: BrowserRequest, response: BrowserResponse) => {
      response.json({ knownUser: request.user === knownUser });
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
  return {
    errors,
    stop: () => stopped(server),
    visit: (query: Record<string, string>) =>
      fetch(`${originOf(server)}/authn/github?${new URLSearchParams(query).toString()}`, { redirect: 'manual' }),
  };
}

function stopped(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => {
      resolve();
    });
  });
}

// The strategy as the application builds it: Nest resolves its two
// dependencies. The user store is replaced; the name is split by the real
// service code.
async function strategyWith(deployment: { api?: string; site?: string; withoutApplication?: boolean }) {
  const authnService: AuthnService = Object.create(AuthnService.prototype);
  const validateOrCreateUser = vi
    .spyOn(authnService, 'validateOrCreateUser')
    .mockResolvedValue(knownUser);
  const moduleReference = await Test.createTestingModule({
    providers: [
      GithubStrategy,
      { provide: AuthnService, useValue: authnService },
      { provide: ConfigService, useValue: settings(deployment) },
    ],
  }).compile();
  return { strategy: moduleReference.get(GithubStrategy), validateOrCreateUser };
}

// Everything that a test writes to the console or to the output streams,
// as text. Node formats a console call the same way.
function watchOutput(): string[] {
  const written: string[] = [];
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
  }
  for (const level of CONSOLE_LEVELS) {
    vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => {
      written.push(format(...parts));
    });
  }
  return written;
}

const PRIMARY_SECOND = [
  emailEntry('first-in-the-list@example.com', { primary: false, verified: true }),
  emailEntry('primary@example.com', { primary: true, verified: true }),
];
const ADA = { login: 'ada', name: 'Ada King Lovelace' };

describe('The addresses of GitHub', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['not configured', {}, 'https://github.com', 'https://api.github.com'],
    [
      'configured with a slash at the end',
      { api: 'https://ghe.example.com/api/v3/', site: 'https://ghe.example.com/' },
      'https://ghe.example.com',
      'https://ghe.example.com/api/v3',
    ],
    [
      'configured with no slash at the end',
      { api: 'https://ghe.example.com/api/v3', site: 'https://ghe.example.com' },
      'https://ghe.example.com',
      'https://ghe.example.com/api/v3',
    ],
    [
      'configured with two slashes at the end',
      { api: 'https://ghe.example.com/api/v3//', site: 'https://ghe.example.com//' },
      'https://ghe.example.com',
      'https://ghe.example.com/api/v3',
    ],
  ])('are joined with one slash when GitHub Enterprise is %s', (_label, addresses, site, api) => {
    expect(githubAddresses(settings(addresses))).toEqual({
      api,
      authorizationURL: `${site}/login/oauth/authorize`,
      tokenURL: `${site}/login/oauth/access_token`,
    });
  });
});

describe('The GitHub login', () => {
  type SeenRequest = { authorization: null | string; method: string; url: string };
  let seen: SeenRequest[] = [];
  // Everything that is written to the console or to the output streams.
  let written: string[] = [];

  // Stand in for GitHub: record each request the way the network reads it,
  // then answer it by its address.
  function githubAnswers(answers: { emails: Answer; profile?: Answer }) {
    const profile = answers.profile ?? json(ADA);
    vi.stubGlobal(
      'fetch',
      async (input: Request | string | URL, init?: RequestInit): Promise<Response> => {
        // Read the request as it was given. A Request cannot be built for
        // every address, and a request that must not be made is seen too.
        const sent = input instanceof Request
          ? input
          : { headers: new Headers(init?.headers), method: init?.method ?? 'GET', url: String(input) };
        const url = new URL(sent.url);
        seen.push({ authorization: sent.headers.get('authorization'), method: sent.method, url: sent.url });
        return url.pathname.endsWith('/user/emails') ? answers.emails(url) : profile(url);
      },
    );
  }

  async function refusalOf(login: Promise<User>): Promise<unknown> {
    try {
      await login;
    } catch (error) {
      return error;
    }
    return undefined;
  }

  beforeEach(() => {
    seen = [];
    written = watchOutput();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    refuseSecretsIn(written);
  });

  it('uses the email marked primary, not the first in the list', async () => {
    githubAnswers({ emails: json(PRIMARY_SECOND) });

    const { login, validateOrCreateUser } = await loginWith();

    await expect(login).resolves.toBe(knownUser);
    expect(validateOrCreateUser.mock.calls).toEqual([
      ['primary@example.com', 'Ada', 'King Lovelace', 'github'],
    ]);
  });

  it.each([
    ['the default address', undefined, 'https://api.github.com'],
    ['a GitHub Enterprise address that ends in a slash', 'https://ghe.example.com/api/v3/', 'https://ghe.example.com/api/v3'],
    ['a GitHub Enterprise address with no slash at the end', 'https://ghe.example.com/api/v3', 'https://ghe.example.com/api/v3'],
  ])('asks %s for the emails and the profile, each with the access token', async (_label, configured, base) => {
    githubAnswers({ emails: json(PRIMARY_SECOND) });

    const { login } = await loginWith(configured);
    await login;

    expect(seen).toEqual([
      { authorization: `token ${ACCESS_TOKEN}`, method: 'GET', url: `${base}/user/emails?per_page=100` },
      { authorization: `token ${ACCESS_TOKEN}`, method: 'GET', url: `${base}/user` },
    ]);
  });

  it('reads the email list to its last page', async () => {
    githubAnswers({
      emails: emailPages([
        [emailEntry('on-page-one@example.com', { primary: false, verified: true })],
        [emailEntry('on-page-two@example.com', { primary: true, verified: true })],
      ]),
    });

    const { login, validateOrCreateUser } = await loginWith();
    await login;

    expect(validateOrCreateUser.mock.calls).toEqual([
      ['on-page-two@example.com', 'Ada', 'King Lovelace', 'github'],
    ]);
    expect(seen).toEqual([
      { authorization: `token ${ACCESS_TOKEN}`, method: 'GET', url: 'https://api.github.com/user/emails?per_page=100' },
      { authorization: `token ${ACCESS_TOKEN}`, method: 'GET', url: 'https://api.github.com/user/emails?per_page=100&page=2' },
      { authorization: `token ${ACCESS_TOKEN}`, method: 'GET', url: 'https://api.github.com/user' },
    ]);
  });

  // The access token goes only to the origin of the configured GitHub API:
  // its scheme, its host and its port.
  // The first three cases name the true next page with one part of its
  // origin changed. The last three are not full addresses: the client joins
  // such a value to the configured address as text, so a value that begins
  // with a dot, a colon or an at sign changes the host, the port or both.
  it.each<[string, (next: URL) => string]>([
    ['on another host', next => Object.assign(next, { hostname: 'github.example.net' }).href],
    ['with http in place of https', next => Object.assign(next, { protocol: 'http:' }).href],
    ['on another port', next => Object.assign(next, { port: '8443' }).href],
    ['that begins with a dot', next => `.example.net${next.pathname}${next.search}`],
    ['that begins with a colon', next => `:8443${next.pathname}${next.search}`],
    ['that begins with an at sign', next => `@github.example.net${next.pathname}${next.search}`],
  ])('does not follow a next page %s, and sends nothing to it', async (_label, addressOfNextPage) => {
    githubAnswers({
      emails: emailPages(
        [
          [emailEntry('on-page-one@example.com', { primary: false, verified: true })],
          [emailEntry('on-page-two@example.com', { primary: true, verified: true })],
        ],
        addressOfNextPage,
      ),
    });

    const { login, validateOrCreateUser } = await loginWith();

    await expect(login).rejects.toEqual(new BadGatewayException(NO_USABLE_ANSWER));
    expect(seen).toEqual([
      { authorization: `token ${ACCESS_TOKEN}`, method: 'GET', url: 'https://api.github.com/user/emails?per_page=100' },
    ]);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });

  // passport-oauth2 never gives an empty access token. GitHub's client would
  // make its requests with no authorization for one. The client also removes
  // a "token " or "bearer " prefix, and what is left can be empty.
  it.each([
    ['empty', ''],
    ['only spaces', ' '.repeat(3)],
    ['only the prefix token', 'token '],
    ['only the prefix Bearer', 'Bearer  '],
  ])('ends as a gateway error, with no request, when the access token is %s', async (_label, accessToken) => {
    githubAnswers({ emails: json(PRIMARY_SECOND) });
    const { strategy, validateOrCreateUser } = await strategyWith({});

    await expect(strategy.validate(accessToken)).rejects.toEqual(new BadGatewayException(NO_USABLE_ANSWER));
    expect(seen).toEqual([]);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });

  it.each([
    ['is not verified', false],
    ['has a verified flag that is text, not true', 'true'],
  ])('refuses a primary email that %s', async (_label, verified) => {
    githubAnswers({
      emails: json([
        emailEntry('verified-but-not-primary@example.com', { primary: false, verified: true }),
        emailEntry('primary@example.com', { primary: true, verified }),
      ]),
    });

    const { login, validateOrCreateUser } = await loginWith();

    await expect(login).rejects.toEqual(new UnauthorizedException(NOT_VERIFIED));
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty list', []],
    ['a list with no primary entry', [emailEntry('only@example.com', { primary: false, verified: true })]],
    ['a list whose primary flag is text, not true', [emailEntry('only@example.com', { primary: 'false', verified: true })]],
    [
      'a list with two primary entries',
      [
        emailEntry('one@example.com', { primary: true, verified: true }),
        emailEntry('two@example.com', { primary: true, verified: true }),
      ],
    ],
    [
      'a list with two primary entries, one of them with an empty address',
      [
        emailEntry('one@example.com', { primary: true, verified: true }),
        emailEntry('', { primary: true, verified: true }),
      ],
    ],
    [
      'a list with two primary entries, one of them with no verified flag',
      [
        emailEntry('one@example.com', { primary: true, verified: true }),
        { email: 'two@example.com', primary: true },
      ],
    ],
    ['a primary entry with an empty address', [emailEntry('', { primary: true, verified: true })]],
    ['a list whose only entry is null', [null]],
    ['an answer that is not a list', { message: 'This is not a list of emails.' }],
    ['one entry that is not in a list', emailEntry('primary@example.com', { primary: true, verified: true })],
    [
      'a count with a list inside, which the plugin would read as a list',
      { items: [emailEntry('primary@example.com', { primary: true, verified: true })], total_count: 1 },
    ],
  ])('refuses %s as the emails of the account, with a clear message', async (_label, emails) => {
    githubAnswers({ emails: json(emails) });

    const { login, validateOrCreateUser } = await loginWith();

    await expect(login).rejects.toEqual(new UnauthorizedException(NO_PRIMARY));
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });

  // The first page alone is a good list. The login is refused because the
  // list as a whole cannot be trusted.
  it('refuses a later page of the emails that is one entry and not a list', async () => {
    githubAnswers({
      emails: emailPages([
        [emailEntry('on-page-one@example.com', { primary: true, verified: true })],
        emailEntry('on-page-two@example.com', { primary: false, verified: true }),
      ]),
    });

    const { login, validateOrCreateUser } = await loginWith();

    await expect(login).rejects.toEqual(new UnauthorizedException(NO_PRIMARY));
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });

  it('refuses a later page of the emails that is a count with a list inside', async () => {
    githubAnswers({
      emails: emailPages([
        [emailEntry('on-page-one@example.com', { primary: false, verified: true })],
        { items: [emailEntry('on-page-two@example.com', { primary: true, verified: true })], total_count: 1 },
      ]),
    });

    const { login, validateOrCreateUser } = await loginWith();

    await expect(login).rejects.toEqual(new UnauthorizedException(NO_PRIMARY));
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });

  // GitHub's client gives a warning when an answer has a Deprecation
  // header, with text from the answer in it.
  it('writes that the client gave a warning, with no text from the answer of GitHub', async () => {
    githubAnswers({
      emails: () => Response.json(
        PRIMARY_SECOND,
        { headers: { ...JSON_HEADERS, deprecation: 'true', sunset: `a date and ${ACCESS_TOKEN}` } },
      ),
    });

    const { login } = await loginWith();
    await login;

    expect(written.filter(text => text.includes('warning'))).toEqual([
      `${WARNING_OF_THE_CLIENT} Its text is not written, because it has text from the answer of GitHub in it.`,
    ]);
  });

  // GitHub gives 100 addresses in a page. Heimdall reads 10 pages.
  it('reads a list of emails that has 10 pages', async () => {
    const pages = Array.from({ length: 10 }, (_page, index) => [
      emailEntry(`on-page-${index + 1}@example.com`, { primary: index === 9, verified: true }),
    ]);
    githubAnswers({ emails: emailPages(pages) });

    const { login, validateOrCreateUser } = await loginWith();
    await login;

    expect(validateOrCreateUser.mock.calls).toEqual([
      ['on-page-10@example.com', 'Ada', 'King Lovelace', 'github'],
    ]);
  });

  it.each<[string, Answer]>([
    [
      'has 11 pages',
      emailPages(Array.from({ length: 11 }, (_page, index) => [
        emailEntry(`on-page-${index + 1}@example.com`, { primary: index === 0, verified: true }),
      ])),
    ],
    [
      'never ends, because each page names itself as the next page',
      url => Response.json(
        [emailEntry('primary@example.com', { primary: true, verified: true })],
        { headers: { ...JSON_HEADERS, link: `<${url.href}>; rel="next"` } },
      ),
    ],
  ])('stops, with a gateway error, at a list of emails that %s', async (_label, emails) => {
    githubAnswers({ emails });

    const { login, validateOrCreateUser } = await loginWith();

    await expect(login).rejects.toEqual(new BadGatewayException(TOO_MANY_PAGES));
    expect(seen).toHaveLength(10);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });

  it.each([
    ['the name of the profile', ADA, 'Ada', 'King Lovelace'],
    ['the login when the profile has no name', { login: 'ada', name: null }, 'ada', ''],
    ['the login when the profile has no name field', { login: 'ada' }, 'ada', ''],
  ])('takes the first and last name from %s', async (_label, profile, firstName, lastName) => {
    githubAnswers({ emails: json(PRIMARY_SECOND), profile: json(profile) });

    const { login, validateOrCreateUser } = await loginWith();
    await login;

    expect(validateOrCreateUser.mock.calls).toEqual([
      ['primary@example.com', firstName, lastName, 'github'],
    ]);
  });

  it.each<[string, Answer]>([
    ['has no login', json({ name: null })],
    ['has a login that is not text', json({ login: 42, name: null })],
    ['has an empty login', json({ login: '', name: null })],
  ])('refuses a profile that %s', async (_label, profile) => {
    githubAnswers({ emails: json(PRIMARY_SECOND), profile });

    const { login, validateOrCreateUser } = await loginWith();

    await expect(login).rejects.toEqual(new UnauthorizedException(NO_PROFILE));
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });

  it.each<[string, { emails: Answer; profile?: Answer }, Error]>([
    [
      'GitHub refuses the token for the emails (401)',
      { emails: json({ message: 'Bad credentials' }, { status: 401 }) },
      new UnauthorizedException(refusedByGithub(401)),
    ],
    [
      'GitHub refuses the token for the emails (403)',
      { emails: json({ message: 'Forbidden' }, { status: 403 }) },
      new UnauthorizedException(refusedByGithub(403)),
    ],
    [
      'GitHub refuses the token for the profile',
      { emails: json(PRIMARY_SECOND), profile: json({ message: 'Bad credentials' }, { status: 401 }) },
      new UnauthorizedException(refusedByGithub(401)),
    ],
    [
      'GitHub refuses the emails with a 403 and requests that remain',
      { emails: json({ message: 'Forbidden' }, { headers: { 'x-ratelimit-remaining': '4999' }, status: 403 }) },
      new UnauthorizedException(refusedByGithub(403)),
    ],
    [
      'GitHub limits the requests with a 429',
      { emails: json({ message: 'Too Many Requests' }, { status: 429 }) },
      new BadGatewayException(RATE_LIMITED),
    ],
    [
      'GitHub limits the requests with a 403 and no requests that remain',
      { emails: json({ message: 'API rate limit exceeded' }, { headers: { 'x-ratelimit-remaining': '0' }, status: 403 }) },
      new BadGatewayException(RATE_LIMITED),
    ],
    [
      'GitHub limits the requests for the profile with a 403 and a time to wait',
      {
        emails: json(PRIMARY_SECOND),
        profile: json({ message: 'You have exceeded a secondary rate limit' }, { headers: { 'retry-after': '60' }, status: 403 }),
      },
      new BadGatewayException(RATE_LIMITED),
    ],
    [
      'a page of the emails has more entries than Heimdall asked for',
      {
        emails: json([
          emailEntry('primary@example.com', { primary: true, verified: true }),
          ...Array.from({ length: 100 }, (_entry, index) =>
            emailEntry(`other-${index}@example.com`, { primary: false, verified: true })),
        ]),
      },
      new BadGatewayException(PAGE_TOO_LONG),
    ],
    [
      'GitHub does not know the address of the emails',
      { emails: json({ message: 'Not Found' }, { status: 404 }) },
      new BadGatewayException(failedAtGithub(404)),
    ],
    [
      'GitHub has a fault when it reads the emails',
      { emails: json({ message: 'Server Error' }, { status: 500 }) },
      new BadGatewayException(failedAtGithub(500)),
    ],
    [
      'GitHub has a fault when it reads the profile',
      { emails: json(PRIMARY_SECOND), profile: json({ message: 'Server Error' }, { status: 500 }) },
      new BadGatewayException(failedAtGithub(500)),
    ],
    ['GitHub gives no answer for the emails', { emails: noAnswer }, new BadGatewayException(NO_USABLE_ANSWER)],
    [
      'GitHub gives no answer for the profile',
      { emails: json(PRIMARY_SECOND), profile: noAnswer },
      new BadGatewayException(NO_USABLE_ANSWER),
    ],
    [
      'a page that is not JSON comes in place of the emails',
      { emails: signInPage },
      new BadGatewayException(NO_USABLE_ANSWER),
    ],
    [
      'a page that is not JSON comes in place of the profile',
      { emails: json(PRIMARY_SECOND), profile: signInPage },
      new BadGatewayException(NO_USABLE_ANSWER),
    ],
    [
      'GitHub answers the emails with a good list and a status that is not a success (300)',
      { emails: json(PRIMARY_SECOND, { status: 300 }) },
      new BadGatewayException(failedAtGithub(300)),
    ],
    [
      'GitHub answers the profile with a redirect status and no address to go to (302)',
      { emails: json(PRIMARY_SECOND), profile: json(ADA, { status: 302 }) },
      new BadGatewayException(failedAtGithub(302)),
    ],
    [
      'the JSON value null comes in place of the emails',
      { emails: json(null) },
      new BadGatewayException(NO_USABLE_ANSWER),
    ],
    [
      'the JSON value null comes in place of the profile',
      { emails: json(PRIMARY_SECOND), profile: json(null) },
      new BadGatewayException(NO_USABLE_ANSWER),
    ],
    [
      'an empty answer comes in place of the emails',
      { emails: () => new Response('', { headers: JSON_HEADERS }) },
      new BadGatewayException(NO_USABLE_ANSWER),
    ],
    [
      'an answer with no content (204) comes in place of the profile',
      { emails: json(PRIMARY_SECOND), profile: () => new Response(null, { status: 204 }) },
      new BadGatewayException(NO_USABLE_ANSWER),
    ],
    [
      'the JSON value false comes in place of the emails',
      { emails: json(false) },
      new BadGatewayException(NO_USABLE_ANSWER),
    ],
    [
      'a JSON number comes in place of the profile',
      { emails: json(PRIMARY_SECOND), profile: json(42) },
      new BadGatewayException(NO_USABLE_ANSWER),
    ],
    [
      'binary data comes in place of the emails',
      { emails: binaryData },
      new BadGatewayException(NO_USABLE_ANSWER),
    ],
    [
      'binary data comes in place of the profile',
      { emails: json(PRIMARY_SECOND), profile: binaryData },
      new BadGatewayException(NO_USABLE_ANSWER),
    ],
    [
      'GitHub answers the emails with a conflict (409)',
      { emails: json({ message: 'Conflict' }, { status: 409 }) },
      new BadGatewayException(failedAtGithub(409)),
    ],
    [
      'GitHub answers a later page of the emails with a conflict (409)',
      {
        emails: url => (url.searchParams.has('page')
          ? json({ message: 'Conflict' }, { status: 409 })(url)
          : emailPages([[emailEntry('primary@example.com', { primary: true, verified: true })], []])(url)),
      },
      new BadGatewayException(failedAtGithub(409)),
    ],
  ])('ends the login when %s, and says why', async (_label, answers, expected) => {
    githubAnswers(answers);

    const { login, validateOrCreateUser } = await loginWith();
    const refusal = await refusalOf(login);

    expect(refusal).toEqual(expected);
    expect(JSON.stringify([refusal, String(refusal)])).not.toContain(ACCESS_TOKEN);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });
});

describe('The GitHub login through passport', () => {
  let github: Awaited<ReturnType<typeof startGithub>>;
  let heimdall: Awaited<ReturnType<typeof startHeimdall>>;
  let written: string[] = [];

  beforeEach(async () => {
    github = await startGithub();
    heimdall = await startHeimdall();
    written = watchOutput();
  });

  afterEach(async () => {
    await heimdall.stop();
    await github.stop();
    vi.restoreAllMocks();
    refuseSecretsIn(written);
  });

  it('has the name github', async () => {
    const { strategy } = await strategyWith({ api: github.origin, site: github.origin });

    expect(strategy.name).toBe('github');
  });

  it('exchanges the code, then reads the emails and the profile once, and asks GitHub for nothing more', async () => {
    const { validateOrCreateUser } = await strategyWith({ api: `${github.origin}/`, site: `${github.origin}/` });

    const answer = await heimdall.visit({ code: 'the-code-from-github' });

    expect(heimdall.errors).toEqual([]);
    expect([answer.status, await answer.json()]).toEqual([200, { knownUser: true }]);
    expect(github.tokenExchanges).toEqual([
      {
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        code: 'the-code-from-github',
        grant_type: 'authorization_code',
      },
    ]);
    expect(github.requests).toEqual([
      { authorization: null, method: 'POST', path: '/login/oauth/access_token' },
      { authorization: `token ${ACCESS_TOKEN}`, method: 'GET', path: '/user/emails?per_page=100' },
      { authorization: `token ${ACCESS_TOKEN}`, method: 'GET', path: '/user' },
    ]);
    expect(validateOrCreateUser.mock.calls).toEqual([
      ['primary@example.com', 'Ada', 'King Lovelace', 'github'],
    ]);
  });

  it.each([
    ['refuses the code', { error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' }],
    ['gives an access token that is false', { access_token: false, token_type: 'bearer' }],
    ['gives an access token that is 0', { access_token: 0, token_type: 'bearer' }],
    ['gives an access token that is empty', { access_token: '', token_type: 'bearer' }],
  ])('ends as an error, with no login and no further request, when GitHub %s', async (_label, tokenAnswer) => {
    github.answers.set('POST /login/oauth/access_token', tokenAnswer);
    const { validateOrCreateUser } = await strategyWith({ api: `${github.origin}/`, site: `${github.origin}/` });

    const answer = await heimdall.visit({ code: 'a-code-that-was-used-before' });

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([new Error('Failed to obtain access token')]);
    expect(github.requests).toEqual([
      { authorization: null, method: 'POST', path: '/login/oauth/access_token' },
    ]);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });

  // passport-oauth2 accepts every access token that is not empty. GitHub's
  // client accepts text only.
  it('ends as a gateway error, with no further request, when the access token that GitHub gives is not text', async () => {
    github.answers.set('POST /login/oauth/access_token', { access_token: 12_345, token_type: 'bearer' });
    const { validateOrCreateUser } = await strategyWith({ api: github.origin, site: github.origin });

    const answer = await heimdall.visit({ code: 'the-code-from-github' });

    expect(answer.status).toBe(500);
    expect(heimdall.errors).toEqual([new BadGatewayException(NO_USABLE_ANSWER)]);
    expect(github.requests).toEqual([
      { authorization: null, method: 'POST', path: '/login/oauth/access_token' },
    ]);
    expect(validateOrCreateUser).not.toHaveBeenCalled();
  });

  // The other address is a second GitHub on this machine, on another port:
  // another origin. It has a verified primary email and a profile to give.
  it.each(['GET /user/emails', 'GET /user'])(
    'does not follow a redirect of %s to another address, and reads no answer from there',
    async (redirected) => {
      const elsewhere = await startGithub();
      try {
        github.answers.set(redirected, new URL(`${elsewhere.origin}${redirected.slice('GET '.length)}`));
        const { validateOrCreateUser } = await strategyWith({ api: github.origin, site: github.origin });

        const answer = await heimdall.visit({ code: 'the-code-from-github' });

        expect(answer.status).toBe(500);
        expect(heimdall.errors).toEqual([new BadGatewayException(NO_USABLE_ANSWER)]);
        expect(elsewhere.requests).toEqual([]);
        expect(validateOrCreateUser).not.toHaveBeenCalled();
      } finally {
        await elsewhere.stop();
      }
    },
  );

  it('sends a browser that has no code to the authorize address of the configured GitHub', async () => {
    await strategyWith({ api: `${github.origin}/api/v3`, site: github.origin });

    const answer = await heimdall.visit({});
    const redirect = new URL(answer.headers.get('location') ?? '');

    expect(answer.status).toBe(302);
    expect(`${redirect.origin}${redirect.pathname}`).toBe(`${github.origin}/login/oauth/authorize`);
    expect(Object.fromEntries(redirect.searchParams)).toEqual({
      client_id: CLIENT_ID,
      response_type: 'code',
      scope: 'user:email',
    });
    expect(github.requests).toEqual([]);
  });

  // passport-oauth2 does not accept a strategy with no client id. The
  // application must start when no GitHub application is configured.
  it('is built with placeholders for the client id and the client secret when no GitHub application is configured', async () => {
    await strategyWith({ api: github.origin, site: github.origin, withoutApplication: true });

    const sentToGithub = await heimdall.visit({});
    await heimdall.visit({ code: 'a-code' });

    expect(new URL(sentToGithub.headers.get('location') ?? '').searchParams.get('client_id')).toBe('disabled');
    expect(github.tokenExchanges).toEqual([
      { client_id: 'disabled', client_secret: 'disabled', code: 'a-code', grant_type: 'authorization_code' },
    ]);
  });
});
