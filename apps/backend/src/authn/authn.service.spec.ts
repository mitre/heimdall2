import { Writable } from 'node:stream';
import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hashSync } from 'bcryptjs';
import { sign as signedWith } from 'jsonwebtoken';
import moment from 'moment';
import { afterEach, describe, expect, it, vi } from 'vitest';
import winston from 'winston';
import { ApiKeyService } from '../apikeys/apikey.service';
import { ConfigService } from '../config/config.service';
import { UsersService } from '../users/users.service';
import { AuthnService } from './authn.service';

const FAULT = new Error('The database of this spec has a fault.');
// What the user store ends a lookup with when it has no such user.
const NO_SUCH_USER = new NotFoundException('User with given id not found');

// A write to a database takes time.
function aMoment(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
}

// The service with a user store that has one user, whose names are Old Name.
function serviceWithOneUser() {
  const user = Object.assign(Object.create(null), { email: 'ada@example.com', firstName: 'Old', lastName: 'Name', save: vi.fn() });
  const usersService: UsersService = Object.create(UsersService.prototype);
  const findByEmail = vi.spyOn(usersService, 'findByEmail').mockResolvedValue(user);
  const create = vi.spyOn(usersService, 'create').mockResolvedValue(user);
  const updateLoginMetadata = vi.spyOn(usersService, 'updateLoginMetadata').mockResolvedValue();
  const service = new AuthnService(
    Object.create(ApiKeyService.prototype),
    Object.create(ConfigService.prototype),
    usersService,
    Object.create(JwtService.prototype),
  );
  return { create, findByEmail, service, updateLoginMetadata, user };
}

// 128 random bytes as hex text.
const RANDOM_PASSWORD = /^[\da-f]{256}$/v;

