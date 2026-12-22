# RPM packaging references for heimdall-server

What to read before changing `packaging/rpm` or `apps/heimdall-ctl`. Every link was checked on
2026-12-03. Read in this order; each entry says what to take from it.

## For an AI agent reading this list

- **Read the pages themselves, not a summary of them.** Fetch each link in sections 1 and 2
  before proposing any change to the spec, the scriptlets or the SELinux policy.
- **`docs.fedoraproject.org` refuses some fetch tools** (it answers with a bot check, not the
  page). Plain `curl` works:
  `curl -sL https://docs.fedoraproject.org/en-US/packaging-guidelines/Node.js/`
- **The Fedora wiki page reads best as raw text.** Add `?action=raw` to its URL:
  `curl -sL 'https://fedoraproject.org/wiki/SELinux/IndependentPolicy?action=raw'`
- **The `src.fedoraproject.org/.../raw/...` links return the file as plain text**, so they can be
  fetched and read directly.
- **Answer the five questions at the end of this list**, from the pages, before starting work.
  If you cannot answer one, the page that covers it has not been read yet.
- **If a page cannot be fetched, say so.** Do not fill the gap from memory.

## 1. The packaging standard

1. **Fedora Packaging Guidelines** — <https://docs.fedoraproject.org/en-US/packaging-guidelines/>
   Read these sections: "Bundling and Duplication of System Libraries" (avoid bundling; declare
   what you must bundle), "Build Time Network Access" (the build has no internet),
   "Configuration Files" (`%config(noreplace)`, never under `/usr`), "Use rpmlint",
   "Test Suites" (`%check`).
2. **Scriptlets** — <https://docs.fedoraproject.org/en-US/packaging-guidelines/Scriptlets/>
   "All scriptlets MUST exit with the zero exit status"; scriptlets do not print messages to the
   user; use `%systemd_post`, `%systemd_preun`, `%systemd_postun_with_restart`.
3. **Systemd** — <https://docs.fedoraproject.org/en-US/packaging-guidelines/Systemd/>
   Where unit files go and how services are enabled.
4. **Users and Groups** — <https://docs.fedoraproject.org/en-US/packaging-guidelines/UsersAndGroups/>
   Service accounts come from a `sysusers.d` file, not a hand-written `useradd`.
5. **Node.js Packaging Guidelines** — <https://docs.fedoraproject.org/en-US/packaging-guidelines/Node.js/>
   The one that matters most here. Bundle the node modules, not the interpreter:
   `Requires: nodejs`, `BuildRequires: nodejs-devel`. Dependencies arrive as a separate source
   tarball because the build has no network. Licenses of bundled modules are listed.
6. **SELinux Independent Policy** — <https://fedoraproject.org/wiki/SELinux/IndependentPolicy>
   How to ship a policy module in a `-selinux` subpackage. It gives the exact spec text,
   including the scriptlets for daemons, the dependency from the main package
   (`Requires: (%{name}-selinux if selinux-policy-%{selinuxtype})`), port labelling, and the rule
   that custom interfaces "must be prefixed with ipp_".
7. **EPEL packaging** — <https://docs.fedoraproject.org/en-US/epel/epel-packaging/>
   Where Enterprise Linux differs from Fedora. Dependencies must be satisfiable from RHEL plus
   EPEL; newer Fedora macros reach EL through the `epel-rpm-macros` package.

## 2. A real package with the same shape as Heimdall

Fedora's Grafana package: a Go binary, a Node-built frontend, a systemd service and an SELinux
policy. It bundles no runtime, database or proxy.

- The spec — <https://src.fedoraproject.org/rpms/grafana/raw/rawhide/f/grafana.spec>
  Look at: the vendor tarball as `Source1`, the sysusers file, the systemd macros, the
  `-selinux` subpackage.
- How its vendor tarball is made — <https://src.fedoraproject.org/rpms/grafana/raw/rawhide/f/create_bundles.sh>
- Its frontend build — <https://src.fedoraproject.org/rpms/grafana/raw/rawhide/f/build_frontend.sh>
- Its sysusers file — <https://src.fedoraproject.org/rpms/grafana/raw/rawhide/f/grafana.sysusers>
- A small Node.js application built offline from vendored dependencies —
  <https://src.fedoraproject.org/rpms/nodejs-bash-language-server/raw/rawhide/f/nodejs-bash-language-server.spec>

## 3. What the distribution already ships

