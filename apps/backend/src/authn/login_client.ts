import { BadGatewayException, InternalServerErrorException } from '@nestjs/common';
import type { Request } from 'express';
import * as client from 'openid-client';
import type { TokenEndpointResponse } from 'openid-client';
import { Strategy } from 'openid-client/passport';
import type { AuthenticateOptions, StrategyOptions, VerifyFunction } from 'openid-client/passport';
import type passport from 'passport';
import { withNoSlashAtTheEnd } from './address_text';

// The one place that builds the client of a login server for a login
// strategy. The client is openid-client: it checks every answer of the login
// server, and a bad answer ends as an error of the login.

// The most bytes that Heimdall reads of one answer of a login server. A token
// answer or a profile is a few kilobytes.
export const LOGIN_ANSWER_SIZE_LIMIT = 1_048_576;

// The time limit of each request to a login server, in seconds.
export const LOGIN_SERVER_TIME_LIMIT = 10;

export type LoginClient = {
  // The address of Heimdall that the login server sends the browser back to.
  // Nothing when the settings give none: every login is then refused.
  callbackAddress: string | undefined;
  config: client.Configuration;
  // The options of the Strategy of openid-client/passport.
  options: StrategyOptions;
  // The account of a bearer token, as the JSON object that the profile
  // address gives.
  readProfile: (tokens: TokenEndpointResponse) => Promise<Record<string, unknown>>;
  // The error that ends every login when the settings give no callback
  // address. Nothing when they give one.
  refusal: InternalServerErrorException | undefined;
};

export type LoginSettings = {
  // The address of the login server that the browser is sent to.
  authorizationURL: string;
  // The address of Heimdall that the login server sends the browser back to.
  // Nothing when the application has no setting for its external address:
  // the login is then refused, because the address never comes from a
  // request (a request's Host and forwarding headers can be forged).
  callbackURL: string | undefined;
  clientID: string;
  clientSecret: string;
  // The name that the login server has for itself.
  issuer: string;
  // The name of the strategy.
  name: string;
  // The address that gives the account of an access token.
  profileURL: string;
  scope: string;
  // Bytes. LOGIN_ANSWER_SIZE_LIMIT when it is not given.
  sizeLimit?: number;
  // Seconds. LOGIN_SERVER_TIME_LIMIT when it is not given.
  timeLimit?: number;
  // The address that exchanges a code for a token.
  tokenURL: string;
};

// The reason that passport gets for a login that the login server sends back
// as denied.
const DENIED = 'The login server refused the login.';

// The Passport strategy of a login. It is the strategy of the library, with
// three additions.
// - With no callback address in the settings, every request of a login ends
//   with the refusal, before the library reads anything of the request. With
//   no callback address the library would build one from the request, and it
//   reads the request's address before its own error handling.
// - A login that comes back as denied fails with a fixed reason. The library
//   gives the description and every other value of the callback as the
//   reason, and the application writes the reason of a failed login to a
//   cookie and to its log. A callback is a request that anybody can write.
// - The library asks the strategy for the address of each request, and its
//   own answer is built from the Host of the request, or from a forwarding
//   header when the application trusts a proxy. A header that is not a host
//   ends that as an exception outside the library's error handling, and a
//   header with a query or fragment mark hides the query of the callback.
//   The strategy gives the callback address of the settings with the query of
//   the request. The library needs no more: with a callback address in its
//   options it reads only the query of this address.
// One request of passport to the strategy: the strategy with the functions
// that passport adds for the request.
type LoginAttempt = passport.StrategyCreated<LoginStrategy, LoginStrategy & passport.StrategyCreatedStatic>;

export class LoginStrategy extends Strategy {
  // Public: passport's type of a strategy in a request has no private members.
  readonly callbackAddress: string | undefined;

  readonly refusal: InternalServerErrorException | undefined;

  constructor(login: LoginClient, verify: VerifyFunction) {
    super(login.options, verify);
    this.callbackAddress = login.callbackAddress;
    this.refusal = login.refusal;
  }