describe('The user of a login through another service', () => {
  it('gets the names of the account, and the login is counted, before the login goes on', async () => {
    const { service, updateLoginMetadata, user } = serviceWithOneUser();
    const done: string[] = [];
    user.save.mockImplementation(async () => {
      await aMoment();
      done.push('names saved');
    });
    updateLoginMetadata.mockImplementation(async () => {
      await aMoment();
      done.push('login counted');
    });

    const given = await service.validateOrCreateUser('ada@example.com', 'Ada', 'Lovelace', 'gitlab');

    expect(given).toBe(user);
    expect(user).toMatchObject({ firstName: 'Ada', lastName: 'Lovelace' });
    expect(done).toEqual(['names saved', 'login counted']);
  });

  it.each([
    ['first name', 'Ada', 'Name'],
    ['last name', 'Old', 'Lovelace'],
  ])('saves the names when only the %s has changed', async (_label, firstName, lastName) => {
    const { service, user } = serviceWithOneUser();

    await service.validateOrCreateUser('ada@example.com', firstName, lastName, 'gitlab');

    expect(user.save).toHaveBeenCalledTimes(1);
    expect(user).toMatchObject({ firstName, lastName });
  });

  it('does not save the names when they are the same', async () => {
    const { service, updateLoginMetadata, user } = serviceWithOneUser();

    await service.validateOrCreateUser('ada@example.com', 'Old', 'Name', 'gitlab');

    expect(user.save).not.toHaveBeenCalled();
    expect(updateLoginMetadata.mock.calls).toEqual([[user]]);
  });

  // With no wait, a fault of a write is a rejected promise that nothing
  // handles, and Node ends the process.
  it('ends with the fault when the names cannot be saved', async () => {
    const { service, user } = serviceWithOneUser();
    user.save.mockRejectedValue(FAULT);

    await expect(service.validateOrCreateUser('ada@example.com', 'Ada', 'Lovelace', 'gitlab')).rejects.toBe(FAULT);
  });

  it('asks the user store for the user of the email of the account', async () => {
    const { findByEmail, service } = serviceWithOneUser();

    await service.validateOrCreateUser('grace@example.com', 'Old', 'Name', 'gitlab');

    expect(findByEmail.mock.calls).toEqual([['grace@example.com']]);
  });

  // The new user is looked up after it is stored, not while it is stored.
  it('looks the new user up after the user store has made it', async () => {
    const { create, findByEmail, service, user } = serviceWithOneUser();
    const done: string[] = [];
    findByEmail.mockReset()
      .mockRejectedValueOnce(NO_SUCH_USER)
      .mockImplementation(() => {
        done.push('looked up');
        return Promise.resolve(user);
      });
    create.mockImplementation(async () => {
      await aMoment();
      done.push('made');
      return user;
    });

    await service.validateOrCreateUser('ada@example.com', 'Old', 'Name', 'gitlab');

    expect(done).toEqual(['made', 'looked up']);
  });

  it('ends with the fault, and looks nothing up again, when the new user cannot be made', async () => {
    const { create, findByEmail, service, updateLoginMetadata } = serviceWithOneUser();
    findByEmail.mockReset().mockRejectedValueOnce(NO_SUCH_USER);
    create.mockRejectedValue(FAULT);

    await expect(service.validateOrCreateUser('ada@example.com', 'Old', 'Name', 'gitlab')).rejects.toBe(FAULT);
    expect(findByEmail).toHaveBeenCalledTimes(1);
    expect(updateLoginMetadata).not.toHaveBeenCalled();
  });

  // A lookup that fails is not a lookup that finds no user: a database with a
  // fault must not make the service try to store a new account.
  it('ends with the fault, and makes no user, when the lookup of the user fails with another error than "no such user"', async () => {
    const { create, findByEmail, service, updateLoginMetadata } = serviceWithOneUser();
    findByEmail.mockReset().mockRejectedValueOnce(FAULT);

    await expect(service.validateOrCreateUser('ada@example.com', 'Old', 'Name', 'gitlab')).rejects.toBe(FAULT);
    expect(create).not.toHaveBeenCalled();
    expect(findByEmail).toHaveBeenCalledTimes(1);
    expect(updateLoginMetadata).not.toHaveBeenCalled();
  });

  // The first login of an account: the user store has no user of the email.
  it('makes a user for an email that the user store does not have, with a random password that nobody knows', async () => {
    const { create, findByEmail, service, updateLoginMetadata, user } = serviceWithOneUser();
    findByEmail.mockReset().mockRejectedValueOnce(NO_SUCH_USER).mockResolvedValue(user);

    await expect(service.validateOrCreateUser('ada@example.com', 'Old', 'Name', 'gitlab')).resolves.toBe(user);

    expect(create.mock.calls).toEqual([[{
      creationMethod: 'gitlab',
      email: 'ada@example.com',
      firstName: 'Old',
      lastName: 'Name',
      organization: '',
      password: expect.stringMatching(RANDOM_PASSWORD),
      passwordConfirmation: create.mock.calls.at(0)?.at(0)?.password,
      role: 'user',
      title: '',
    }]]);
    expect(findByEmail.mock.calls).toEqual([['ada@example.com'], ['ada@example.com']]);
    expect(updateLoginMetadata.mock.calls).toEqual([[user]]);
  });

  it('gives each new user another password', async () => {
    const { create, findByEmail, service, user } = serviceWithOneUser();
    findByEmail.mockReset()
      .mockRejectedValueOnce(NO_SUCH_USER).mockResolvedValueOnce(user)
      .mockRejectedValueOnce(NO_SUCH_USER).mockResolvedValueOnce(user);

    await service.validateOrCreateUser('ada@example.com', 'Old', 'Name', 'gitlab');
    await service.validateOrCreateUser('grace@example.com', 'Old', 'Name', 'gitlab');

    const passwords = create.mock.calls.map(([newUser]) => newUser.password);
    expect(new Set(passwords).size).toBe(2);
    // Each new user is looked up again by its own email.
    expect(findByEmail.mock.calls).toEqual([['ada@example.com'], ['ada@example.com'], ['grace@example.com'], ['grace@example.com']]);
    expect(create.mock.calls.map(([newUser]) => newUser.email)).toEqual(['ada@example.com', 'grace@example.com']);
  });

  it('ends with the fault when the login cannot be counted', async () => {
    const { service, updateLoginMetadata } = serviceWithOneUser();
    updateLoginMetadata.mockRejectedValue(FAULT);

    await expect(service.validateOrCreateUser('ada@example.com', 'Old', 'Name', 'gitlab')).rejects.toBe(FAULT);
  });
});