- **RHEL Application Streams Life Cycle** — <https://access.redhat.com/support/policy/updates/rhel-app-streams-life-cycle>
  Node.js 24 is in RHEL 8.10, 9.7 and 10.1. PostgreSQL 16 is in 8.10, 9.4 and 10.0;
  PostgreSQL 18 in 9.8 and 10.2. nginx 1.24 in 8.10; 1.26 in 9.6 and 10.0.
- **Rocky Linux AppStream metadata** (exact versions, what each package provides and installs) —
  <https://dl.rockylinux.org/pub/rocky/9/AppStream/x86_64/os/repodata/> and the same path for
  `8` and `10`. Checked 2026-12-02 and 2026-12-03 (Go again on 2026-12-22): Node.js 24.22.3 with
  npm, Go 1.27.5, a supported PostgreSQL and nginx are present on all three. On EL8 and EL9
  Node.js 24 is the module stream `nodejs:24`; on EL10 it is the package `nodejs24`, whose
  command is `/usr/bin/node-24`. A plain `dnf install postgresql-server` gives PostgreSQL 10 on
  EL8, 13 on EL9 and 16 on EL10; newer versions on EL8 and EL9 are module streams that must be
  enabled.
- **EPEL's yarn package** — <https://src.fedoraproject.org/rpms/yarnpkg/raw/epel9/f/yarnpkg.spec>
  Yarn 1.22.22. This repository uses Yarn 1 today and its packaging build script checks for
  exactly that version; the repository is moving to npm, which ships with Node.js on all three
  releases, so this entry becomes history.
- **EPEL 8 sysusers macros** — <https://src.fedoraproject.org/rpms/epel-rpm-macros/raw/epel8/f/macros.sysusers>

## 4. fapolicyd

- README — <https://github.com/linux-application-whitelisting/fapolicyd/blob/main/README.md>
  Default trust is `rpmdb,file`: files installed by an RPM are trusted automatically.
- Default RPM filter — <https://github.com/linux-application-whitelisting/fapolicyd/blob/main/init/fapolicyd-filter.conf>
  Most of `/usr/share` is skipped. It keeps `*.js` but not compiled `.node` addons, which is the
  only reason this package needs any fapolicyd handling.

## 5. Testing an RPM

- Fedora CI — <https://docs.fedoraproject.org/en-US/ci/>
- The generic tests Fedora runs on every RPM — <https://docs.fedoraproject.org/en-US/ci/generic_tests/>
  rpmlint, rpminspect, rpmdeplint, and installability (install, remove, update, downgrade).
- tmt, the test runner — <https://docs.fedoraproject.org/en-US/ci/tmt/> and
  <https://tmt.readthedocs.io/en/stable/>
  The same shell tests run in a container, a VM or on a host.

## 6. In the repository

- **The July 2026 spec that used distribution packages:** commit `35d47dee3`,
  `packaging/rpm/heimdall-server.spec`. It is on `origin/feat/rpm-integrated-install` and
  `origin/feature/fips-compliant-password-hashing`. The same commit holds the unit, launcher and
  setup helpers written for the system PostgreSQL and `/usr/bin/node`.
- **ADR-006, sections 14 to 16** (`docs/adrs/adr-006-fips-validated-password-hashing.md`, on
  the same two branches until it merges): the FIPS platform facts, including that Red Hat's
  Node.js uses the host's OpenSSL.
- **ADR-011** (`docs/adrs/adr-011-rpm-packaging-on-distribution-runtimes.md`): the packaging
  design, the open decisions and the phased plan.
- **The draft spec** (`packaging/rpm/draft/heimdall-server.spec`): the starting text for the
  rebuild, built from the July spec.
- **The layout** ([file layout reference](LAYOUT.md)): where the package puts every file, and the rule
  behind each location.

## After reading, you should be able to answer

Each answer is in the pages above; the section that holds it is named.

- Which parts of a Node.js application does the guideline allow a package to bundle, and which
  must come from the distribution? (Section 1: Node.js Packaging Guidelines.)
- Why can an RPM build not download anything, and how does Grafana's package get its
  dependencies instead? (Section 1: "Build Time Network Access"; section 2: `grafana.spec` and
  `create_bundles.sh`.)
- Which macros replace hand-written scriptlets for a service, a service account and an SELinux
  module? (Section 1: Scriptlets, Users and Groups, SELinux Independent Policy.)
- Where does Node.js 24 come from on EL8, EL9 and EL10, and what is different about EL10?
  (Section 3.)
- Why does fapolicyd need no help with RPM-installed files outside `/usr/share`? (Section 4.)
