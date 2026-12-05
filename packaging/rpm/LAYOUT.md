# Package and system layout

Where the `heimdall-server` RPM puts every file, and the rule behind each location. Use it when
adding a file to the package, a path to the CLI, or a file context to the SELinux policy.

**Status:** this is the target layout decided in
[ADR-011](../../docs/adrs/adr-011-rpm-packaging-on-distribution-runtimes.md) (D5). The package
built from this branch does not match it yet; [Differences today](#differences-today) lists
what changes, and the open points are under [Not settled yet](#not-settled-yet).

## The rules

The package follows the Filesystem Hierarchy Standard (FHS 3.0) as the
[Fedora Packaging Guidelines](https://docs.fedoraproject.org/en-US/packaging-guidelines/)
apply it. The links for each rule are in [the packaging references](REFERENCES.md).

- **Everything the package installs is under `/usr`, `/etc` or `/var`.** Nothing goes in
  `/usr/local`, `/opt`, `/srv` or `/home`. `/usr/local` belongs to the administrator for
  software installed by hand; `/opt` is for vendor add-on packages; the guideline has a section
  titled "No Files or Directories Under /srv, /usr/local, or /home/$USER".
- **Architecture-specific program files go in the application's directory under `/usr/lib`.**
  FHS 4.6: an application may use one subdirectory under `/usr/lib`, and its
  architecture-dependent data "must be placed within that subdirectory". The backend's
  `node_modules` contain compiled `.node` addons, so the backend lives here.
- **Read-only, architecture-independent data goes in `/usr/share`.** FHS 4.11. The built
  frontend is static files, so it lives here.
- **Programs run by other programs, not by people, go in `/usr/libexec`.** Guideline section
  "Libexecdir".
- **Configuration goes in `/etc` and is marked `%config(noreplace)`.** Nothing under `/usr` is
  marked `%config`.
- **State goes in `/var/lib`, logs in `/var/log`, small run-time files in `/run`.** FHS 5.8 and
  the guideline section "/run". `/run` is created at boot from a `tmpfiles.d` entry, not
  packaged as a directory.
- **`/usr` is read-only at run time.** The unit sets `ProtectSystem=strict`; the service can
  write only to its state and log directories.

## What the package installs

Paths are given as installed; the spec uses the macro in the last column.

| Path                                              | Contents                                                                                                                         | Owner and mode                            | Macro                               |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ----------------------------------- |
| `/usr/lib/heimdall-server/`                       | Backend: `apps/backend` (`dist`, `node_modules`, `config`, `migrations`, `seeders`, `db`) and the libraries it loads from `libs` | `root:root`, files 0644, directories 0755 | `%{_prefix}/lib/%{name}`            |
| `/usr/share/heimdall-server/`                     | Built frontend (static files); security samples (`40-heimdall.rules`, `SECURITY.md`)                                             | `root:root` 0644                          | `%{_datadir}/%{name}`               |
| `/usr/bin/heimdall-ctl`                           | The administration CLI, the one command operators run                                                                            | `root:root` 0755                          | `%{_bindir}`                        |
| `/usr/libexec/heimdall-server/`                   | Programs the unit and the CLI run: the service launcher, the migration helper                                                    | `root:root` 0755                          | `%{_libexecdir}/%{name}`            |
| `/usr/lib/systemd/system/heimdall-server.service` | The service unit                                                                                                                 | `root:root` 0644                          | `%{_unitdir}`                       |
| `/usr/lib/sysusers.d/heimdall-server.conf`        | The `heimdall` service account                                                                                                   | `root:root` 0644                          | `%{_sysusersdir}`                   |
| `/usr/lib/tmpfiles.d/heimdall-server.conf`        | Creates `/run/heimdall-server` at boot                                                                                           | `root:root` 0644                          | `%{_tmpfilesdir}`                   |
| `/usr/lib/firewalld/services/heimdall-server.xml` | firewalld service definition                                                                                                     | `root:root` 0644                          | `%{_prefix}/lib/firewalld/services` |
| `/etc/heimdall-server/`                           | Configuration directory                                                                                                          | `root:heimdall` 0750                      | `%{_sysconfdir}/%{name}`            |
| `/etc/heimdall-server/backend.env`                | Application settings and secrets; `%config(noreplace)`                                                                           | `root:heimdall` 0640                      | `%{_sysconfdir}/%{name}`            |
| `/etc/sysconfig/heimdall-server`                  | Service-level overrides; `%config(noreplace)`                                                                                    | `root:root` 0640                          | `%{_sysconfdir}/sysconfig`          |
| `/etc/rsyslog.d/30-heimdall-server.conf`          | Log routing; `%config(noreplace)`                                                                                                | `root:root` 0644                          | `%{_sysconfdir}/rsyslog.d`          |
| `/etc/logrotate.d/heimdall-server`                | Log rotation; `%config(noreplace)`                                                                                               | `root:root` 0644                          | `%{_sysconfdir}/logrotate.d`        |
| `/var/lib/heimdall-server/`                       | Application state                                                                                                                | `heimdall:heimdall` 0750                  | `%{_sharedstatedir}/%{name}`        |
| `/var/lib/heimdall-server/backups/`               | Backups written by `heimdall-ctl backup`                                                                                         | 0700                                      | `%{_sharedstatedir}/%{name}`        |
| `/var/log/heimdall-server/`                       | Log files                                                                                                                        | `heimdall:heimdall` 0750                  | `%{_localstatedir}/log/%{name}`     |
| `/usr/share/man/man1/heimdall-ctl*.1`             | Manual pages generated from the CLI                                                                                              | `root:root` 0644                          | `%{_mandir}/man1`                   |
| `/usr/share/man/man5/heimdall-server*.5`          | Manual pages for `backend.env` and the sysconfig file, converted at build time from the sources in `man/`                        | `root:root` 0644                          | `%{_mandir}/man5`                   |
| `/usr/share/man/man8/heimdall-server.8`           | Manual page for the service, converted at build time from the source in `man/`                                                   | `root:root` 0644                          | `%{_mandir}/man8`                   |
| `/usr/share/doc/heimdall-server/`                 | `README.md`, `CHANGELOG`                                                                                                         | `root:root` 0644                          | `%doc`                              |
| `/usr/share/licenses/heimdall-server/`            | `LICENSE.md`                                                                                                                     | `root:root` 0644                          | `%license`                          |

Created at boot, not packaged:

| Path                    | Contents             | Owner and mode           |
| ----------------------- | -------------------- | ------------------------ |
| `/run/heimdall-server/` | Small run-time files | `heimdall:heimdall` 0750 |

## The `heimdall-server-selinux` subpackage

Laid out as the
[SELinux Independent Policy](https://fedoraproject.org/wiki/SELinux/IndependentPolicy) guide
gives it.

| Path                                                              | Contents                                                                   |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `/usr/share/selinux/packages/targeted/heimdall_server.pp.bz2`     | The compiled policy module                                                 |
| `/usr/share/selinux/devel/include/distributed/heimdall_server.if` | The policy's interfaces, for other policies to use                         |
| `/var/lib/selinux/targeted/active/modules/200/heimdall_server`    | The loaded module (a `%ghost` entry; created when the module is installed) |

Every path in the first table needs a file context in `selinux/heimdall_server.fc`. When a path
here changes, change the context with it.

## What comes from other packages

The package installs none of these. `heimdall-ctl setup` configures them on the host; the exact
files it writes are fixed in Phase 3 of ADR-011.

| What                               | Where it lives                                        | Provided by                                                                                     |
| ---------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Node.js interpreter                | `/usr/bin/node` (EL8, EL9), `/usr/bin/node-24` (EL10) | `nodejs` from the `nodejs:24` stream (EL8, EL9); `nodejs24` (EL10)                              |
| PostgreSQL server and its data     | `/var/lib/pgsql/`                                     | `postgresql-server`: plain package on EL9 (13) and EL10 (16); the `postgresql:16` stream on EL8 |
| Reverse proxy                      | `/etc/nginx/`, or `/etc/caddy/`                       | `nginx` (default); `caddy` from EPEL (optional)                                                 |
| Firewall rules, SELinux port label | firewalld and SELinux stores                          | changed with `firewall-cmd` and `semanage`                                                      |

## Differences today

What the package built from this branch does differently, and what Phase 2 changes:

- The whole application tree is under `/usr/share/heimdall-server`. The backend moves to
  `/usr/lib/heimdall-server`; the frontend stays.
- Node.js, PostgreSQL, Caddy and nginx are installed under
  `/usr/libexec/heimdall-server/runtime/` with private units, accounts and state directories
  (`/var/lib/heimdall-postgresql`, `/var/lib/heimdall-nginx`, `/var/lib/heimdall-caddy`, and
  matching `/run` directories). All of that is removed.
- The launcher and the migration helper are in `/usr/bin` (`heimdall-server`,
  `heimdall-server-db-setup`, `heimdall-server-setup`).
- `/etc/yum.repos.d/heimdall-server.repo` is shipped. It is removed until a repository exists.
- fapolicyd trust entries are added by scriptlets, because fapolicyd's RPM trust skips most of
  `/usr/share`. With the compiled files under `/usr/lib` the entries are not needed.
- The service account's home directory is `/usr/share/heimdall-server`.
- Backups go to `/var/backups/heimdall-server` and logs to `/var/log/heimdall-server-journal`.

## Not settled yet

- **The launcher's location.** This page puts it in `/usr/libexec/heimdall-server/` because the
  unit runs it and operators do not. Today it is `/usr/bin/heimdall-server`.
- **How the backend finds the frontend.** The backend serves `dist/frontend` relative to its
  own tree (`apps/backend/src/app.module.ts`). With the frontend in `/usr/share`, the package
  needs a relative symbolic link at `/usr/lib/heimdall-server/dist/frontend`, or the path made
  configurable.
- **Owner of the backups directory.** `heimdall` in the July package, `root` on this branch.
  Backups hold the database and `backend.env`.
- **The service account's home directory.** It has to move off `/usr/share/heimdall-server`;
  `/var/lib/heimdall-server` is the usual choice.
- **Where setup puts TLS certificates and the proxy configuration.** Fixed in Phase 3.