// The service for login(): a user store with one user, and a JWT service
// that records when it signs. With nothing given, the user has no JWT secret
// yet (a first login) and the application has no setting.
function serviceForATokenOfAFirstLogin({ jwtSecret, settings = {} }: { jwtSecret?: string; settings?: Record<string, string> } = {}) {
  const done: string[] = [];
  const user = Object.assign(Object.create(null), { id: 'the-user', jwtSecret });
  const usersService: UsersService = Object.create(UsersService.prototype);
  const findById = vi.spyOn(usersService, 'findById').mockResolvedValue(user);
  const updateUserSecret = vi.spyOn(usersService, 'updateUserSecret').mockImplementation(async (target) => {
    await aMoment();
    target.jwtSecret = 'the-new-secret';
    done.push('secret saved');
  });
  const configService: ConfigService = Object.create(ConfigService.prototype);
  const settingsByName = new Map(Object.entries(settings));
  vi.spyOn(configService, 'get').mockImplementation(name => settingsByName.get(name));
  const jwtService: JwtService = Object.create(JwtService.prototype);
  const sign = vi.spyOn(jwtService, 'sign').mockImplementation(() => {
    done.push('token signed');
    return 'the-token';
  });
  const service = new AuthnService(Object.create(ApiKeyService.prototype), configService, usersService, jwtService);
  return { done, findById, service, sign, updateUserSecret };
}

const A_USER = { email: 'ada@example.com', forcePasswordChange: false, id: 'the-user', role: 'user' };

