import { BadGatewayException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Octokit } from '@octokit/core';
import { paginateRest } from '@octokit/plugin-paginate-rest';
import { Strategy } from 'passport-oauth2';
import { ConfigService } from '../config/config.service';
import type { User } from '../users/user.model';
import { withNoSlashAtTheEnd } from './address_text';
import { AuthnService } from './authn.service';
import { guardTokenRequestsOf } from './oauth_token_answer';

// GitHub's own client, with its plugin that reads a list to its last page.
const GithubClient = Octokit.plugin(paginateRest);

// Heimdall asks for this many email addresses in a page, which is the most
// that GitHub gives, and reads this many pages. A page or a list that is
// longer, or a list that never ends, ends the login.
const EMAILS_PER_PAGE = 100;
const MAX_EMAIL_PAGES = 10;

// The log that the requests of the client are given. A request gives a
// warning when GitHub marks it as deprecated, and the warning has text from
// GitHub's answer in it. That text is not written, so nothing that a server
// sends can reach the output of the service through it.
const CLIENT_LOG = {
  warn: () => {
    console.warn(
      'The GitHub client gave a warning for a request of the GitHub login.'
      + ' Its text is not written, because it has text from the answer of GitHub in it.',
    );
  },
};

// The prefix that GitHub's client removes from a token before it sends it.
// The client removes every space after the word; here the spaces that are
// left are removed with the other spaces at the ends of the token.
const TOKEN_PREFIX = /^(?:bearer|token) /iv;

const NO_PRIMARY_EMAIL = 'GitHub did not return one primary email address for this account.';
const NO_USABLE_ANSWER = 'Heimdall got no usable answer from GitHub.';

// The login with a GitHub account. passport-oauth2 does the OAuth exchange
// (the redirect to GitHub and the exchange of the code for an access token).
// It reads nothing about the account; validate() reads that, with GitHub's
// client.
@Injectable()
export class GithubStrategy extends PassportStrategy(Strategy, 'github') {
  private readonly api: string;

  constructor(
    private readonly authnService: AuthnService,
    configService: ConfigService,
  ) {
    const { api, authorizationURL, tokenURL } = githubAddresses(configService);
    super({
      authorizationURL,
      clientID: configService.get('GITHUB_CLIENTID') || 'disabled',
      clientSecret: configService.get('GITHUB_CLIENTSECRET') || 'disabled',
      scope: 'user:email',
      // The strategy keeps a random value in the session and takes a code
      // only with that value, so that another site cannot make a browser
      // finish a login that it did not start.
      state: true,
      tokenURL,
    });
    this.api = api;
    // passport-oauth2 names every strategy oauth2.
    this.name = 'github';
    guardTokenRequestsOf(this);
  }

  async validate(accessToken: string): Promise<User> {
    const { emails, profile } = await readAccount(this.api, accessToken);

    // GitHub marks one address of the account as primary. Count the marks
    // first: two marked entries are refused also when one of them is not
    // usable.
    const markedPrimary = emails.filter(entry => isMarkedPrimary(entry));
    const [primaryEmail] = markedPrimary;
    if (markedPrimary.length !== 1 || !hasAddress(primaryEmail)) {
      throw new UnauthorizedException(NO_PRIMARY_EMAIL);
    }
    // Only validate if the user has verified their email with Github
    if (!('verified' in primaryEmail) || primaryEmail.verified !== true) {
      throw new UnauthorizedException(
        'Please verify your email with Github before logging into Heimdall.',
      );
    }
    if (!isProfile(profile)) {
      throw new UnauthorizedException(
        'GitHub did not return a usable profile for this account.',
      );
    }

    const { firstName, lastName } = typeof profile.name === 'string'
      ? this.authnService.splitName(profile.name)
      : { firstName: profile.login, lastName: '' };
    // Check if the user already exists, if not they will be created
    return this.authnService.validateOrCreateUser(
      primaryEmail.email,
      firstName,
      lastName,
      'github',
    );
  }
}

// Why a request to GitHub failed, as the error that ends the login, in words
// that are safe to show: the access token is never part of the message.
// GitHub's client gives an answer of GitHub as error.response. Only a
// refused token is a refused login; every other fault is a fault of the far
// side, which a proxy reports as a bad gateway. An error that already ends
// the login is kept as it is. The value can be anything that a request ends
// with, so every part of it is checked before it is read.
export function failureOf(error: unknown): HttpException {
  if (error instanceof HttpException) {
    return error;
  }
  if (!hasResponseStatus(error)) {
    return new BadGatewayException(NO_USABLE_ANSWER);
  }
  const { status } = error.response;
  // GitHub answers a rate limit with 429, or with 403 and one of two
  // headers. That is not a refused login.
  if (status === 429 || (status === 403 && isRateLimit(error.response))) {
    return new BadGatewayException(
      'GitHub limits the requests of Heimdall for this account at this time. Try again later.',
    );
  }
  return status === 401 || status === 403
    ? new UnauthorizedException(`GitHub refused the access of Heimdall to the account (HTTP ${status}).`)
    : failedWith(status);
}

// The addresses of the GitHub that this deployment uses: github.com, or a
// GitHub Enterprise instance. A configured address can end in a slash or not.
export function githubAddresses(configService: ConfigService) {
  const site = withNoSlashAtTheEnd(
    configService.get('GITHUB_ENTERPRISE_INSTANCE_BASE_URL')
    || configService.defaultGithubBaseURL,
  );
  const api = withNoSlashAtTheEnd(
    configService.get('GITHUB_ENTERPRISE_INSTANCE_API_URL')
    || configService.defaultGithubAPIURL,
  );
  return {
    api,
    authorizationURL: `${site}/login/oauth/authorize`,
    tokenURL: `${site}/login/oauth/access_token`,
  };
}

