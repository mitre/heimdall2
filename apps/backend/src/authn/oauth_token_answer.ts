// A guard for the token request of an OAuth login strategy.
//
// The login libraries (passport-oauth2 and @govtechsg/passport-openidconnect)
// exchange the code for a token with the oauth library. That library reads
// the token answer of the login server with no check of what it is: for the
// JSON value null it reads a field of null inside a network callback, which
// is an uncaught exception, and the process of the service ends. A token
// answer is a JSON object (RFC 6749, section 5.1).
//
// The login libraries also read the values inside a token answer with no
// check of their kind: the Okta and OIDC library splits the ID token and reads
// its claims, and a strategy that puts the access token into a header gives
// Node a text that Node refuses with an exception. Each of these is an
// uncaught exception in the same network callback.
//
// Both login libraries give their OAuth client to subclasses as the member
// _oauth2. The guard wraps the request function of that client, for the
// token request only. A strategy calls it one time, in its constructor.
import { parse } from 'node:querystring';

type RequestCallback = (error: unknown, data?: unknown, response?: unknown) => void;

// The oauth library makes one request with POST: the token request.
const TOKEN_REQUEST_METHOD = 'POST';

// An access token is visible ASCII text: the characters from the space to
// the tilde (RFC 6749, appendix A.12). Such a text is safe in an HTTP header.
const FIRST_VISIBLE_ASCII = ' ';
const LAST_VISIBLE_ASCII = '~';

const NO_GUARD = 'This login strategy has no OAuth client with a request function, so its token request cannot be guarded.';

// The token request of the strategy gets two checks:
// - A successful answer that is not a usable token answer is given to the
//   login library as a failed request, so the library takes its error path:
//   JSON that is not a JSON object; an access token that is not visible ASCII
//   text; an ID token that is not text with a JSON object as its second
//   part. A usable answer, as JSON or form-encoded, is not touched.
// - When reportFailedAnswer is given, a failed answer is passed on with its
//   status and with no body, and the status is reported. This is for a login
//   library that writes the body of a failed answer to the console.
export function guardTokenRequestsOf(strategy: object, reportFailedAnswer?: (statusCode: number) => void): void {
  const client: unknown = Reflect.get(strategy, '_oauth2');
  if (typeof client !== 'object' || client === null) {
    throw new TypeError(NO_GUARD);
  }
  const request: unknown = Reflect.get(client, '_request');
  if (typeof request !== 'function') {
    throw new TypeError(NO_GUARD);
  }
  const isGuarded = Reflect.set(
    client,
    '_request',
    (method: unknown, url: unknown, headers: unknown, body: unknown, accessToken: unknown, callback: RequestCallback): unknown =>
      Reflect.apply(request, client, [
        method,
        url,
        headers,
        body,
        accessToken,
        method === TOKEN_REQUEST_METHOD ? checked(callback, reportFailedAnswer) : callback,
      ]),
  );
  // A client that cannot be changed keeps its own request function.
  if (!isGuarded) {
    throw new Error(NO_GUARD);
  }
}

function checked(callback: RequestCallback, reportFailedAnswer?: (statusCode: number) => void): RequestCallback {
  return (error, data, response) => {
    if (error !== null && error !== undefined) {
      callback(reportFailedAnswer === undefined ? error : withoutBody(error, reportFailedAnswer), data, response);
      return;
    }
    const fault = faultOf(data);
    if (fault !== undefined) {
      callback(new Error(fault));
      return;
    }
    callback(error, data, response);
  };
}

// What is wrong with a successful token answer, or undefined for an answer
// that the login library can read.
function faultOf(data: unknown): string | undefined {
  if (typeof data !== 'string') {
    return undefined;
  }
  const answer = read(data);
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    return 'The token answer of the login server is not a JSON object.';
  }
  if (('access_token' in answer && !isVisibleAscii(answer.access_token))
    || ('id_token' in answer && !isTokenWithAnObject(answer.id_token))) {
    return 'The token answer of the login server has a value of the wrong kind in it.';
  }
  return undefined;
}

// A signed token as the Okta and OIDC library reads it: text in parts with a
// dot between them, where the second part is a JSON object in base64.
function isTokenWithAnObject(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const [, claims] = value.split('.', 2);
  try {
    // A token with no second part, and a second part that is not JSON in
    // base64, both end in the catch.
    const decoded: unknown = JSON.parse(Buffer.from(claims, 'base64').toString());
    return typeof decoded === 'object' && decoded !== null && !Array.isArray(decoded);
  } catch {
    // Not a token with a JSON value in it.
  }
  return false;
}

function isVisibleAscii(value: unknown): boolean {
  return typeof value === 'string' && value !== ''
    && [...value].every(character => character >= FIRST_VISIBLE_ASCII && character <= LAST_VISIBLE_ASCII);
}

// The token answer as the oauth library reads it: JSON, and when it is not
// JSON, a form-encoded body. A name that a form-encoded body gives two times
// has a list as its value.
function read(data: string): unknown {
  try {
    const answer: unknown = JSON.parse(data);
    return answer;
  } catch {
    return parse(data);
  }
}

// The failure of a request as the oauth library gives it: an object with the
// status and the body of the answer, or an Error when no answer came.
// The caller gives a value that is not null and not undefined.
function withoutBody(error: NonNullable<unknown>, reportFailedAnswer: (statusCode: number) => void): unknown {
  const statusCode: unknown = typeof error === 'object' ? Reflect.get(error, 'statusCode') : undefined;
  if (typeof statusCode !== 'number') {
    return error;
  }
  reportFailedAnswer(statusCode);
  return { statusCode };
}