describe('The token of a login', () => {
  it('is signed after the new secret of the user is saved', async () => {
    const { done, service } = serviceForATokenOfAFirstLogin();

    await expect(service.login(A_USER)).resolves.toEqual({ accessToken: 'the-token', userID: 'the-user' });
    expect(done).toEqual(['secret saved', 'token signed']);
  });

  it.each([
    ['a user', A_USER],
    ['an administrator who must change the password', { email: 'grace@example.com', forcePasswordChange: true, id: 'the-user', role: 'admin' }],
  ])('carries the email, the id, the role and the password-change flag of %s', async (_label, user) => {
    const { service, sign } = serviceForATokenOfAFirstLogin();

    await service.login(user);

    expect(sign.mock.calls.map(([payload]) => payload)).toEqual([
      { email: user.email, forcePasswordChange: user.forcePasswordChange, role: user.role, sub: 'the-user' },
    ]);
  });

  // An administrator, and a user who must change the password, get a token
  // for 10 minutes. It has the same key.
  it('is signed for 10 minutes for an administrator, with the key of that user', async () => {
    const { findById, service, sign } = serviceForATokenOfAFirstLogin({ jwtSecret: 'the-secret-of-the-administrator', settings: { JWT_SECRET: 'the-jwt-secret/' } });

    const answer = await service.login({ email: 'grace@example.com', forcePasswordChange: false, id: 'the-administrator', role: 'admin' });

    expect(answer).toEqual({ accessToken: 'the-token', userID: 'the-administrator' });

    expect(findById.mock.calls).toEqual([['the-administrator']]);
    expect(sign.mock.calls).toEqual([[
      { email: 'grace@example.com', forcePasswordChange: false, role: 'admin', sub: 'the-administrator' },
      { expiresIn: '600s', secret: 'the-jwt-secret/the-secret-of-the-administrator' },
    ]]);
  });

  it('asks the user store for the user of the login, by the id', async () => {
    const { findById, service } = serviceForATokenOfAFirstLogin();

    await service.login({ ...A_USER, id: 'another-user' });

    expect(findById.mock.calls).toEqual([['another-user']]);
  });

  // The key of a token is JWT_SECRET with the secret of the user after it. A
  // token that is signed with the secret from before the save cannot be
  // checked afterwards.
  it('is signed with the new secret of the user, after JWT_SECRET', async () => {
    const { service, sign } = serviceForATokenOfAFirstLogin({ settings: { JWT_SECRET: 'the-jwt-secret/' } });

    await service.login(A_USER);

    expect(sign.mock.calls.map(([, options]) => options)).toEqual([{ secret: 'the-jwt-secret/the-new-secret' }]);
  });

  // With no wait, a fault of the save is a rejected promise that nothing
  // handles, and Node ends the process; the token is signed with a secret
  // that the database does not have.
  it('is not signed, and the login ends with the fault, when the new secret cannot be saved', async () => {
    const { service, sign, updateUserSecret } = serviceForATokenOfAFirstLogin();
    updateUserSecret.mockRejectedValue(FAULT);

    await expect(service.login(A_USER)).rejects.toBe(FAULT);
    expect(sign).not.toHaveBeenCalled();
  });

  it.each([
    ['no setting', {}],
    ['ONE_SESSION_PER_USER=false', { ONE_SESSION_PER_USER: 'false' }],
  ])('keeps the secret of a user who has one, with %s', async (_label, settings) => {
    const { done, service, sign, updateUserSecret } = serviceForATokenOfAFirstLogin({
      jwtSecret: 'the-secret-of-the-user',
      settings: { ...settings, JWT_SECRET: 'the-jwt-secret/' },
    });

    await expect(service.login(A_USER)).resolves.toEqual({ accessToken: 'the-token', userID: 'the-user' });
    expect(updateUserSecret).not.toHaveBeenCalled();
    expect(done).toEqual(['token signed']);
    expect(sign.mock.calls.map(([, options]) => options)).toEqual([{ secret: 'the-jwt-secret/the-secret-of-the-user' }]);
  });

  // A new secret ends the tokens of the user's other sessions.
  it.each(['true', 'TRUE'])('gives a user who has a secret a new one when ONE_SESSION_PER_USER is %s', async (value) => {
    const { done, service, sign } = serviceForATokenOfAFirstLogin({
      jwtSecret: 'the-secret-of-the-user',
      settings: { JWT_SECRET: 'the-jwt-secret/', ONE_SESSION_PER_USER: value },
    });

    await service.login(A_USER);

    expect(done).toEqual(['secret saved', 'token signed']);
    expect(sign.mock.calls.map(([, options]) => options)).toEqual([{ secret: 'the-jwt-secret/the-new-secret' }]);
  });
});

// Values of this spec only: no account and no installation has them.
const API_KEY_SECRET = 'the-api-key-secret-of-this-spec';
const PASSWORD = 'the-password-of-this-spec';

// The service for a local login: a user store that has the user of the
// email, or has none.
function serviceForALocalLogin(found: 'a user' | 'no user' = 'a user') {
  const user = Object.assign(Object.create(null), { email: 'ada@example.com', encryptedPassword: hashSync(PASSWORD, 4) });
  const usersService: UsersService = Object.create(UsersService.prototype);
  const findByEmail = vi.spyOn(usersService, 'findByEmail');
  if (found === 'a user') {
    findByEmail.mockResolvedValue(user);
  } else {
    findByEmail.mockRejectedValue(new Error('The user store has no user with this email.'));
  }
  const updateLoginMetadata = vi.spyOn(usersService, 'updateLoginMetadata').mockResolvedValue();
  const service = new AuthnService(
    Object.create(ApiKeyService.prototype),
    Object.create(ConfigService.prototype),
    usersService,
    Object.create(JwtService.prototype),
  );
  return { findByEmail, service, updateLoginMetadata, user };
}