// The error for an answer of GitHub whose status is not a success.
function failedWith(status: number): HttpException {
  return new BadGatewayException(`GitHub answered the request of Heimdall with an error (HTTP ${status}).`);
}

// The fetch that the client uses for this login. The client adds the access
// token to every request, also to the next page of a list, whose address
// comes from GitHub's answer. The token must go only to the origin of the
// configured API: its scheme, host and port. The check is here, on the
// address that is sent, because the client builds that address from parts.
function fetchOnlyFrom(api: string): typeof fetch {
  return async (input, init) => {
    const address = new URL(input instanceof Request ? input.url : input);
    if (address.origin !== new URL(api).origin) {
      // Stryker disable next-line StringLiteral: equivalent mutant. GitHub's client puts its own error in place of this one, and failureOf ends the login with a fixed text.
      throw new Error('A request to an address outside the configured GitHub API was stopped.');
    }
    return await fetch(input, init);
  };
}

function hasAddress(entry: object): entry is { email: string } {
  return 'email' in entry && typeof entry.email === 'string' && entry.email !== '';
}

function hasResponseStatus(error: unknown): error is { response: { status: number } } {
  return typeof error === 'object' && error !== null
    && 'response' in error && typeof error.response === 'object' && error.response !== null
    && 'status' in error.response && typeof error.response.status === 'number';
}

// An answer that the client read as JSON. The client gives text for an answer
// that is not JSON, and an ArrayBuffer for binary data.
function isJson(data: unknown): data is object {
  return typeof data === 'object' && data !== null && !(data instanceof ArrayBuffer);
}

function isMarkedPrimary(entry: unknown): entry is { primary: true } {
  return typeof entry === 'object' && entry !== null
    && 'primary' in entry && entry.primary === true;
}

function isProfile(profile: object): profile is { login: string; name?: unknown } {
  return 'login' in profile && typeof profile.login === 'string' && profile.login !== '';
}

// The marks of a rate limit in an answer of GitHub (REST API documentation,
// Rate limits): no requests remain, or GitHub gives a time to wait.
function isRateLimit(response: object): boolean {
  if (!('headers' in response) || typeof response.headers !== 'object' || response.headers === null) {
    return false;
  }
  const { headers } = response;
  return ('x-ratelimit-remaining' in headers && headers['x-ratelimit-remaining'] === '0')
    || 'retry-after' in headers;
}

// The emails and the profile of the account that the access token belongs
// to, read with GitHub's own client. A failure of either request ends the
// login. The answers are data from outside: the caller checks the entries,
// so they are returned as unknown.
async function readAccount(api: string, accessToken: string): Promise<{ emails: unknown[]; profile: object }> {
  // The emails are read first, then the profile.
  let isReadingEmails = true;
  let emailPagesAsked = 0;
  try {
    // The client makes its requests with no authorization when it is given
    // an empty token, and with an empty one when the token is only spaces or
    // only the prefix that the client removes ("token " or "bearer ").
    if (accessToken.replace(TOKEN_PREFIX, '').trim() === '') {
      throw new BadGatewayException(NO_USABLE_ANSWER);
    }
    // A redirect is not followed: its target is not the configured API, and
    // fetch would read the answer of the target as the answer of GitHub.
    const github = new GithubClient({
      auth: accessToken,
      baseUrl: api,
      request: { fetch: fetchOnlyFrom(api), log: CLIENT_LOG, redirect: 'error' },
    });
    // Every request passes here. A page of the emails past the limit is not
    // asked for. Every answer is checked as GitHub sent it, before the plugin
    // sees it: the plugin reads a failed request with status 409 as the end
    // of a list, joins one entry as a list of one, and takes a list out of
    // an object that has a count.
    github.hook.wrap('request', async (request, options) => {
      try {
        if (isReadingEmails) {
          emailPagesAsked += 1;
          if (emailPagesAsked > MAX_EMAIL_PAGES) {
            throw new BadGatewayException('GitHub returned more pages of email addresses than Heimdall reads.');
          }
        }
        const response = await request(options);
        // The client reports a status of 400 or more as a failed request,
        // and fetch gives no final answer with a status below 200. A status
        // of 300 to 399 that fetch did not treat as a redirect is not an
        // answer of GitHub to this request.
        if (response.status >= 300) {
          throw failedWith(response.status);
        }
        if (!isJson(response.data)) {
          throw new BadGatewayException(NO_USABLE_ANSWER);
        }
        if (isReadingEmails) {
          if (!Array.isArray(response.data)) {
            throw new UnauthorizedException(NO_PRIMARY_EMAIL);
          }
          if (response.data.length > EMAILS_PER_PAGE) {
            throw new BadGatewayException(
              'GitHub returned a page of email addresses that is longer than Heimdall asked for.',
            );
          }
        }
        return response;
      } catch (error) {
        throw failureOf(error);
      }
    });
    const emails: unknown[] = await github.paginate('GET /user/emails', { per_page: EMAILS_PER_PAGE });
    isReadingEmails = false;
    const profile = await github.request('GET /user');
    return { emails, profile: profile.data };
  } catch (error) {
    throw failureOf(error);
  }
}
