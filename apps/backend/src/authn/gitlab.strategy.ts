import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import type { TokenEndpointResponse } from 'openid-client';
import { ConfigService } from '../config/config.service';
import type { User } from '../users/user.model';
import { withNoSlashAtTheEnd } from './address_text';
import { AuthnService } from './authn.service';
import { callbackAddressOf, loginClientOf, LoginStrategy } from './login_client';
import type { LoginClient, LoginSettings } from './login_client';

// The GitLab login. openid-client does the OAuth 2.0 part (the redirect to
// GitLab with a state and a PKCE challenge, and the exchange of the code for
// an access token) and checks every answer of GitLab. validate() reads the
// account of the access token.
// The name of the strategy is the name in its settings: the library gives it
// to the strategy, and Passport registers the strategy under it.
@Injectable()
export class GitlabStrategy extends PassportStrategy(LoginStrategy) {
  private readonly login: LoginClient;

  constructor(
    private readonly authnService: AuthnService,
    configService: ConfigService,
  ) {
    const login = loginClientOf(gitlabSettings(configService));
    super(login);
    this.login = login;
  }

  async validate(tokens: TokenEndpointResponse): Promise<User> {
    const { confirmed_at: confirmedAt, email, name } = await this.login.readProfile(tokens);
    if (typeof email !== 'string' || email === '') {
      throw new UnauthorizedException('The account of the gitlab login has no email address that Heimdall can read.');
    }
    // GitLab gives the time at which it marked the email address of the
    // account as confirmed (GitLab 9.0 and later), and null when it did not.
    // This refuses an account that signs in before it confirmed its address:
    // GitLab allows that for a period when its email confirmation is "soft".
    // It is no proof that the person owns the address. GitLab marks an
    // account as confirmed with no email to the address when its email
    // confirmation is "off", when an administrator makes the account, and
    // when the account comes from an external login of GitLab. Heimdall
    // knows a user by the address, so this login is only as safe as the
    // sign-up rules of the configured GitLab.
    if (typeof confirmedAt !== 'string' || confirmedAt.trim() === '') {
      throw new UnauthorizedException('GitLab has not confirmed the email address of this account. Confirm the address in GitLab, then log in to Heimdall again.');
    }
    const { firstName, lastName } = this.authnService.splitName(typeof name === 'string' ? name : '');
    return this.authnService.validateOrCreateUser(email, firstName, lastName, 'gitlab');
  }
}

// The addresses of GitLab, from the address of the GitLab instance. A login
// that is not configured is built for GitLab itself with a client that is
// named disabled, as before.
function gitlabSettings(configService: ConfigService): LoginSettings {
  const base = configService.get('GITLAB_BASEURL') || 'https://gitlab.com';
  if (!URL.canParse(base)) {
    throw new Error('The setting GITLAB_BASEURL is not an address.');
  }
  // The address of the installation, with its path and no slash at its end.
  // GitLab names itself by this address, and every address of the login is
  // under it.
  const installation = withNoSlashAtTheEnd(`${new URL(base).origin}${new URL(base).pathname}`);
  const addressOf = (path: string) => `${installation}/${path}`;
  return {
    authorizationURL: addressOf('oauth/authorize'),
    // Nothing when EXTERNAL_URL is not set or is not a plain http or https
    // address: the login is then refused with a message that names it.
    callbackURL: callbackAddressOf(configService.getExternalUrl(), '/authn/gitlab/callback'),
    clientID: configService.get('GITLAB_CLIENTID') || 'disabled',
    clientSecret: configService.get('GITLAB_CLIENTSECRET') || configService.get('GITLAB_SECRET') || 'disabled',
    issuer: installation,
    name: 'gitlab',
    profileURL: addressOf('api/v4/user'),
    scope: 'read_user',
    tokenURL: addressOf('oauth/token'),
  };
}