  override authenticate<TOptions extends AuthenticateOptions>(
    this: LoginAttempt,
    request: Request,
    options: TOptions,
  ): void {
    if (this.refusal !== undefined) {
      this.error(this.refusal);
      return;
    }
    // The request of passport, with a function of its own for a failed login.
    const attempt: LoginAttempt = Object.create(this, {
      fail: {
        value: (...reason: unknown[]) => {
          Reflect.apply(this.fail, this, isADenial(reason.at(0)) ? [{ message: DENIED }, ...reason.slice(1)] : reason);
        },
      },
    });
    Strategy.prototype.authenticate.call(attempt, request, options);
  }

  override currentUrl(request: Request): URL {
    if (this.callbackAddress === undefined) {
      return super.currentUrl(request);
    }
    const address = new URL(this.callbackAddress);
    // The query of the request with its mark: the setter takes one mark away,
    // and writes a fragment mark of the request as a part of the query.
    const mark = request.originalUrl.indexOf('?');
    address.search = mark === -1 ? '' : request.originalUrl.slice(mark);
    return address;
  }
}

// The callback address of a login: the path under EXTERNAL_URL, the address
// of Heimdall. Nothing when EXTERNAL_URL is not a plain http or https address
// (empty, no scheme, another scheme, a user name, a password, a query, a
// fragment): the
// login is then refused. The address never comes from a request.
export function callbackAddressOf(externalUrl: string, path: string): string | undefined {
  if (!isPlainWebAddress(externalUrl)) {
    return undefined;
  }
  const address = new URL(externalUrl);
  return `${address.origin}${withNoSlashAtTheEnd(address.pathname)}${path}`;
}

// The client is built from the addresses of the settings. It makes no
// discovery request.
export function loginClientOf(settings: LoginSettings): LoginClient {
  // The addresses that the client sends a request or the browser to.
  const destinations = {
    authorizationURL: settings.authorizationURL,
    profileURL: settings.profileURL,
    tokenURL: settings.tokenURL,
  };
  const addresses = Object.entries({ ...destinations, issuer: settings.issuer });
  for (const [setting, address] of addresses) {
    if (!isWebAddress(address)) {
      throw new Error(`The ${setting} of the ${settings.name} login is not an http or https address.`);
    }
  }
  if (settings.callbackURL !== undefined && !isPlainWebAddress(settings.callbackURL)) {
    throw new Error(`The callbackURL of the ${settings.name} login is not a plain http or https address: no query, no fragment, no user name and no password.`);
  }
  const timeLimit = settings.timeLimit ?? LOGIN_SERVER_TIME_LIMIT;
  // The library reads a limit of 0 as no limit.
  if (!Number.isFinite(timeLimit) || timeLimit <= 0) {
    throw new Error(`The time limit of the ${settings.name} login is not a number of seconds above 0.`);
  }
  const sizeLimit = settings.sizeLimit ?? LOGIN_ANSWER_SIZE_LIMIT;
  if (!Number.isSafeInteger(sizeLimit) || sizeLimit <= 0) {
    throw new Error(`The size limit of the ${settings.name} login is not a whole number of bytes above 0.`);
  }
  const config = new client.Configuration(
    {
      authorization_endpoint: settings.authorizationURL,
      issuer: settings.issuer,
      token_endpoint: settings.tokenURL,
    },
    settings.clientID,
    settings.clientSecret,
  );
  config.timeout = timeLimit;
  config[client.customFetch] = fetchWithASizeLimit(sizeLimit);
  // The library refuses a request to an address that is not https. A login
  // server with an http address is the choice of the administrator who gave
  // that address in a setting.
  if (Object.values(destinations).some(address => isHttp(address))) {
    client.allowInsecureRequests(config);
  }
  return {
    callbackAddress: settings.callbackURL,
    config,
    options: {
      ...(settings.callbackURL !== undefined && { callbackURL: settings.callbackURL }),
      config,
      name: settings.name,
      scope: settings.scope,
      // The library keeps the state of a login in the session. Its own key is
      // the host of the login server, which two logins can share.
      sessionKey: `the state of the ${settings.name} login`,
    },
    readProfile: tokens => profileOf(config, settings, tokens),
    refusal: settings.callbackURL === undefined
      ? new InternalServerErrorException(`The ${settings.name} login needs the setting EXTERNAL_URL: the http or https address of Heimdall, with no query and no fragment.`)
      : undefined,
  };
}

