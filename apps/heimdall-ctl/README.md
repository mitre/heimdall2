# heimdall-ctl

Admin CLI for Heimdall Server installations on Linux. Handles install-time setup (PostgreSQL bootstrap, fapolicyd trust, firewalld, SELinux), day-2 admin (status, reconfigure, backup), and is invoked from `heimdall-server` RPM scriptlets.

## Versioning

Heimdall and `heimdall-ctl` share the repository's [VERSION](../../VERSION).
Each published Heimdall release includes Linux amd64 and arm64 CLI archives,
their SHA-256 checksums, and GitHub build attestations.

The server RPM builds this module and its man pages from the same source tree.
Update scripts that invoke the RPM administration tool to use `heimdall-ctl`.
It reads `heimdall-ctl.yaml` from `/etc/heimdall-server` or `$HOME/.heimdall`.
If neither directory contains the new configuration file, it also looks for
`heimdall-cli.yaml` from earlier installations. Use `--config` to select a file.

Runtime updates ship through a rebuilt server RPM. Standalone archives do not
automatically upgrade an RPM-owned executable.

## Build

From the repository root, using Go 1.26.11:

```sh
make -C apps/heimdall-ctl build
make -C apps/heimdall-ctl man
```

The binary is written to `apps/heimdall-ctl/heimdall-ctl`. Within the module,
`make build` uses the same build contract. To select a target and record caller-supplied
provenance:

```sh
make -C apps/heimdall-ctl build OUTPUT=/tmp/heimdall-ctl \
  GOOS=linux GOARCH=amd64 COMMIT='<revision>' DATE='<ISO-date>'
```

`make build` reads the root version and embeds the checked-out Git commit and its
date. Use `heimdall-ctl --version` to inspect the result. Builds from a source
archive can supply `COMMIT` and `DATE` when Git metadata is unavailable.

Release binaries support `linux/amd64` and `linux/arm64` with `CGO_ENABLED=0`.
macOS can be a development host; Linux is the supported runtime. The optional
`make build-fips` target uses boringcrypto and is outside the release matrix;
it does not establish FIPS certification.

To check a release tag locally, run `go run ./cmd/check-release vX.Y.Z` from
this module. The tag must match the root version, including any prerelease suffix
such as `-rc1`. The check also verifies the tagged commit and clean CLI sources.

## Tests

See [`docs/testing.md`](./docs/testing.md) for the unit / functional / integration / e2e pyramid.