describe('A local login', () => {
  it('gives the user of the email when the password is right, after the login is counted', async () => {
    const { service, updateLoginMetadata, user } = serviceForALocalLogin();
    const done: string[] = [];
    updateLoginMetadata.mockImplementation(async () => {
      await aMoment();
      done.push('login counted');
    });

    await expect(service.validateUser('ada@example.com', PASSWORD)).resolves.toBe(user);
    expect(updateLoginMetadata.mock.calls).toEqual([[user]]);
    expect(done).toEqual(['login counted']);
  });

  it.each(['ada@example.com', 'grace@example.com'])('asks the user store for the user of the email that is given, %s', async (email) => {
    const { findByEmail, service } = serviceForALocalLogin();

    await service.validateUser(email, PASSWORD);

    expect(findByEmail.mock.calls).toEqual([[email]]);
  });

  // With no wait, a fault of the write is a rejected promise that nothing
  // handles, and Node ends the process.
  it('ends with the fault when the login cannot be counted', async () => {
    const { service, updateLoginMetadata } = serviceForALocalLogin();
    updateLoginMetadata.mockRejectedValue(FAULT);

    await expect(service.validateUser('ada@example.com', PASSWORD)).rejects.toBe(FAULT);
  });

  it('gives nothing, and counts no login, when the password is wrong', async () => {
    const { service, updateLoginMetadata } = serviceForALocalLogin();

    await expect(service.validateUser('ada@example.com', 'another-password')).resolves.toBeNull();
    expect(updateLoginMetadata).not.toHaveBeenCalled();
  });

  // The same answer as for a wrong password would tell nothing more, but the
  // text is what the login page shows.
  it('is refused, with a text that does not say which of the two is wrong, when the user store has no user of the email', async () => {
    const { findByEmail, service, updateLoginMetadata } = serviceForALocalLogin('no user');

    await expect(service.validateUser('nobody@example.com', PASSWORD)).rejects.toEqual(new UnauthorizedException('Incorrect Username or Password'));
    expect(findByEmail.mock.calls).toEqual([['nobody@example.com']]);
    expect(updateLoginMetadata).not.toHaveBeenCalled();
  });
});

const USER_OF_THE_KEY = Object.assign(Object.create(null), { email: 'ada@example.com' });
const GROUP_OF_THE_KEY = Object.assign(Object.create(null), { name: 'the group of the key' });

// An API key as the application makes one: a signed token with the id of
// the stored key in it. The store has the hash of the signature.
function apiKeyWith(payload: Record<string, string>, secret = API_KEY_SECRET) {
  const key = signedWith(payload, secret);
  return { hashOfTheSignature: hashSync(key.split('.', 3).at(2) ?? '', 4), key };
}

// The service for an API key: the store has one key of the given type with
// the given hash, or has none; API_KEY_SECRET is set, or is not.
function serviceForAnApiKey({ hashOfTheSignature = '', isSecretSet = true, type = 'user' }: { hashOfTheSignature?: string; isSecretSet?: boolean; type?: string } = {}) {
  const apiKeyService: ApiKeyService = Object.create(ApiKeyService.prototype);
  const stored = Object.assign(Object.create(null), { apiKey: hashOfTheSignature, group: GROUP_OF_THE_KEY, type, user: USER_OF_THE_KEY });
  const findById = vi.spyOn(apiKeyService, 'findById').mockResolvedValue(stored);
  const configService: ConfigService = Object.create(ConfigService.prototype);
  vi.spyOn(configService, 'get').mockImplementation(name => (name === 'API_KEY_SECRET' && isSecretSet ? API_KEY_SECRET : undefined));
  const service = new AuthnService(apiKeyService, configService, Object.create(UsersService.prototype), Object.create(JwtService.prototype));
  return { findById, service };
}