// The answer of the profile address. A failure of the request has text of
// the login server or of the token in its message (a token with a line break
// is refused with the token in the message), so the failure that the login
// ends with has a fixed text. The first failure is not kept as its cause: a
// log that writes an error with its cause would write that text.
async function answerOfTheProfileAddress(config: client.Configuration, settings: LoginSettings, accessToken: string) {
  try {
    return await client.fetchProtectedResource(config, accessToken, new URL(settings.profileURL), 'GET');
  } catch {
    throw noProfile(settings);
  }
}

// fetch, with the body of every answer read to its end before the library
// gets it. The library refuses some answers by their status and does not
// read their body; a body read here lets its connection go at once. The bytes
// are counted as they arrive, so an answer with no length in its headers is
// stopped too: above the limit the body is let go and the answer is an error.
function fetchWithASizeLimit(limit: number): client.CustomFetch {
  return async (address, options) => {
    const answer = await fetch(address, options);
    if (answer.body === null) {
      return answer;
    }
    const parts: Uint8Array[] = [];
    let read = 0;
    // A throw in the loop lets the stream go, and its connection with it.
    for await (const part of answer.body) {
      read += part.byteLength;
      if (read > limit) {
        // An error of the library's own class: the library passes it on as
        // it is, and gives every other error a text of its own.
        throw new client.ClientError(`The answer of the login server is larger than ${limit} bytes.`);
      }
      parts.push(part);
    }
    return new Response(Buffer.concat(parts), { headers: answer.headers, status: answer.status, statusText: answer.statusText });
  };
}

// The reason that the library gives for a denied login: the values of the
// callback, which have the error of the login server among them.
function isADenial(reason: unknown): boolean {
  // An object for every value, also for no reason at all.
  return 'error' in new Object(reason);
}

function isHttp(address: string): boolean {
  return protocolOf(address) === 'http:';
}

// An http or https address with no query, no fragment, no user name and no
// password: the form of an address of Heimdall. The text is asked for the
// mark of a query and of a fragment, not the parts of the address: a mark
// with nothing after it gives an empty part, and such an address is not the
// one that a login server compares.
function isPlainWebAddress(address: string): boolean {
  if (!isWebAddress(address) || address.includes('?') || address.includes('#')) {
    return false;
  }
  const parts = new URL(address);
  return parts.username === '' && parts.password === '';
}

function isWebAddress(address: string): boolean {
  return isHttp(address) || protocolOf(address) === 'https:';
}

// The JSON value of an answer, and nothing for an answer that is not JSON.
async function jsonOf(answer: Response): Promise<unknown> {
  try {
    return await answer.json();
  } catch {
    // Not JSON: the function gives nothing, which no caller reads as a profile.
  }
}

function noProfile(settings: LoginSettings): BadGatewayException {
  return new BadGatewayException(`The login server of the ${settings.name} login gave no profile that Heimdall can read.`);
}

async function profileOf(config: client.Configuration, settings: LoginSettings, tokens: TokenEndpointResponse) {
  // The library makes the type lowercase, and accepts a DPoP token too.
  // Heimdall sends the token as a bearer token, so another type is refused.
  if (tokens.token_type !== 'bearer') {
    throw new BadGatewayException(`The login server of the ${settings.name} login gave a token that is not a bearer token.`);
  }
  const answer = await answerOfTheProfileAddress(config, settings, tokens.access_token);
  const profile = answer.ok ? await jsonOf(answer) : undefined;
  if (typeof profile !== 'object' || profile === null || Array.isArray(profile)) {
    throw noProfile(settings);
  }
  return Object.fromEntries(Object.entries(profile));
}

// The protocol of an address, and nothing for text that is not an address.
function protocolOf(address: string): string | undefined {
  return URL.canParse(address) ? new URL(address).protocol : undefined;
}
