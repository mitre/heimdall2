# ADR-012: Bind an External Login to the Provider's Account, Not to an Email Address

**Status:** Proposed
**Date:** 2026-12-25
**Author:** Aaron Lippold
**Branch:** `fix/external-login-identity`. The work starts after the RPM work (pull request #8828) has merged;
the branch is then put on master. It builds on the login code of pull request #9189.
**Related:** ADR-004 section 6.3 and review question 4 (branch `external_auth_provisioning_policy`), which name
this work as a future ADR

Markers: **(V)** verified on 2026-12-25, with how. **(U)** not verified; the plan says where it is checked.
**(D)** decided by Aaron on 2026-12-25.

## Context

- All six external logins (GitHub, GitLab, Google, Okta, OIDC, LDAP) end in one function,
  `AuthnService.validateOrCreateUser(email, firstName, lastName, creationMethod)`. It finds the Heimdall user by
  email address only. (V: `apps/backend/src/authn/authn.service.ts`, and its six callers.)
- So a person who can make a provider give an email address gets the Heimdall account with that address. How hard
  that is depends on the provider and on its settings.
- Pull request #9189 added a check of GitLab's `confirmed_at`. It stops an account that signs in during the grace
  period of GitLab's "soft" email confirmation. It is no proof of ownership: GitLab marks an account as confirmed
  with no email when its email confirmation is "off", when an administrator makes the account, and when the account
  comes from an external login of GitLab. (V: GitLab source, `app/services/users/build_service.rb`,
  `app/controllers/admin/users_controller.rb`, `lib/gitlab/auth/o_auth/user.rb`.)
- ADR-004 section 6.3 quotes the standards: OpenID Connect Core 1.0 section 5.7 (only issuer and subject together
  are a stable identifier), OWASP ASVS 5.0.0 V10.5.2, NIST SP 800-63C-4 sections 3.4 and 3.8.1. (U today; ADR-004
  records how it checked them.)

What other projects do when an external login brings the email of an account that it is not linked to (V: the
source or the documentation of each project):

- **Mattermost** refuses the login. It offers no automatic linking.
- **Auth.js** refuses. Automatic linking is a switch for each provider, `allowDangerousEmailAccountLinking`.
- **django-allauth** does not log in to the existing account. Automatic linking is a switch, for all providers or
  for named ones.
- **Grafana** looks the user up by the provider's id. The lookup by email is off, and
  `oauth_allow_insecure_email_lookup` turns it on.
- **Gitea** shows a linking screen: the person signs in to the existing account. A setting can change this to an
  error or to automatic linking.
- **GitLab** guides the person to sign in to the existing account, then makes the link. `auto_link_user` turns
  automatic linking on, for all providers or for named ones.

How they store the link (V): GitLab has a table `identities` (`provider`, `extern_uid`, `user_id`); Gitea has
`external_login_user` (`external_id`, `user_id`, `login_source_id`, `provider`).

## Decision

1. **A table of bindings.** `ExternalIdentities`: `id`, `userId` (foreign key to `Users`, removed with the user),
   `provider`, `issuer`, `subject`, `createdAt`, `updatedAt`.
   - Unique on (`provider`, `issuer`, `subject`): one provider account opens one Heimdall account.
   - Unique on (`userId`, `provider`, `issuer`): one Heimdall account has one account of a provider installation.

2. **What issuer and subject are.** The issuer is stored in one form: lower-case host, no slash at the end.
   - **gitlab:** the configured GitLab address, and `id` of `GET /api/v4/user`. (V: the field is in GitLab's answer.)
   - **github:** the configured GitHub address, and `id` of `GET /user`. (V: in the answer; the code does not read
     it yet.)
   - **google:** Google's issuer address, and the id of the profile. (U: that the library's `profile.id` is the
     `sub` claim.)
   - **okta, oidc:** the issuer that the library gives to `validate`, and the id of the profile. (V: the issuer is
     passed and not used today. U: that `profile.id` is the `sub` claim.)
   - **ldap:** not decided. The LDAP step of the plan starts with research, and Aaron decides from it. (D)

3. **The login, in one function of `AuthnService` that all external logins use.**
   1. A binding for (provider, issuer, subject) exists: that user logs in.
   2. No binding, and no user has the email: a user and a binding are made, as a first login does today.
   3. No binding, a user has the email, that user was made by this same provider (`creationMethod`), and the user
      has no binding for this provider and issuer: the binding is made, one time. This is for every login. (D)
   4. Any other case: the login is refused. (D)
   5. Exception to 4: the provider is named in the setting of point 4 below, and the user has no binding for this
      provider and issuer. Then the binding is made. (D)

4. **One setting.** `EXTERNAL_LOGIN_AUTO_LINK`: a list of login names, for example `okta,oidc`. Default: empty.
   A name that is no login stops the start. (D)

5. **The refusal.** A fixed text that says an account with this email address exists and is not linked to this
   provider account, and to ask an administrator. It reaches the login page by the path that a failed external login
   uses today. (V: `AuthenticationExceptionFilter` puts the text in the cookie `authenticationError` and redirects.
   U: how the frontend shows it.)

6. **Email address.** When a person changes the address at the provider, the binding still finds the user. Heimdall
   does not change the address of the user.

7. **Guided linking** (sign in to the existing account, then link) is not in this work. (D)

## Alternatives Considered

- **Do nothing, and document that the provider must be trusted.** Rejected: the gap stays, and the limit of the
  `confirmed_at` check is already stated in #9189.
- **Two columns on `Users`** (as Mattermost has: one login service and its id for each user). Less work and no new
  table. Rejected: a user can have more than one login, and ADR-004 names a table.
- **Always link by email** (today's behaviour). Rejected: it is the gap.
- **Always refuse, with no setting.** Rejected: a site whose identity provider is run by the organisation would
  have to change every existing local account by hand.
- **Guided linking now.** The best for the person. Left for later: it needs new screens and a second login step.

## Consequences

**Easier:** an email address alone no longer opens an existing account. A changed address at the provider does not
lose the account. Every login type follows one rule in one place.

**Harder:** a person who has a local account and logs in through a provider with the same email is refused after
the upgrade, until an administrator names the provider in the setting or changes one of the two accounts. This is a
behaviour change. It needs an upgrade note and a startup warning, as ADR-004 does for its own change.

**Risks:**

- Rule 3.3 trusts the email one last time. An account that a provider made stays open to that until its first login
  after the upgrade. This ADR has no mitigation for it.
- When an administrator changes the address of a provider, the issuer changes and the bindings no longer match.
  Rule 3.3 binds the provider-made accounts again; the others meet rule 3.4.
- ADR-004 is not on master. Its check (may an external login make a new user) belongs at rule 3.2. (U: this is a
  reading of ADR-004 section 3.3, to check when ADR-004 lands.)

## Implementation Plan

**Standards for every card:**

- Tests first. Every branch of rule 3 has a test against the real test database, as `authn.service.spec.ts` does
  today, and a mutation check.
- The migration has an up and a down, and a test runs both.
- No new package.
- The verification commands come from the workflows: `backend-tests`, `linter` and `build-prod` locally, and
  `e2e-ui-tests` on GitHub.

**Built first, used by all:** the model and the migration, the function of rule 3, and the test helpers for a
provider account with an id.

1. **Table and rule.** The migration, the model, and the function of rule 3 with all its branches tested. No login
   uses it yet.
2. **Setting.** `EXTERNAL_LOGIN_AUTO_LINK` in the configuration, the stop at start for a wrong name, and the
   example settings file.
3. **GitLab** on the new function. The `confirmed_at` check stays.
4. **GitHub, Google, Okta, OIDC** on the new function, each after its (U) above is checked in the source of its
   library. The stand-in servers of the end-to-end tests must give an account id. (V: the GitHub stand-in gives
   one. U: the OIDC stand-in.)
5. **LDAP.** First the research: what other projects use as the stable id of a directory user. Then Aaron decides.
6. **The refusal on the login page,** the startup warning, the upgrade note, and the items for the docs list.

**Out of scope:** guided linking; an administrator screen for bindings; removing or disabling accounts; the
provisioning policy of ADR-004; email verification of local registration.