The [Heimdall contribution guide](../../README.md#contributing-issues-and-support)
and [code of conduct](../../CODE_OF_CONDUCT.md) apply to the CLI. Report the
CLI and server versions, host OS, architecture, and FIPS mode with bug reports.
When changing a command, update its Cobra help and regenerate the manuals and
shell completions with `make man completions` in the module directory.
Database migrations belong in `apps/backend`. Use parameterized SQL in the CLI
and verify changes to password hashing against Heimdall Server.

## Security

Run administrative commands on the host and limit access to its administrators.
Keep `backend.env` at mode `0640`, owned by `root:heimdall`, or more restrictive.
`reset-password` displays a generated password once. Change it after login.
The CLI uses bcrypt for password resets, including with `make build-fips`.
Protect backup archives, which contain credentials and database contents.

For vulnerabilities in the current CLI release, email
[saf-security@mitre.org](mailto:saf-security@mitre.org) or use the
[repository's private reporting channel](https://github.com/mitre/heimdall2/security).
Include the affected version, steps to reproduce, and impact. The security team
aims to acknowledge reports within 48 hours and assess them within seven days.

## Bundled RPM setup

The architecture-specific `heimdall-server` RPM includes this CLI, Node.js 24.22.1,
PostgreSQL 18.6 server/client tools, Nginx, and Caddy 2.11.4. Setup does not install or
download runtimes. Base OS libraries and systemd remain prerequisites.

```sh
sudo dnf install ./heimdall-server-*.rpm
sudo heimdall-ctl setup --interactive
```

Choose database and proxy ownership independently. Fresh installations default
to `--database-mode bundled --proxy-mode nginx --tls-mode self-signed`.
Database and proxy choices remain independent; an existing database on localhost is still external
when explicitly selected. Managed Nginx serves HTTPS on port 443 with a generated
RSA-4096 certificate. `--proxy-mode bundled` retains Caddy, and `--proxy-mode none`
supports HTTP-only development. Older runtimes retain the Caddy default.
Bundled Caddy supports `--tls-mode acme`, `internal`, or `custom`; custom mode
uses `--tls-cert` and `--tls-key`. External PostgreSQL majors **13–18** are
supported, using the private version-18 clients. Newer servers require a newer
compatible RPM/client; setup and backup refuse them.

Interactive setup displays each backend port, public URL, JWT expiration, and local
certificate lifetime default. **Backend port** uses saved `PORT`, otherwise `3000`.
Set `--port 3456` to override it non-interactively; an explicit
`--port 3000` also overrides a saved custom value. Listener conflicts, incompatible
SELinux assignments, and ports selected for the managed proxy or database are
rejected before any configuration or service changes, including `--reconfigure`.
Interactive setup asks again so you can choose another backend port. Other services
are never stopped or relabeled. Setup reruns and upgrades preserve the accepted
port, and managed proxy upstreams follow it while public HTTPS stays on port 443.
Use `setup --external-url URL` to change a managed proxy's public URL; setup
validates the proxy and certificate together. `config set EXTERNAL_URL` remains
available for external proxies and direct HTTP deployments.

Setup passes resolved application, environment-file, and libexec paths to the
migration helper. Both packaged migration and server helpers honor
`HEIMDALL_APP_DIR`, `HEIMDALL_ENV_FILE`, and `HEIMDALL_LIBEXEC_DIR`.
Persistent overrides also require matching systemd environment, working
directory, pre-start checks, and filesystem access settings.

The public URL uses the supplied or saved `EXTERNAL_URL`, then
saved `NGINX_HOST`, and finally `localhost`. Enter accepts the displayed value.
Bare hostnames, IP addresses, and host/port values become HTTPS URLs; the no-TLS
choice uses HTTP. Supplied full HTTP/HTTPS URLs are preserved. JWT expiration (`JWT_EXPIRE_TIME`) defaults to `1d` and
accepts durations such as `25m`; Heimdall caps the effective lifetime at two days.

For locally issued HTTPS certificates, setup asks for the requested lifetime in
whole days (1–365, default `365`) and saves `HEIMDALL_TLS_CERT_DAYS`. ACME, supplied
certificates, external proxies, HTTP, and `--skip-tls` omit this question. Existing
valid matching certificates and CA state are preserved; changes apply to new issuance.
Nginx refuses incomplete, invalid, expired, or hostname-mismatched certificate pairs;
replace both managed certificate files before running setup again. Bundled
Caddy configures its intermediate CA lifetime to allow the requested leaf lifetime
during normal renewal. An existing intermediate CA can temporarily shorten newly
issued certificates until it renews. Standalone Caddy keeps its administrator's
CA configuration, which may likewise limit the requested lifetime. Use interactive
setup again to change the saved lifetime; non-interactive reruns preserve it.
Standalone setup renders its own Caddy site and keeps the administrator's main
Caddy configuration. A failed setup restores the previous environment file,
managed site, and Caddy service state.

```sh
sudo heimdall-ctl setup --non-interactive \
  --database-mode external --proxy-mode nginx --tls-mode self-signed \
  --db-host db.example.com --db-port 5432 --db-user heimdall \
  --db-name heimdall --db-password 'replace-me' \
  --external-url https://heimdall.example.test
```

Saved selections and secrets are reused. Setup database settings use explicit flags,
then `HEIMDALL_DB_*` environment variables, then `db-*` values in the CLI YAML
configuration, then saved settings, and finally defaults. A configured installation
without ownership keys defaults to external/external.
`--skip-db` and `--skip-tls` skip work temporarily without changing ownership.
`--dry-run` makes no changes; `--reconfigure` writes settings only. Apply topology
changes with a subsequent full setup. Database ownership changes do not transfer
data. A conflicting listener or SELinux service label requires another port or
an administrator change; the CLI does not stop or relabel its owner.

| Component | Private paths and identity |
| --- | --- |
| Runtime inventory | `/usr/share/heimdall-server/runtime-manifest.json` |
| Node.js | `/usr/libexec/heimdall-server/runtime/node/bin/node` |
| PostgreSQL | `/usr/libexec/heimdall-server/runtime/postgresql/{bin,lib,share}` |
| PostgreSQL state/socket | `/var/lib/heimdall-postgresql/18/data`, `/run/heimdall-postgresql`; account `heimdall-postgres`, default `127.0.0.1:55432` |
| Nginx | `/usr/libexec/heimdall-server/runtime/nginx/sbin/nginx`; account `heimdall-nginx` |
| Nginx config/certificates | `/etc/heimdall-server/nginx/nginx.conf`, `/etc/heimdall-server/nginx/certs/server.crt`, `server.key` |
| Nginx state | `/var/lib/heimdall-nginx`, `/run/heimdall-nginx` |
| Caddy | `/usr/libexec/heimdall-server/runtime/caddy/caddy`; account `heimdall-caddy` |
| Caddy config/state/socket | `/etc/heimdall-server/caddy/Caddyfile`, `/var/lib/heimdall-caddy`, `/run/heimdall-caddy/admin.sock` |
| Saved setup | `/etc/heimdall-server/backend.env` |

Only `heimdall-server`, `heimdall-postgresql`, and `heimdall-caddy` are managed.
`heimdall-ctl stop` stops the application only, leaving selected private database
and proxy services running. External services are never administered. Moving
away from a bundled service disables its private unit and preserves its state.
Without the runtime manifest, standalone CLI behavior remains available. An RPM
installation never substitutes ambient clients for missing private executables.

## Upgrade and recovery

Before replacement, the RPM checks the PostgreSQL data major and requires a
successful backup for an active configured installation. An operator who has
made and verified a separate backup can explicitly set
`SKIP_PREUPGRADE_BACKUP=true` in `/etc/sysconfig/heimdall-server`; the default is
`false`. The RPM stops owned services and leaves an `upgrade-pending` marker.
It does not migrate the database or restart the application automatically.

```sh
sudo dnf upgrade ./heimdall-server-*.rpm
sudo heimdall-ctl setup --non-interactive
```

Full setup uses saved selections, starts the selected database, applies
migrations, clears `/etc/heimdall-server/upgrade-pending`, and starts the selected
services. Failed migrations, `--skip-db`, and `--reconfigure` retain the marker
and leave the application stopped. Failed application activation stops the app
and restores an upgrade marker if setup removed one. PostgreSQL major upgrades require a separate
planned migration. RPM uninstall retains application/database state, CA keys,
certificates, and service accounts; normal RPM `.rpmsave` rules apply to config.

`heimdall-ctl backup` creates a private mode-0600 archive containing a logical
SQL dump and configuration, plus optional `caddy-config/` and `caddy-state/`
entries for owned Caddy configuration and CA/certificate state. It never archives
live PostgreSQL data files. RPM database backups require resolved connection
credentials, including a password from `DATABASE_PASSWORD` or `DATABASE_URL`.
The dump client must match the database server's major version. PostgreSQL 18
uses the bundled client. For external PostgreSQL 13–17, install the matching
client on the Heimdall host before disconnecting it: backup checks
`/usr/pgsql-<major>/bin/pg_dump`, `/usr/lib/postgresql/<major>/bin/pg_dump`, and
`/usr/bin/pg_dump`, verifies the executable's version, and fails before creating
an archive if none matches.

Restore checks the dump's source/client version headers before changing
configuration or stopping services. New backups include `database.restore` and
clean SQL that replaces the backed-up objects in one transaction; SQL errors roll
back the database changes. Objects added after the backup remain, and dependencies
from those objects can require a separately prepared empty destination.
Older SQL archives without the format marker require an empty destination.
Archives without usable version headers, or produced by a dump client newer than
the destination server, require a compatible backup/server or manual recovery.
Configuration-only legacy archives and archives without Caddy entries remain
supported. Restore preserves dedicated ownership and requires successful
setup/migrations before application startup. Configuration and proxy state are
restored separately from the database transaction; retain a verified backup before
recovery.

SELinux relabeling and fapolicyd trust refresh run before private service
activation. Trust covers immutable private executables/libraries and application
native addons, not mutable state. Only newly added TCP labels are recorded in
root-owned mode-0600 `/etc/heimdall-server/selinux-ports`; compatible preexisting
labels stay unowned. Failed ledger updates retain successful additions in
`selinux-ports.pending`; setup reconciles exact matching local labels on retry,
and RPM removal checks both ledgers. Removal affects only owned trust and port records. The
policy uses the existing Heimdall domain and stock PostgreSQL/HTTP domains.
Actual enforcing-host support must be validated on the deployment platform;
stock bundled runtimes do not establish FIPS validation.