describe('An API key', () => {
  it.each([
    ['the user of a key of a user', 'user', USER_OF_THE_KEY],
    ['the group of a key of a group', 'group', GROUP_OF_THE_KEY],
    ['nothing for a key of another type', 'service', null],
  ])('gives %s', async (_label, type, owner) => {
    const { hashOfTheSignature, key } = apiKeyWith({ keyId: 'the-id-of-the-key' });
    const { findById, service } = serviceForAnApiKey({ hashOfTheSignature, type });

    await expect(service.validateApiKey(key)).resolves.toBe(owner);
    expect(findById.mock.calls).toEqual([['the-id-of-the-key']]);
  });

  it('gives nothing when the signature of the key is not the one that is stored', async () => {
    const { key } = apiKeyWith({ keyId: 'the-id-of-the-key' });
    const { hashOfTheSignature } = apiKeyWith({ keyId: 'the-id-of-another-key' });
    const { service } = serviceForAnApiKey({ hashOfTheSignature });

    await expect(service.validateApiKey(key)).resolves.toBeNull();
  });

  it('gives nothing, and does not ask the store, for a key with no id of a stored key in it', async () => {
    const { hashOfTheSignature, key } = apiKeyWith({ token: 'a-token-with-no-key-id' });
    const { findById, service } = serviceForAnApiKey({ hashOfTheSignature });

    await expect(service.validateApiKey(key)).resolves.toBeNull();
    expect(findById).not.toHaveBeenCalled();
  });

  it('gives nothing, and does not ask the store, for a key that another secret signed', async () => {
    const { hashOfTheSignature, key } = apiKeyWith({ keyId: 'the-id-of-the-key' }, 'the-secret-of-another-installation');
    const { findById, service } = serviceForAnApiKey({ hashOfTheSignature });

    await expect(service.validateApiKey(key)).resolves.toBeNull();
    expect(findById).not.toHaveBeenCalled();
  });

  it('gives nothing for text that is not a key', async () => {
    const { findById, service } = serviceForAnApiKey();

    await expect(service.validateApiKey('not a key')).resolves.toBeNull();
    expect(findById).not.toHaveBeenCalled();
  });

  it('gives nothing when the store does not have the key', async () => {
    const { hashOfTheSignature, key } = apiKeyWith({ keyId: 'the-id-of-a-deleted-key' });
    const { findById, service } = serviceForAnApiKey({ hashOfTheSignature });
    findById.mockRejectedValue(new Error('The store has no key with this id.'));

    await expect(service.validateApiKey(key)).resolves.toBeNull();
  });

  it('is refused, and the store is not asked, when API_KEY_SECRET is not set', async () => {
    const { hashOfTheSignature, key } = apiKeyWith({ keyId: 'the-id-of-the-key' });
    const { findById, service } = serviceForAnApiKey({ hashOfTheSignature, isSecretSet: false });

    await expect(service.validateApiKey(key)).rejects.toEqual(new ForbiddenException('API Keys have been disabled as the API-Key secret is not set'));
    expect(findById).not.toHaveBeenCalled();
  });
});

describe('The time of a session that the service writes to its log', () => {
  const NOW = Date.UTC(2026, 0, 2, 3, 4, 5);

  // The text of the log line for a session that ends the given time after NOW.
  function sessionLine(userId: string, milliseconds: number) {
    return { message: `New session for User<ID: ${userId}> expires at ${moment(NOW + milliseconds).format('MMM-DD-YYYY HH:mm:ss Z')}` };
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    ['60 seconds from now with no JWT_EXPIRE_TIME', {}, 60_000],
    ['the time of JWT_EXPIRE_TIME from now', { JWT_EXPIRE_TIME: '120s' }, 120_000],
    ['two days from now for a JWT_EXPIRE_TIME above two days, with no line on the console', { JWT_EXPIRE_TIME: '3d' }, 172_800_000],
  ])('is %s for a user', async (_label, settings, milliseconds) => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const { service } = serviceForATokenOfAFirstLogin({ jwtSecret: 'the-secret-of-the-user', settings });
    const info = vi.spyOn(service.logger, 'info').mockReturnValue(service.logger);
    const consoleLog = vi.spyOn(console, 'log');

    await service.login(A_USER);

    expect(info.mock.calls).toEqual([[sessionLine('the-user', milliseconds)]]);
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it.each([
    ['an administrator', { email: 'grace@example.com', forcePasswordChange: false, id: 'the-administrator', role: 'admin' }],
    ['a user who must change the password', { email: 'ada@example.com', forcePasswordChange: true, id: 'the-user', role: 'user' }],
  ])('is 10 minutes from now for %s, also with a longer JWT_EXPIRE_TIME', async (_label, user) => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const { service, sign } = serviceForATokenOfAFirstLogin({ jwtSecret: 'the-secret-of-the-user', settings: { JWT_EXPIRE_TIME: '1d', JWT_SECRET: 'the-jwt-secret/' } });
    const info = vi.spyOn(service.logger, 'info').mockReturnValue(service.logger);

    await service.login(user);

    expect(info.mock.calls).toEqual([[sessionLine(user.id, 600_000)]]);
    expect(sign.mock.calls.map(([, options]) => options)).toEqual([{ expiresIn: '600s', secret: 'the-jwt-secret/the-secret-of-the-user' }]);
  });
});

