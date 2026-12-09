# Heimdall Server RPM installation

Install the RPM, then choose interactive or manual configuration. The package
includes private PostgreSQL, Nginx, Caddy and Node.js runtimes; external databases
and HTTPS proxies are also supported.

## Contents

### Installation

- [Requirements](#requirements)
- [Install an RPM](#install-an-rpm)
- [Disconnected installation](#disconnected-installation)
- [Manual installation](#manual-installation)
- [Setup](#setup)

### Configuration and operation

- [Verify and operate](#verify-and-operate)
- [Change configuration](#change-configuration)
- [TLS and external proxies](#tls-and-external-proxies)
- [Authentication](#authentication)

### Maintenance and recovery

- [Backup and restore](#backup-and-restore)
- [Upgrading](#upgrading)
- [Uninstall and recover](#uninstall-and-recover)

### Reference material

- [Private services and data](#private-services-and-data)
- [Host security](#host-security)
- [Artifact layout](#artifact-layout)
- [Packaging references](REFERENCES.md): what to read before changing the package
- [Package and system layout](LAYOUT.md): where every file goes and why (target design)

## Requirements

- A booted EL8/EL9/EL10 host with systemd running as PID 1, root/sudo access, and
  x86_64 or aarch64 architecture. Match the RPM to the host's EL major and architecture.
- At least 2 GB RAM; 4 GB is preferable for a small deployment. Allow disk space
  for application data, PostgreSQL and backups.
- OS dependencies already installed, or DNF configured with an approved package
  source for the host's distribution, release and architecture: RHEL repositories,
  an internal mirror or local media.
  The host supplies its kernel, systemd, RPM/DNF, glibc, foundational libraries
  and SELinux policy. OS dependency RPMs are not included in the Heimdall bundle.
- For an external database: PostgreSQL 13–18 and a role permitted to create the
  application schema and run migrations. External services remain operator-managed.
- To back up external PostgreSQL 13–17, install PostgreSQL client tools of the
  same major version on the Heimdall host from an approved source before
  disconnecting. PostgreSQL 18 uses the bundled clients.

CI tests Rocky Linux. RHEL and older minor/EUS releases need separate
qualification; see [acceptance status](BUILD.md#acceptance-status). DNF resolves
missing dependencies from the host's configured approved OS source. Inspect exact
requirements with `rpm -qp --requires ./RPMS/*/heimdall-server-*.rpm`.

## Install an RPM

Download `heimdall-server-rpm-bundle-el{8,9,10}-{x86_64,aarch64}` for the intended
commit and host. See [artifact downloads and contents](BUILD.md#ci-artifacts-and-test-signatures).
Extract only that bundle into a fresh directory and run these commands there:

```sh
sha256sum --check SHA256SUMS &&
sudo rpm --import RPM-TEST-GPG-KEY &&
sudo dnf install --setopt=localpkg_gpgcheck=1 \
  ./RPMS/*/heimdall-server-*.rpm &&
rpm -q heimdall-server
```

Obtain the bundle and public key from the same trusted workflow run. Test signing
keys are disposable; production delivery requires a durable signing key. The
shipped repository definition is disabled.

Installation creates accounts and files but does not launch the wizard,
initialize the database or start services. After a successful install, continue
with [setup](#setup) or
[manual installation](#manual-installation). This guide is also installed at
`/usr/share/doc/heimdall-server/INSTALL.md`. The setup and operation instructions
work offline; relative links to additional references require the matching source
tree, starting at `packaging/rpm/README.md`.

## Disconnected installation

If using an approved internal mirror reachable from the host or a local-media
repository, configure DNF to obtain OS dependencies there. Use packages for the
host's distribution, release and architecture. Transfer the Heimdall bundle from
a trusted workflow run, then follow [Install an RPM](#install-an-rpm); keep the
configured OS source enabled during installation and upgrades.

For a host with no repository access, install all OS prerequisites from an
approved source before disconnecting. The Heimdall bundle does not include OS
dependency RPMs. Transfer and extract the matching bundle from a trusted workflow
run into a fresh directory, then run these commands there:

```sh
sha256sum --check SHA256SUMS &&
sudo rpm --import RPM-TEST-GPG-KEY &&
sudo dnf install --disablerepo='*' --setopt=install_weak_deps=False \
  --setopt=localpkg_gpgcheck=1 ./RPMS/*/heimdall-server-*.rpm &&
rpm -q heimdall-server
```

This disables all repositories while retaining dependency and local RPM signature
checks. It is the prepared-host installation path exercised by the
[CI lifecycle test](BUILD.md#dnf-and-systemd-acceptance). If dependencies are
missing, provision them from an approved OS source before retrying. For upgrades,
use the same DNF options with `dnf upgrade` after provisioning any new OS
dependencies.

Do not proceed after a failed installation or bypass dependency checks with
`rpm --nodeps`.

Then use [setup](#setup) or [manual installation](#manual-installation). Bundled
PostgreSQL with Nginx self-signed TLS, or Caddy internal/custom TLS, requires no
network downloads after installation. Arrange local hostname resolution and
[certificate trust](#tls-and-external-proxies). ACME and external services retain
their connectivity requirements.

## Manual installation

After installing the RPM, edit its template, or create the file at the same path:

```sh
sudoedit /etc/heimdall-server/backend.env
```

For a **new** bundled PostgreSQL/Nginx installation, use the following values,
replacing the hostname:

```dotenv
NODE_ENV=production
PORT=3000
EXTERNAL_URL=https://heimdall.example.com
HEIMDALL_DATABASE_MODE=bundled
HEIMDALL_PROXY_MODE=nginx
HEIMDALL_TLS_MODE=self-signed
DATABASE_HOST=127.0.0.1
DATABASE_PORT=55432
DATABASE_USERNAME=heimdall
DATABASE_NAME=heimdall-server-production
DATABASE_PASSWORD=
JWT_SECRET=
SESSION_SECRET=
API_KEY_SECRET=
ADMIN_EMAIL=admin@heimdall.local
```

Keep the mode settings explicit. Setup generates the blank secrets; preserve
existing secrets on configured installations. For an external database, supply
its actual endpoint and credentials and select `external` database mode.

Protect the file and apply it without prompts:

```sh
sudo chown root:heimdall /etc/heimdall-server/backend.env
sudo chmod 0640 /etc/heimdall-server/backend.env
sudo heimdall-ctl setup --non-interactive
```

Creating the file alone does not initialize the database or start services.
After setup, follow the validation and password-reset steps in
[Setup](#setup).

## Setup

1. Configure and start the app:

   ```sh
   sudo heimdall-ctl setup --interactive
   ```

   Defaults use private PostgreSQL on `127.0.0.1:55432` and Nginx with
   self-signed HTTPS. For remote access, set **External URL** to the hostname
   or IP clients will use, such as `https://heimdall.example.com`.
   Use `localhost` only for a browser running on the server.

2. After setup succeeds, verify the app and generate your web login password:

   ```sh
   sudo heimdall-ctl validate
   sudo heimdall-ctl status
   sudo heimdall-ctl reset-password admin@heimdall.local
   ```

   Use your chosen admin email if different; check it with
   `sudo heimdall-ctl config get ADMIN_EMAIL` if needed. Setup does not display
   the seeded administrator password. Save the replacement shown by
   `reset-password`; it is displayed once and is separate from `DATABASE_PASSWORD`.

3. Open the **Configured URL** printed by setup and sign in with that email
   and password. For default HTTPS, trust the public certificate at
   `/etc/heimdall-server/nginx/certs/server.crt` on the client. See
   [TLS and external proxies](#tls-and-external-proxies) for trust and renewal.

To view the configured variables and generated database credentials, check
`/etc/heimdall-server/backend.env` (`root:heimdall`, mode `0640`). For failures,
see [Verify and operate](#verify-and-operate).

### Setup options

| Command                                     | Behavior                                                       |
| ------------------------------------------- | -------------------------------------------------------------- |
| `sudo heimdall-ctl setup --interactive`     | Ask for configuration values in the wizard.                    |
| `sudo heimdall-ctl setup --non-interactive` | Use saved values, explicit flags and defaults without prompts. |
| `sudo heimdall-ctl setup`                   | Same behavior as non-interactive setup.                        |

All three perform full setup: generate missing secrets, check the database,
run migrations/seeding, configure TLS and host security, and enable/start the
selected services. For a file you edit yourself, use [manual installation](#manual-installation).

Database and proxy ownership are independent:

| Setting           | Choices                                                                             |
| ----------------- | ----------------------------------------------------------------------------------- |
| `--database-mode` | `bundled` (private PostgreSQL, default) or `external`                               |
| `--proxy-mode`    | `nginx` (default), `bundled` (Caddy), `external`, or `none` (HTTP-only development) |
| `--tls-mode`      | `self-signed` for Nginx; `internal`, `acme`, or `custom` for Caddy                  |

For a new installation without prompts:

```sh
sudo heimdall-ctl setup --non-interactive \
  --database-mode bundled --proxy-mode nginx --tls-mode self-signed \
  --external-url https://heimdall.example.com
```

Replace the hostname with the address clients use. Fresh RPM installations default
to backend port **3000**; saved and legacy ports remain unchanged. Nginx listens on
**443**; Caddy uses its configured public HTTPS endpoint. Setup rejects listener
or SELinux port conflicts; choose another available backend port if needed.
Stock EL SELinux policy may reserve ports 3000–3001 as `ntop_port_t`. If setup
reports that conflict, use `--port 3005` or another available port.
The selected public HTTPS port must also be available for a managed proxy.

Explicit flags override saved values, which override defaults. Normal reruns
preserve credentials, comments and extra settings. Existing configured files
without mode keys default to external/external; a localhost database is not
assumed to be owned by Heimdall. See [external service examples](BUILD.md#installation-choices).

Use `--dry-run` to preview changes. `--reconfigure` writes configuration only;
full setup is required to apply service changes. `--skip-db` and `--skip-tls`
skip work for that invocation without changing saved ownership.

## Verify and operate

The CLI runs individual commands. `heimdall-ctl --help` lists them without
opening setup; the wizard requires `setup --interactive`.

```sh
sudo heimdall-ctl validate
sudo heimdall-ctl status
sudo systemctl status heimdall-server --no-pager
curl -fsS --retry 30 --retry-connrefused --retry-delay 1 \
  --retry-max-time 60 --max-time 5 http://localhost:3000/server
```

`active` means running; `enabled` means configured to start at boot. Successful
setup enables the selected services. `/server` returns startup settings, not
database readiness. Use your configured port if different, then log in and open
stored data to verify database access.

For administrator access, follow the steps in [Setup](#setup).

After initial setup, start a stopped application without the wizard:

```sh
sudo heimdall-ctl start
sudo heimdall-ctl status
```

`start` is equivalent to `sudo systemctl start heimdall-server`; it does not run
setup or migrations. If the proxy was stopped separately, start it too, for
example with `sudo systemctl start heimdall-nginx`.

For troubleshooting:

```sh
sudo heimdall-ctl logs --lines 100
sudo heimdall-ctl diag
sudo journalctl -u heimdall-server -u heimdall-postgresql -u heimdall-nginx -u heimdall-caddy -n 100
```

## Change configuration

For application and authentication settings:

```sh
sudoedit /etc/heimdall-server/backend.env
sudo heimdall-ctl validate && sudo systemctl restart heimdall-server
```

Keep the file `root:heimdall`, mode `0640`. See the
[configuration reference](man/heimdall-server-backend.env.5.md) for available keys.

To set the backend port, use `sudo heimdall-ctl set-port 3000`. This updates host
port integration and the managed proxy's upstream; Nginx remains on 443 and
Caddy retains its configured public HTTPS endpoint.
An external proxy's operator must update its upstream separately.

Change database/proxy ownership through full `setup` with mode flags, not
`config set`. A database mode change does not copy data. CLI path overrides also
require matching systemd configuration; they do not relocate private runtime state.
Setup passes the resolved `--env-file`, `--app-dir`, and `--libexec-dir` to its
migration helper. The migration helper and server launcher also honor
`HEIMDALL_ENV_FILE`, `HEIMDALL_APP_DIR` (the application root), and
`HEIMDALL_LIBEXEC_DIR`. A persistent override needs a systemd drop-in with those
environment variables and matching `EnvironmentFile`, `WorkingDirectory`,
`ExecStartPre`, and filesystem access settings; changing a CLI flag alone does
not update the installed unit.

## TLS and external proxies

Set `EXTERNAL_URL` to the public URL clients use; it also controls login callbacks
and email links. Clients must resolve that hostname and trust its issuing CA.
For a managed proxy, change it with `heimdall-ctl setup --external-url URL` so
setup validates the proxy and certificate together. `config set EXTERNAL_URL`
is available for external proxies and direct HTTP deployments.

- **Nginx (default):** generates a self-signed certificate, valid for 365 days
  by default (adjustable during interactive setup). Trust
  `/etc/heimdall-server/nginx/certs/server.crt` on clients.
  Setup preserves valid certificates; replace both `server.crt` and `server.key`
  in that directory to renew an expired certificate or change its hostname.
- **Caddy (`--proxy-mode bundled`):** `--tls-mode internal` uses a private CA;
  trust `/var/lib/heimdall-caddy/data/caddy/pki/authorities/local/root.crt` on
  clients. `--tls-mode acme` requires public issuance prerequisites.
  `--tls-mode custom --tls-cert /path/cert.pem --tls-key /path/key.pem` copies
  supplied files into managed storage; rerun with renewed files when replacing them.
- **External proxy:** use `--proxy-mode external`. Forward HTTPS traffic to the
  configured HTTP backend port, preserving host and forwarded protocol/address
  headers. Configure certificates, firewall and upstream yourself, and restrict
  backend network access to the proxy.

Distribute only public certificates, never private keys. For an external database,
configure `DATABASE_SSL` and `DATABASE_SSL_CA` as required and keep certificate
verification enabled.

Setup registers the selected database TCP port with SELinux for both bundled and
external databases. If that port is reserved for another service type, setup
refuses the conflict; choose a compatible database port or resolve the host policy
before retrying.

## Authentication

Configure provider values in `backend.env`, then validate and restart as above.
The configuration reference covers credentials and callback URLs for
[Okta](man/heimdall-server-backend.env.5.md#okta-oidc),
[GitHub](man/heimdall-server-backend.env.5.md#github-oauth),
[GitLab](man/heimdall-server-backend.env.5.md#gitlab-oauth) (request `read_user` scope),
[Google](man/heimdall-server-backend.env.5.md#google-oauth),
[OIDC](man/heimdall-server-backend.env.5.md#generic-oidc) and
[LDAP/Active Directory](man/heimdall-server-backend.env.5.md#ldap).
Use a public HTTPS `EXTERNAL_URL` for production OAuth/OIDC.

Verify external administrator access before setting `LOCAL_LOGIN_DISABLED=true`;
this also disables the initial administrator's password login. Set
`REGISTRATION_DISABLED=true` to disable public registration.

## Backup and restore

Backups require `pg_dump` to match the database server's major version so the
dump can be restored to that server. External PostgreSQL 13–17 therefore needs
the matching client tools listed in [Requirements](#requirements).

```sh
sudo heimdall-ctl backup -o /root
```

Store the printed archive securely off-host. Confirm it contains `database.sql`
and `backend.env`; configuration-only output is not a database backup. Archives
are mode `0600` and include private proxy configuration and certificate/state
files when present, not live PostgreSQL data files.

Before restoring, review the archived configuration and prepare the target
database and required role. Current backups replace the database objects included
in the dump and preserve unrelated objects; legacy SQL archives require an empty
target database. Restore uses the **archived database endpoint**; copying the
archive to another host does not redirect it.

```sh
sudo systemctl stop heimdall-server &&
sudo heimdall-ctl restore /root/heimdall-backup-YYYYMMDD-HHMMSS.tar.gz &&
sudo heimdall-ctl setup --non-interactive &&
sudo heimdall-ctl status
```

Use the actual archive filename. Restore leaves the app stopped until setup
succeeds. Verify data, HTTPS and login before resuming use. On failure, leave
services stopped and repair the cause before retrying. SQL restoration runs in a
single transaction, so a SQL failure rolls back its database changes. Configuration
files may already have been restored and are not rolled back with that transaction;
check them before retrying. External proxies remain operator-managed.

## Upgrading

Verify your backup first. From a fresh, verified bundle, select exactly one RPM
with a newer application version or, for the same version, a higher RPM release:

```sh
sudo heimdall-ctl backup -o /root &&
sha256sum --check SHA256SUMS &&
sudo rpm --import RPM-TEST-GPG-KEY &&
sudo dnf upgrade --setopt=localpkg_gpgcheck=1 ./RPMS/*/heimdall-server-*.rpm &&
sudo heimdall-ctl setup --non-interactive &&
sudo heimdall-ctl status
```

An active installation requires the automatic pre-upgrade backup to succeed.
The transaction stops owned services and records `upgrade-pending`; full setup
runs migrations and restarts services. `--skip-db`, `--reconfigure` or failed
migrations leave the marker in place.

If you enabled the sample audit rules on an earlier release, update the active
rules to monitor `/usr/bin/heimdall-ctl`. See [Upgrading existing audit rules](security/SECURITY.md#upgrading-existing-audit-rules).

Review `.rpmnew` files while preserving existing secrets. PostgreSQL major
migration is a separate operation; an incompatible retained cluster blocks the
upgrade. See [upgrade details](BUILD.md#upgrading-and-recovery) and
[sysconfig controls](man/heimdall-server-sysconfig.5.md).

## Uninstall and recover

Create and verify a backup before removing the package:

```sh
sudo heimdall-ctl backup -o /root &&
sudo dnf remove --noautoremove heimdall-server
```

Removal stops/disables Heimdall's services but retains data, private database and
proxy state, backups and accounts. `--noautoremove` retains OS dependencies.
Modified configuration may become `.rpmsave`; rely on your verified backup.
System PostgreSQL and external proxies remain operator-owned.

To recover, reinstall a compatible signed RPM, restore configuration from backup
or reviewed `.rpmsave`, and follow [backup and restore](#backup-and-restore).
Do not initialize over retained database files or delete state before recovery
is verified.

## Reference

### Private services and data

| Component   | Unit                  | State                                  |
| ----------- | --------------------- | -------------------------------------- |
| Application | `heimdall-server`     | `/var/lib/heimdall-server`             |
| PostgreSQL  | `heimdall-postgresql` | `/var/lib/heimdall-postgresql/18/data` |
| Nginx       | `heimdall-nginx`      | `/var/lib/heimdall-nginx`              |
| Caddy       | `heimdall-caddy`      | `/var/lib/heimdall-caddy`              |

Bundled PostgreSQL listens on `127.0.0.1:55432`, with its private socket at
`/run/heimdall-postgresql`. Runtime executables are under
`/usr/libexec/heimdall-server/runtime/`; update them through new Heimdall RPMs.
See the [server manual](man/heimdall-server.8.md#files) for accounts and file paths.

### Host security

Keep SELinux and fapolicyd enabled. Diagnose failures through service logs and
`sudo ausearch -m avc -ts recent`; refresh owned fapolicyd entries with
`sudo heimdall-ctl fapolicyd add` when applicable. Stock bundled runtimes do not
establish FIPS validation, and privileged containers do not establish SELinux
acceptance. See [security configuration](security/SECURITY.md) and
[acceptance limits](BUILD.md#acceptance-status).

### Artifact layout

See [bundle contents and downloads](BUILD.md#ci-artifacts-and-test-signatures)
for RPMs, signing keys and manifests. The installed runtime inventory is
`/usr/share/heimdall-server/runtime-manifest.json`. Build instructions and
validation details are in the [build guide](BUILD.md).

Backup archives default to `/var/backups/heimdall-server/` (root-only); rsyslog
copies use `/var/log/heimdall-server-journal/` (root-owned). Upgrade preserves the
old app-owned backup and log directories. Old archives need independent provenance
verification before manual transfer to protected storage; changing ownership alone
does not make an archive trustworthy. See [protected recovery paths](security/SECURITY.md#protected-backup-and-log-paths).
