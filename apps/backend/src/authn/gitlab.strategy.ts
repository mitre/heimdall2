import {Injectable} from '@nestjs/common';
import {PassportStrategy} from '@nestjs/passport';
import {Strategy} from 'passport-gitlab2';
import {ConfigService} from '../config/config.service';
import {User} from '../users/user.model';
import {AuthnService} from './authn.service';
import { guardTokenRequestsOf } from './oauth_token_answer';

interface UserEmail {
  value: string;
}

interface GitlabProfile {
  username: string;
  emails: UserEmail[];
  displayName: string;
}

@Injectable()
export class GitlabStrategy extends PassportStrategy(Strategy, 'gitlab') {
  constructor(
    private readonly authnService: AuthnService,
    private readonly configService: ConfigService
  ) {
    super({
      clientID: configService.get('GITLAB_CLIENTID') || 'disabled',
      clientSecret:
        configService.get('GITLAB_CLIENTSECRET') ||
        configService.get('GITLAB_SECRET') ||
        'disabled',
      baseURL: configService.get('GITLAB_BASEURL'),
      callbackURL:
        `${configService.getExternalUrl()}/authn/gitlab/callback` || 'disabled'
    });
    guardTokenRequestsOf(this);
  }

  async validate(
    accessToken: string,
    refreshToken: string,
    profile: GitlabProfile
  ): Promise<User> {
    const email = profile.emails[0].value;
    const {firstName, lastName} = this.authnService.splitName(
      profile.displayName
    );
    return this.authnService.validateOrCreateUser(
      email,
      firstName,
      lastName,
      'gitlab'
    );
  }
}