// A line of the log: 47 underscores, then the time as MMM-DD-YYYY HH:mm:ss Z
// in brackets, the name of the service and the message.
const LOG_LINE = /^_{47}\n\[[A-Z][a-z]{2}-\d{2}-\d{4} \d{2}:\d{2}:\d{2} [+\-]\d{2}:\d{2}\] \(Authn Service\): a message of this spec\n$/v;

describe('The log of the service', () => {
  it('goes to the console, and to nothing else', () => {
    const { service } = serviceWithOneUser();

    expect(service.logger.transports).toHaveLength(1);
    expect(service.logger.transports.at(0)).toBeInstanceOf(winston.transports.Console);
  });

  it('writes each message after a line of 47 underscores, with the time and the name of the service', async () => {
    const { service } = serviceWithOneUser();
    const written: string[] = [];
    const stream = new Writable({
      write(chunk: unknown, _encoding, done) {
        written.push(String(chunk));
        done();
      },
    });
    // The line ending is given: the default is that of the operating system.
    service.logger.add(new winston.transports.Stream({ eol: '\n', stream }));

    service.logger.info({ message: 'a message of this spec' });
    await vi.waitFor(() => {
      expect(written).toHaveLength(1);
    });

    expect(written.at(0)).toMatch(LOG_LINE);
  });
});

describe('The name of an account in two parts', () => {
  it.each([
    ['Ada King Lovelace', 'Ada', 'King Lovelace'],
    ['Ada Lovelace', 'Ada', 'Lovelace'],
    ['ada', 'ada', ''],
    ['', '', ''],
  ])('is, for "%s", the first word "%s" and the rest "%s"', (name, firstName, lastName) => {
    const { service } = serviceWithOneUser();

    expect(service.splitName(name)).toEqual({ firstName, lastName });
  });
});

// A user as the user store has one, with the hash of the given password.
function userWithThePassword(password: string) {
  return Object.assign(Object.create(null), { encryptedPassword: hashSync(password, 4) });
}

describe('The check of the current password before a change', () => {
  const WRONG = new ForbiddenException('Current password is incorrect');

  it('passes for the password of the user', async () => {
    const { service } = serviceWithOneUser();

    await expect(service.testPassword({ currentPassword: PASSWORD }, userWithThePassword(PASSWORD))).resolves.toBeUndefined();
  });

  it('is refused for another password', async () => {
    const { service } = serviceWithOneUser();

    await expect(service.testPassword({ currentPassword: 'another-password' }, userWithThePassword(PASSWORD))).rejects.toEqual(WRONG);
  });

  // No current password is read as an empty one, and as nothing else.
  it('reads no current password as an empty password', async () => {
    const { service } = serviceWithOneUser();

    await expect(service.testPassword({}, userWithThePassword(PASSWORD))).rejects.toEqual(WRONG);
    await expect(service.testPassword({}, userWithThePassword(''))).resolves.toBeUndefined();
  });

  it('is refused, with the same text, when the stored password cannot be compared', async () => {
    const { service } = serviceWithOneUser();
    const user = Object.assign(Object.create(null), { encryptedPassword: undefined });

    await expect(service.testPassword({ currentPassword: PASSWORD }, user)).rejects.toEqual(WRONG);
  });
});
