import type {Agent} from 'http';
import {Injectable, UnauthorizedException} from '@nestjs/common';
import {PassportStrategy} from '@nestjs/passport';
import {Strategy} from '@govtechsg/passport-openidconnect';
import winston from 'winston';
import {ConfigService} from '../config/config.service';
import {AuthnService} from './authn.service';
import { guardTokenRequestsOf } from './oauth_token_answer';

type Profile = {
  provider: string;
  id: string;
  displayName: string;
  // An account of the login server can have no email and no name.
  emails?: { value: string }[];
  name?: {
    familyName: string;
    givenName: string;
    middleName: string;
  };
};

@Injectable()
//eslint-disable-next-line @typescript-eslint/no-explicit-any -- Passport v11 changed their types and many 3rd party strategies are not compatible with the types despite actually still working just fine
export class OktaStrategy extends PassportStrategy(Strategy as any, 'okta') {
  private readonly line = '_______________________________________________\n';
  public loggingTimeFormat = 'MMM-DD-YYYY HH:mm:ss Z';
  public logger = winston.createLogger({
    transports: [new winston.transports.Console()],
    format: winston.format.combine(
      winston.format.timestamp({
        format: this.loggingTimeFormat
      }),
      winston.format.printf(
        (info) =>
          `${this.line}[${[info.timestamp]}] (Authn Service): ${info.message}`
      )
    )
  });

  constructor(
    private readonly authnService: AuthnService,
    private readonly configService: ConfigService,
    private readonly httpsAgent?: Agent
  ) {
    super(
      {
        issuer:
          configService.get('OKTA_ISSUER_URL') ||
          `https://${configService.get('OKTA_DOMAIN')}` ||
          'disabled',
        authorizationURL:
          configService.get('OKTA_AUTHORIZATION_URL') ||
          `https://${configService.get('OKTA_DOMAIN') || 'disabled'}/oauth2/v1/authorize`,
        tokenURL:
          configService.get('OKTA_TOKEN_URL') ||
          `https://${configService.get('OKTA_DOMAIN') || 'disabled'}/oauth2/v1/token`,
        userInfoURL:
          configService.get('OKTA_USER_INFO_URL') ||
          `https://${configService.get('OKTA_DOMAIN') || 'disabled'}/oauth2/v1/userinfo`,
        clientID: configService.get('OKTA_CLIENTID') || 'disabled',
        clientSecret: configService.get('OKTA_CLIENTSECRET') || 'disabled',
        callbackURL: `${configService.getExternalUrl()}/authn/okta_callback`,
        scope: ['openid', 'email', 'profile'],
        skipUserProfile: false,
        proxy:
          configService.get('OKTA_USE_HTTPS_PROXY') === 'true'
            ? true
            : undefined,
        agent: httpsAgent
      },
      // Okta has no concept of a 'verified' email - the account has to have an email address associated with it - which is why we can use the 3-arity function since we don't need access to the underlying JSON response
      async (
        _issuer: string,
        profile: Profile,
        //eslint-disable-next-line @typescript-eslint/no-explicit-any
        done: any
      ) => {
        // A failure of validate must reach passport as a login error. With
        // no catch it is a rejected promise that nothing handles, and Node
        // ends the process.
        try {
          await this.validate(_issuer, profile, done);
        } catch (error) {
          done(error);
        }
      }
    );
    // The login library writes the body of a failed token answer to the
    // console. The guard passes the failure on with no body.
    guardTokenRequestsOf(this, (statusCode) => {
      this.logger.warn(
        `The token request of the okta login failed with HTTP ${statusCode}. The answer of the login server is not written.`,
      );
    });
  }

  async validate(
    _issuer: string,
    profile: Profile,
    //eslint-disable-next-line @typescript-eslint/no-explicit-any
    done: any
  ) {
    this.logger.debug('in okta strategy file');
    this.logger.debug(JSON.stringify(profile, null, 2));
    const email = profile.emails?.at(0)?.value;
    if (email && profile.name) {
      const user = await this.authnService.validateOrCreateUser(
        email,
        profile.name.givenName,
        profile.name.familyName,
        'okta'
      );
      return done(null, user);
    }
    return done(new UnauthorizedException('Incorrect Username or Password'));
  }
}
