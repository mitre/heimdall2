import { randomBytes } from 'node:crypto';

// The secret that signs the session cookie of the backend. It is its own key
// with one purpose (NIST SP 800-57 Part 1, section 5.2): it is not JWT_SECRET
// and is not derived from it. heimdall-ctl setup and the setup scripts
// generate it.

// HMAC-SHA256 signs the cookie. The express-session documentation asks for a
// secret of at least 32 bytes of entropy.
export const SESSION_SECRET_MINIMUM_BYTES = 32;

// The size of the key for one process when SESSION_SECRET is not set.
const RANDOM_KEY_BYTES = 64;

const HOW_TO_SET = 'Run heimdall-ctl setup, or set SESSION_SECRET to 64 random bytes in hex.';

export type SessionSecret = {
  secret: string;
  // A text for the log of the backend, when the secret is a key for this
  // process only. It has no part of the key in it.
  warning?: string;
};

type Settings = { get: (key: string) => string | undefined };

export function sessionSecretOf(settings: Settings): SessionSecret {
  const configured = settings.get('SESSION_SECRET');
  if (configured === undefined || configured === '') {
    return {
      secret: randomBytes(RANDOM_KEY_BYTES).toString('hex'),
      warning: 'SESSION_SECRET is not set. Heimdall signs the session cookie with a random key that only this process knows,'
        + ' so a login in progress fails when the backend restarts or when the login continues on another replica. '
        + HOW_TO_SET,
    };
  }
  if (Buffer.byteLength(configured) < SESSION_SECRET_MINIMUM_BYTES) {
    // The message has no part of the value: it goes to the log.
    throw new Error(`SESSION_SECRET is shorter than ${SESSION_SECRET_MINIMUM_BYTES} bytes. ${HOW_TO_SET}`);
  }
  return { secret: configured };
}
