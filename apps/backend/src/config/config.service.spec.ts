import * as dotenv from 'dotenv';
import mock from 'mock-fs';
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import AppConfig from '../../config/app_config';
import {
  DATABASE_URL_MOCK_ENV,
  ENV_MOCK_FILE,
  SIMPLE_ENV_MOCK_FILE
} from '../../test/constants/env-test.constant';
import {ConfigService} from './config.service';

// If you run the test without --silent , you need to add console.log() before you mock out the file system in the beforeAll() or it'll throw an error (this is a documented bug which can be found at https://github.com/tschaub/mock-fs/issues/234). If you run the test with --silent (which we do by default), you don't need the log statement.
describe('Config Service', () => {
  beforeAll(async () => {
    // eslint-disable-next-line no-console
    console.log();
    // Used as an empty file system
    mock({
      // No files created (.env file does not exist yet), but pull through node_modules so the testing framework can run
      node_modules: mock.load('node_modules')
    });
  });

  afterAll(() => {
    // Restore the fs binding to the real file system
    mock.restore();
  });

  describe('Tests the get function when .env file does not exist', () => {
    it('should return undefined because env variable does not exist', () => {
      const configService = new ConfigService();
      expect(configService.get('DATABASE_NAME')).toBe(undefined);
    });

    it('should print to the console about how it was unable to read .env file', () => {
      const consoleSpy = vi.spyOn(console, 'log');
      // Used to make sure logs are outputted
      new ConfigService();
      expect(consoleSpy).toHaveBeenCalledWith(
        'Unable to read configuration file `.env`!'
      );
      expect(consoleSpy).toHaveBeenCalledWith(
        'Falling back to environment or undefined values!'
      );
    });
  });

  describe('Tests the get function when .env file does exist', () => {
    beforeAll(() => {
      // Mock .env file
      mock({
        '.env': ENV_MOCK_FILE
      });
    });

    it('should return the correct database name', () => {
      const configService = new ConfigService();
      expect(configService.get('PORT')).toEqual('8000');
      expect(configService.get('DATABASE_HOST')).toEqual('localhost');
      expect(configService.get('DATABASE_PORT')).toEqual('5432');
      expect(configService.get('DATABASE_USERNAME')).toEqual('postgres');
      expect(configService.get('DATABASE_PASSWORD')).toEqual('postgres');
      expect(configService.get('DATABASE_NAME')).toEqual(
        'heimdallts_vitest_testing_service_db'
      );
      expect(configService.get('JWT_SECRET')).toEqual('abc123');
      expect(configService.get('NODE_ENV')).toEqual('test');
    });

    it('should return undefined because env variable does not exist', () => {
      const configService = new ConfigService();
      expect(configService.get('INVALID_VARIABLE')).toBe(undefined);
    });
  });

  describe('Tests the get function when environment file is sourced externally', () => {
    beforeAll(() => {
      // Mock .env file
      mock({
        '.env-loaded-externally': SIMPLE_ENV_MOCK_FILE
      });
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      dotenv.config({path: '.env-loaded-externally'});
    });

    it('should return the correct database port', () => {
      const configService = new ConfigService();
      expect(configService.get('PORT')).toEqual('8001');
    });

    it('should return undefined because env variable does not exist', () => {
      const configService = new ConfigService();
      expect(configService.get('INVALID_VARIABLE')).toBe(undefined);
    });
  });

  describe('When using DATABASE_URL', () => {
    beforeAll(() => {
      mock({
        '.env': DATABASE_URL_MOCK_ENV
      });
    });

    it('should correctly parse DATABASE_URL into its components', () => {
      const configService = new ConfigService();
      expect(configService.get('DATABASE_HOST')).toEqual(
        'ec2-00-000-11-123.compute-1.amazonaws.com'
      );
      expect(configService.get('DATABASE_PORT')).toEqual('5432');
      expect(configService.get('DATABASE_USERNAME')).toEqual(
        'abcdefghijk123456'
      );
      expect(configService.get('DATABASE_PASSWORD')).toEqual(
        '000011112222333344455556666777778889999aaaabbbbccccddddeeeffff'
      );
      expect(configService.get('DATABASE_NAME')).toEqual('database01');
    });
  });

  describe('Upload limits', () => {
    beforeAll(() => {
      mock({ '.env': '' });
    });

    it.each([undefined, ' '.repeat(3)])(
      'defaults to 50 MiB for an unset or blank value (%j)',
      (value) => {
        vi.stubEnv('MAX_FILE_UPLOAD_SIZE', value);
        expect(new ConfigService().getMaxFileUploadSizeBytes()).toBe(52_428_800);
      },
    );

    it('converts fractional MiB to bytes and trims whitespace', () => {
      vi.stubEnv('MAX_FILE_UPLOAD_SIZE', ' 0.5 ');
      expect(new ConfigService().getMaxFileUploadSizeBytes()).toBe(524_288);
    });

    it('disables the file-size cap for explicit zero', () => {
      vi.stubEnv('MAX_FILE_UPLOAD_SIZE', '0');
      expect(new ConfigService().getMaxFileUploadSizeBytes()).toBe(Infinity);
    });

    it.each([
      '50MB',
      'Infinity',
      '-1',
      '1e-400',
      '0.0000001',
      '8589934592',
    ])('rejects invalid or unsafe sizes (%j)', (value) => {
      vi.stubEnv('MAX_FILE_UPLOAD_SIZE', value);
      expect(() => new ConfigService().getMaxFileUploadSizeBytes()).toThrow(
        'MAX_FILE_UPLOAD_SIZE must be 0 (unlimited) or a positive MiB value yielding a safe integer byte count',
      );
    });

    it.each([
      [undefined, 1_048_576],
      [' '.repeat(3), 1_048_576],
      [' 0.5 ', 524_288],
      ['0', Infinity],
    ])('converts MAX_UPLOAD_FIELD_SIZE=%j to %i bytes', (value, bytes) => {
      vi.stubEnv('MAX_UPLOAD_FIELD_SIZE', value);
      expect(new ConfigService().getMaxUploadFieldSizeBytes()).toBe(bytes);
    });

    it.each([undefined, ' '.repeat(3)])(
      'defaults to 100 for an unset or blank value (%j)',
      (value) => {
        vi.stubEnv('MAX_FILES_PER_UPLOAD', value);
        expect(new ConfigService().getMaxFilesPerUpload()).toBe(100);
      },
    );

    it('accepts a positive integer count and trims whitespace', () => {
      vi.stubEnv('MAX_FILES_PER_UPLOAD', ' 25 ');
      expect(new ConfigService().getMaxFilesPerUpload()).toBe(25);
    });

    it('disables the file-count cap for explicit zero', () => {
      vi.stubEnv('MAX_FILES_PER_UPLOAD', '0');
      expect(new ConfigService().getMaxFilesPerUpload()).toBe(Infinity);
    });

    it.each([
      '5files',
      '1.5',
      '-1',
      '1e-400',
      'Infinity',
      '9007199254740992',
    ])('rejects invalid or unsafe counts (%j)', (value) => {
      vi.stubEnv('MAX_FILES_PER_UPLOAD', value);
      expect(() => new ConfigService().getMaxFilesPerUpload()).toThrow(
        'MAX_FILES_PER_UPLOAD must be 0 (unlimited) or a positive safe integer',
      );
    });
  });

  describe('Tests for thrown errors', () => {
    it('should throw an EACCES error', () => {
      expect.assertions(1);
      mock({
        '.env': mock.file({
          content: 'DATABASE_NAME=heimdallts_vitest_testing_service_db',
          mode: 0o000 // Set file system permissions to none
        })
      });
      expect(() => new ConfigService()).toThrowError(
        "EACCES, permission denied '.env'"
      );
    });

    it('should throw an error in the get function', () => {
      mock({
        '.env': ENV_MOCK_FILE
      });
      const configService = new ConfigService();
      vi.spyOn(configService, 'get').mockImplementationOnce(() => {
        throw new Error('Test error');
      });
      expect(() => configService.get('DATABASE_NAME')).toThrowError();
    });
  });

  describe('Set', () => {
    it('should set a key value', () => {
      const configService = new ConfigService();
      configService.set('test', 'value');
      expect(configService.get('test')).toBe('value');
    });
  });

  describe('Registration policy', () => {
    it.each([
      [undefined, true, true],
      ['', true, true],
      ['FaLsE', true, true],
      ['TRUE', false, false],
      ['LoCaL', false, true],
      ['SSO', true, false],
      ['local,sso', false, false],
      ['sSo,LOCAL', false, false],
      ['local,local', false, true],
    ] as const)(
      'handles REGISTRATION_DISABLED=%s',
      (value, localAllowed, ssoAllowed) => {
        vi.stubEnv('REGISTRATION_DISABLED', undefined);
        const setting = value === undefined ? '' : `REGISTRATION_DISABLED=${value}`;
        mock({ '.env': setting });
        const configService = new ConfigService();

        expect(configService.isRegistrationAllowed()).toBe(localAllowed);
        expect(configService.isRegistrationAllowed('local')).toBe(localAllowed);
        expect(configService.isRegistrationAllowed('sso')).toBe(ssoAllowed);
      },
    );

    it.each([
      ['', false],
      ['local', true],
    ] as const)(
      'applies the environment override %j to .env',
      (value, ssoAllowed) => {
        mock({ '.env': 'REGISTRATION_DISABLED=true' });
        vi.stubEnv('REGISTRATION_DISABLED', value);
        const configService = new ConfigService();

        expect(configService.isRegistrationAllowed('local')).toBe(false);
        expect(configService.isRegistrationAllowed('sso')).toBe(ssoAllowed);
      },
    );

    it.each([
      ' ',
      'local ',
      'local, sso',
      'locel',
      'local,',
      'local,,sso',
      'false,sso',
      'true,local',
    ])('rejects REGISTRATION_DISABLED=%j when loading .env', (value) => {
      vi.stubEnv('REGISTRATION_DISABLED', undefined);
      mock({ '.env': `REGISTRATION_DISABLED="${value}"` });

      expect(() => new AppConfig()).toThrow(
        'Invalid REGISTRATION_DISABLED value',
      );
    });
  });
});
