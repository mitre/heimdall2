# ADR-011: Package heimdall-server as a Standard RPM on Distribution Runtimes

**Status:** Proposed
**Date:** 2026-12-03
**Author:** Aaron Lippold
**Branch:** `feat/rpm-packaging`, pull request #8828
**Epic:** `heimdall2-lmnv`
**Related:** ADR-006 §14 to §16 (see "Relationship to ADR-006")

Evidence markers: **(V)** verified, with how it was checked; **(U)** not verified. (ADR-006 uses
the same two letters in square brackets.)

## Context

`heimdall-server` is delivered to RHEL-family hosts (EL8, EL9, EL10; x86_64 and aarch64) as an
RPM. Many target sites are disconnected, run SELinux enforcing, fapolicyd and FIPS mode, and
patch from mirrored Red Hat repositories.

The packaging has had two designs.

- **July 2026, commit `35d47dee3`.** A 399-line spec that used the distribution's packages:
  `Requires: nodejs >= 22`, `Recommends: postgresql-server`, `postgresql` and `caddy`, the
  `%systemd_post` and `%systemd_preun` macros, a service unit ordered after `postgresql.service`
  and a launcher that runs `/usr/bin/node`. Setup of the system PostgreSQL (`postgresql-setup`,
  one `scram-sha-256` line in `pg_hba.conf`, the role and the database) lived in shell helpers.
  **(V)** read from the commit.
- **October 2026 onward, the spec on `feat/rpm-packaging` today.** An 880-line spec, replaced in
  `408e85d5e` (2026-10-12) and `ca42fc3de` (2026-10-14), that carries Node.js, PostgreSQL, Caddy
  and nginx inside the package (`Provides: bundled(nodejs)`, `bundled(postgresql)`,
  `bundled(caddy)`, `bundled(nginx)`), compiles PostgreSQL and nginx from source during the build
  (`./configure` at lines 219 and 226), ships three private service units
  (`heimdall-postgresql`, `heimdall-nginx`, `heimdall-caddy`) and uses no systemd macros. **(V)**
  read from the spec and the unit files.

The second design is not only in the spec. The files the spec installs were changed with it
**(V)** (compared with `35d47dee3`, 2026-12-03):

- `heimdall-server.service` is ordered after `heimdall-postgresql.service` and its
  `ExecStartPre` tests for `/usr/libexec/heimdall-server/runtime/node/bin/node`. In July it was
  ordered after `postgresql.service` and tested for `/usr/bin/node`.
- `heimdall-postgres-setup.sh` (177 lines in July), `heimdall-configure.sh` (167) and
  `heimdall-setup.sh` (501) are now stubs of 4 to 6 lines; their work moved into
  `heimdall-ctl setup`, which creates and runs the private services.
- `heimdall-Caddyfile` went from 41 lines to 13.

So replacing the spec alone does not restore the first design. The unit, the launcher, the
helpers and `heimdall-ctl setup` all have to be reworked with it.

Every review of PR #8828 up to 2026-12-02 worked inside the second design and looked for defects
in it. None compared it with the first design or with the packaging standard. This ADR exists so
that comparison is written down once, in the repository, where the people doing the work can
read it.

Forces:

- **The standard.** The Fedora Packaging Guidelines say to avoid bundling, to build with no
  network access, to use the systemd, sysusers and SELinux macros, and that scriptlets exit zero.
  The Node.js guideline is specific: bundle the node modules, not the interpreter
  (`Requires: nodejs`, `BuildRequires: nodejs-devel`). **(V)** read 2026-12-02; links under
  "What to read".
- **Nothing needs bundling.** RHEL-family 8, 9 and 10 ship Node.js 24.22.3 with npm, Go 1.27.5,
  a PostgreSQL the application supports (13 to 18) and nginx. **(V)** see "Verified
  facts", including which of these need a module stream enabled.
- **Patching.** A runtime inside the package is updated only by a new Heimdall RPM. The
  packaging README says so: "update them through new Heimdall RPMs". A distribution runtime is
  updated by the site's normal errata process.
- **FIPS.** The packaging README states "Stock bundled runtimes do not establish FIPS
  validation." ADR-006 §15 records that Red Hat's Node.js is a shared-OpenSSL build that takes
  the host's FIPS provider. **(V)** for the UBI 9 Node 22 container; **(U)** for the RHEL Node 24
  package, which goes on the host-check list.
- **Disconnected sites.** These sites already mirror the distribution's repositories; that is
  how every other package on the host arrives.

## Decision

Rebuild the package to the Fedora packaging standard, starting from the July spec. Direction set
by Aaron Lippold on 2026-12-02.

1. **Runtimes come from the distribution.** Node.js by `Requires: nodejs(engine) >= 24.22.1`;
   PostgreSQL and the reverse proxy as distribution packages, weak dependencies so that an
   external database or proxy remains possible. No runtime tarballs, no `bundled()` provides for
   runtimes, and no third-party software compiled in `%build`.
2. **The package builds two things only:** the application (frontend, backend and its
   `node_modules`, which is the bundling the Node.js guideline allows) and the `heimdall-ctl`
   administration CLI.
3. **The build is offline.** Every JavaScript and Go dependency arrives in a vendor tarball
   listed as a `Source`, produced ahead of the build by one script. `rpmbuild` runs with the
   network disabled.
4. **Standard macros, not hand-written scriptlets:** `%systemd_post`, `%systemd_preun`,
   `%systemd_postun_with_restart`; a `sysusers.d` file for the service account; the SELinux
   policy in a `-selinux` subpackage built as the SELinux Independent Policy guide's daemon
   example shows, with custom interfaces renamed to the `ipp_` prefix that guide requires.
5. **`heimdall-ctl` stays in this repository** at `apps/heimdall-ctl`, is compiled in `%build`
   and carries the application's version from the root `VERSION` file. (Decided earlier; this
   replaces ADR-006 §14 on that point.)
6. **Ordinary packaging hygiene:** configuration under `/etc` as `%config(noreplace)`, nothing
   marked `%config` under `/usr`, a real `%check`, and `rpmlint` run on the spec and the built
   packages with every waiver justified in `.rpmlintrc`.
7. **The model package is Fedora's `grafana.spec`,** which has the same shape: a Go binary, a
   Node-built frontend, a systemd service and an SELinux policy, with a vendor tarball and no
   bundled runtime, database or proxy.

8. **`heimdall-ctl` can configure everything Heimdall needs on the host, and can repair it.**
   (Ruled 2026-12-03.) With distribution packages that means setup manages the system
   services, as the July helpers did: it runs `postgresql-setup` when no cluster exists, makes
   the `pg_hba.conf` and `postgresql.conf` changes the application's login needs, creates the
   role and database, writes the proxy's configuration and enables the services. **(V)** July
   behaviour read from `35d47dee3`. An operator who installs the package and runs
   `heimdall-ctl setup` ends with a working Heimdall, and running it again puts a broken
   configuration right. External database and external proxy modes remain for sites that run
   those themselves. The two narrower options considered were: setup touches only files
   Heimdall owns (socket peer authentication, a proxy drop-in); and setup configures Heimdall
   only, leaving the database and proxy to the operator.

9. **The repository moves from Yarn 1 to npm.** (Approved 2026-12-03.) The package build then
   installs dependencies with npm, which ships with Node.js on all three releases, so the build
   needs nothing from EPEL, and Fedora's own Node.js tooling, which assumes npm, becomes
   usable. The migration covers the whole repository, not only the packaging, and is done
   on this branch as the first phase of the work; the vendor bundle and the spec's build steps are
   written for npm, after it.

Earlier decisions this work is built on, recorded on epic `heimdall2-lmnv`:

- The Go CLI stays and ships in the RPM (2026-11-30, 2026-12-01).
- `reset-password` runs on the application's own runtime as the administrative entry point,
  and the Go CLI wraps it (2026-12-01).
- mise and linting come first (2026-12-01). Whether that still precedes Phase 1 is listed
  under Phase 0; `rpmbuild` itself uses the distribution's toolchain, and mise covers
  development and CI.
- No package-manager change in this pull request (2026-12-01). Superseded by Decision 9.
- Qualification on a FIPS-mode host is required before sign-off.
- RPM tests have their own guide and stay separate from the CLI's Go tests (stated
  2026-12-02).

The starting text is `packaging/rpm/draft/heimdall-server.spec`. It has not been parsed or built.

## Rulings on the open decisions

Ruled by the owner on 2026-12-03 unless another date is given. The D numbers are kept because
the tracking checklist and the cards refer to them.

- **D1. Where the rework lands.** On `feat/rpm-packaging`, pull request #8828, as decided on
  2026-12-01. The pull request's author and reviewer have been told of the change of direction.
- **D2. EL8.** Supported. It is built last (EL9, then EL10, then EL8) so it never blocks the
  other two. Its costs: `gcc-toolset-13` and Python 3.9 to build the native addons; module
  streams for Node.js, PostgreSQL and nginx; systemd 239 ignores four of the unit's hardening
  settings; the older SELinux base policy (interfaces wrapped in `ifndef`); the sysusers macros
  come from `epel-rpm-macros`.
- **D3. Proxy.** nginx is the default that setup installs and manages, so a default install
  needs no repository beyond the distribution's. Caddy (EPEL) stays supported. If Caddy fails
  the FIPS host check in Phase 5, it is dropped then.
- **D4. Package manager.** npm (Decision 9). The migration is done inside this work, on this
  branch. mise for the development and CI toolchain is done with it, in the same pass over the
  workflow files (this replaces the 2026-12-01 order "mise and linting first"). The lint
  sweeps (shellcheck, actionlint, gosec, zizmor) run in Phase 4, after the rebuild has deleted
  the old scripts; from the first commit, every new or rewritten file is lint-clean when
  written. The repository-wide ESLint reformat of the application code is not part of this
  work (ruled 2026-12-04; see "OUT of scope").
- **D5. Install location: the package follows the filesystem standard in full.** The backend
  code and its `node_modules`, which include compiled `.node` addons, move from
  `/usr/share/heimdall-server` to `/usr/lib/heimdall-server`; the built frontend, which is
  static and architecture-independent, stays under `/usr/share/heimdall-server`, as Fedora's
  Grafana package does with its static files. FHS 3.0 section 4.6: an application may use one
  subdirectory under `/usr/lib`, its architecture-dependent data "must be placed within that
  subdirectory", and architecture-independent static files "must be placed in /usr/share".
  fapolicyd's RPM trust then covers the compiled files, so the fapolicyd scriptlets and the
  `heimdall-ctl fapolicyd` command are removed, subject to the Phase 5 host check. Every path
  the package installs or uses, with the rule behind it, is listed in
  `packaging/rpm/LAYOUT.md`. Nothing goes in `/usr/local`, `/opt`, `/srv` or `/home`; the
  Fedora guideline reserves those for the administrator and for vendors.
- **D6. Setup scope.** Decision 8 (2026-12-03).
- **D7. Upgrades and the owner items in the spec.**
  - **Upgrade flow.** A package upgrade only replaces files and leaves the service stopped. The
    operator then runs `heimdall-ctl setup`, which backs up, migrates and starts, in that order,
    and refuses to migrate if the backup fails. Scriptlets stay minimal and print nothing, as
    the Scriptlets guideline asks; the unit's status tells the operator what to run. This
    replaces the backup attempt in `%pre`, the banners in `%post` and the `RESTART_ON_UPGRADE`
    switch.
  - **The `.repo` file** is not shipped until a repository exists. It comes with the signing
    and publishing work (card `heimdall2-lmnv.56`).
  - **The `License:` line** stays exactly as it is. A factual list of the licenses of the node
    and Go modules the package ships is to be produced for the owner first; any change to the
    line is the owner's wording.
- **D8. Disconnected installs.** The artifact is the Heimdall RPMs, their checksums, and a
  documented list of what the host needs from its distribution mirror (packages and module
  streams). No bundle of dependency RPMs.
- **D10. PostgreSQL and nginx versions.** Each release's full-life package, by Red Hat's
  Application Streams life cycle page **(V)**: on EL9 the plain PostgreSQL 13 and nginx 1.20;
  on EL10 the plain PostgreSQL 16 and nginx 1.26; on EL8, where the defaults (PostgreSQL 10,
  nginx 1.14) are retired and the full-life PostgreSQL 12 is below the application's minimum,
  the `postgresql:16` and `nginx:1.24` streams, which run to May 2029. `heimdall-ctl setup`
  enables those two streams on EL8. The `nodejs:24` stream on EL8 and EL9 has to be enabled by
  the operator before the package can be installed at all, because the package depends on it;
  the installation instructions say so. External databases remain anything from 13 to 18.

- **D9. How the shipped `heimdall-ctl` meets FIPS: Go's native FIPS 140-3 module.** The CLI is
  built with the Go Cryptographic Module selected at build time (`GOFIPS140`), which needs no
  cgo, so the binary stays static, and which turns FIPS 140-3 mode on by default in the built
  program. From Go's FIPS 140-3 documentation, read 2026-12-03 **(V)**: module v1.0.0 is
  covered by CMVP certificate #5247 and is available from Go 1.24.8, 1.25.2 and 1.26, which
  includes the distribution's Go on all three releases (1.27.5); module v1.26.0
  (certificate #5581) needs Go 1.26.12 or 1.27.5, and the distribution ships 1.27.5 on all
  three releases (checked 2026-12-22).
  `crypto/fips140.Enabled` reports whether the mode is active, which is what
  `heimdall-ctl status` shows. The unused `build-fips` target (boringcrypto), which Go's
  documentation says is incompatible with the native mode, is removed. The alternative
  considered was Red Hat's Go toolset routing cryptography to the host's OpenSSL through cgo.
  Still to verify before the claim is written anywhere **(U)**: that the distribution's
  `golang` package accepts `GOFIPS140`; that RHEL on x86_64 and aarch64 is among certificate
  #5247's tested operating environments; and the exact wording documents may use, which is the
  owner's. Cards `heimdall2-lmnv.19` (verification and wording) and `.20` (the build).

## Open decisions

None. D1 to D10 are ruled above; what remains to verify for each is listed with it.

## Alternatives considered

### Alternative A: Keep the bundled design (do nothing)

One self-contained package: the same PostgreSQL 18 and the same proxy on every release, no
dependence on module streams or EPEL, and a disconnected install from a single file.

- **Pros:** uniform runtime versions across EL8, EL9 and EL10; no host repository configuration.
- **Cons:** departs from the packaging standard on bundling, on network access and on compiling
  third-party software in the build; runtimes are patched only by new Heimdall releases; the
  package's own README says the bundled runtimes do not establish FIPS validation; three extra
  service units, an 880-line spec and private-runtime modes throughout the CLI; a class of
  defects that exists only because of the private services (tracking checklist, Phase 2,
  "confirm gone").
- **Why rejected:** every runtime it bundles is already shipped and maintained by the
  distribution at a version the application accepts.

### Alternative B: The July spec unchanged

- **Pros:** already uses distribution runtimes and the systemd macros; smallest change.
- **Cons:** `%build` runs `yarn install` against the network; the CLI is a prebuilt
  architecture-specific binary (`Source15`), so a source RPM cannot be rebuilt on another
  architecture; the account is created with `useradd`; the SELinux policy is in the main package.
- **Why rejected:** it is the right design with four mechanics short of the standard. This ADR
  is that spec with those four corrected.

### Alternative C: Submit the package to EPEL

- **Pros:** distribution-grade review and build infrastructure.
- **Cons:** needs a `Provides: bundled(npm(...))` manifest and a package sponsor (ADR-006 §14).
- **Why not now:** the offline build removes the mechanical blocker ADR-006 named, but the rest
  is out of scope. This design does not rule it out later.

## Consequences

**What becomes easier:**

- Security updates for Node.js, PostgreSQL, OpenSSL and the proxy arrive through the site's
  normal patching.
- FIPS posture follows the host: one OpenSSL, Red Hat's.
- The spec, the service units and the CLI shrink; a source RPM rebuilds on either architecture.
- The package can be checked with the tools every RPM is checked with (`rpmlint`,
  install, upgrade and erase runs).

**What becomes harder:**

- Runtime versions differ by release (a plain install gives PostgreSQL 10 on EL8, 13 on EL9 and
  16 on EL10; newer streams exist on EL8 and EL9), so the PostgreSQL version differs by release (D10)
  and the test
  matrix must cover each.
- EL8 and EL9 deliver Node.js 24 as the `nodejs:24` module stream, which the host and the build
  root must enable; EL10 installs the interpreter as `/usr/bin/node-24`.
- Setup edits configuration that belongs to the system PostgreSQL and proxy packages
  (Decision 8), so it must not disturb other software using them.
- The npm migration (Decision 9) has to land before the vendor bundle and the spec's build
  steps can be final. It touches the root scripts (9 of 14 call yarn), 10 workflows (43
  lines), both Dockerfiles, `lerna.json`, two library `package.json` files and the docs: 42
  tracked files mention yarn, not counting `yarn.lock`. **(V)** counted 2026-12-03.

**Risks:**

- **The draft spec does not build as written.** Mitigation: Phase 1 proves it on one release
  before anything else is planned in detail.
- **The CLI rework is larger than expected.** A rough count finds "bundled" on 207 non-test
  lines across 15 CLI files (121 in `setup.go`) and in 19 of the 34 RPM test files. Mitigation:
  Phase 1 ends with a measured inventory, and Phase 3 is carded from it.
- **Work continues on the bundled design in parallel.** Mitigation: D1 comes first.
- **Upgrades from a bundled-design install.** Nothing has been published, so there is no
  installed base to migrate. If that changes before merge, a migration path becomes in scope.

## Implementation plan

### Scope

**IN scope:**

- The spec, service unit, launcher, sysusers file and SELinux subpackage for the design above.
- Moving the repository from Yarn to npm, and the toolchain to mise (D4).
- The vendor-bundle script and an offline build.
- Reworking `heimdall-ctl` and the RPM tests for distribution runtimes.
- Every finding from the 2026-12-02 review, the open cards and the epic's earlier notes. The
  tracking checklist lists each one once, under the phase that fixes it; the phases below name
  only the main ones.
- Host qualification: SELinux enforcing, FIPS mode, fapolicyd, x86_64.

**OUT of scope:**

- Signing and publishing releases; COPR; the release `.repo` contents (ADR-006 §14, card
  `heimdall2-lmnv.56`).
- Submitting to EPEL.
- Migration from a bundled-design install.
- The repository-wide ESLint reformat of the application code. On 2026-12-04 the root lint
  run reported 63,686 errors in tracked files, 59,604 of them auto-fixable and most of them
  formatting (quotes, trailing commas, object layout); 42,749 are in
  `libs/hdf-converters/src`. That reformat is its own piece of work (card `heimdall2-fhtn`).
  Until it lands, the root `lint:ci` script keeps its `|| true`, and this work's lint rule
  is: every new or changed file is lint-clean, and the lint run completes without crashing.

### Quality standards (inherited by every card)

- **Use what RPM and the distribution provide.** A macro before a hand-written scriptlet; a
  distribution package before a download; `postgresql-setup`, `semanage` and `firewall-cmd`
  before a reimplementation.
- **Question the design first.** Before changing a file, read its history and the guideline
  that governs it. A departure from the standard is the first thing reported, not a footnote.
- **Follow the existing test layers.** CLI changes follow `apps/heimdall-ctl/docs/testing.md`
  (failing test first, mutation-checked). RPM behaviour is tested by the suite in
  `packaging/rpm/tests`, kept separate from the CLI's Go tests.
- **Standard tools before custom tests** (ruled 2026-12-03). A check that `rpmlint`,
  `rpminspect` or a tmt plan already makes is that tool's configuration, not a script of ours,
  as in Fedora's own packaging: its grafana and postgresql16 packages run their tests with tmt
  and keep no folder of custom test scripts. What no standard tool covers stays a custom test,
  in shell by default, or in Python with the standard library only where it parses JSON, spec
  files or tarballs.
- **Test strategy per layer.** Spec: `rpmspec` parse, offline `rpmbuild`, `rpmlint`.
  Scriptlets and file layout: install, upgrade and erase in a container. CLI: Go unit and
  functional tests. Host policy (SELinux, fapolicyd, firewalld, FIPS): a real host; a container
  result is not evidence for these.
- **Security in every card, not at the end.** Root never acts on a path a service account
  controls; secrets never appear in arguments, logs or process listings; nothing is downloaded
  without verification; configuration files are parsed as data, never executed.
- **Verification commands are sourced from CI,** not composed for the card.
- **Procedures follow the ASD-STE100 writing rules** (ruled 2026-12-05). This covers the text an
  administrator follows: the man pages, the install, upgrade and removal steps, and the setup
  sections of the READMEs. One instruction per sentence, written as a command. Active voice and
  simple tenses. At most 20 words in a procedural sentence and 25 in a descriptive one. One
  term for each thing and each action, used the same way everywhere. This is the standard's
  writing rules only: its controlled dictionary is not checked word by word, so the documents
  make no claim of compliance. Design reasoning in an ADR, code, commit messages and card notes
  are outside the rule, and a document is brought into line when a card already changes it.
- **Not applicable:** accessibility and frontend performance (no UI changes); database
  migrations (no schema changes).

### Shared abstractions (built first)

- **The vendor-bundle script** is the only place that knows which package manager fills the
  bundle (npm, Decision 9). Whether Fedora's `nodejs-packaging-bundler` can produce it for a
  workspace repository is checked first **(U)**.
- **One definition of the Node.js interpreter path** (`/usr/bin/node`, or `/usr/bin/node-24` on
  EL10), used by the spec, the launcher and the unit.
- **One RPM test-target guard** for "this is a disposable test host" (card `heimdall2-lmnv.55`),
  used by every destructive test.
- **One set of database and proxy mode names** in the CLI, replacing `bundled`.

### Phases

The cards are on epic `heimdall2-lmnv`. Ruled 2026-12-03: every existing card whose topic still
stands was rewritten for this design at once, not phase by phase; the toolchain, Phase 1 and
the backbone of Phase 2 were carded new. The `heimdall-ctl` rework in Phase 3 is carded from
the Phase 1 inventory by a planning card, because it cannot be sized before the inventory
exists. Tracking-checklist lines with no card yet are carded when their phase starts. Because
cards written ahead go stale, each card is re-read against the code and this ADR before work on
it starts.

#### Phase 0: Agree and record (no code)

- [x] The open decisions ruled (D1 to D10).
- [x] The pull request's author and reviewer told of the change of direction.
- [ ] This ADR reviewed and its status set.
- [x] The 44 open cards triaged (2026-12-03): 8 closed (2 overtaken by this design, 6 already
      done or settled on the branch), 35 rewritten for this design, 16 new cards added, and
      `heimdall2-lmnv.58` held until Phase 2 removes its code.
- [x] Tracking issue posted, ordered by these phases: mitre/heimdall2 issue #9088.
- [ ] A factual list of the licenses of the node and Go modules the package ships, for the
      owner (D7).

#### Toolchain: npm and mise (first; blocks the build steps of Phase 1)

Done on this branch, in one pass over the root scripts, the workflows and the Dockerfiles.

- [ ] `package-lock.json` replaces `yarn.lock`; the workspaces stay `apps/*`, `libs/*`, `test`;
      the one Yarn resolution (`fast-glob` 3.3.3) becomes an npm override.
- [ ] Root and library `package.json` scripts, `lerna.json`, `Procfile`, `cmd.sh`, both
      Dockerfiles, the 10 workflows and the developer documentation use npm. No tracked file
      outside history and changelogs mentions yarn.
- [ ] Node.js, Go and the lint tools are pinned in `mise.toml` with a checksummed lock, and
      every workflow takes its toolchain from mise (cards `heimdall2-lmnv.46`, `.47`).
- [ ] Proof: on npm, a clean install, the build, lint and every test suite pass; the
      application runs; the container image builds.

#### Phase 1: Prove the path on EL9 (build steps blocked by the toolchain phase)

The unit, launcher and db-setup rework and the inventory do not depend on the package manager
and can start at once. The vendor bundle, the spec's `%build` and the offline build are written
for npm; the draft spec's Yarn commands are replaced then.

The reworked files live beside the draft spec in `packaging/rpm/draft` until Phase 2 swaps them
in, so the existing build keeps running in the meantime.

**Files:**

- Create: `packaging/rpm/scripts/create-vendor-bundle.sh`
- Create: `packaging/rpm/draft/heimdall-server.service`, `packaging/rpm/draft/heimdall-server.sh`,
  `packaging/rpm/draft/heimdall-db-setup.sh` (from the July versions at `35d47dee3` and the
  current ones)
- Modify: `packaging/rpm/draft/heimdall-server.spec`, `packaging/rpm/Makefile`
- Test: a container build script under `packaging/rpm/tests`

**Acceptance criteria:**

- [ ] The unit is ordered after `postgresql.service` and its pre-start check and the launcher
      use the distribution's Node.js interpreter, through the one shared definition of its path.
- [ ] The launcher and `heimdall-db-setup.sh` read `backend.env` as data, not as shell
      (card `heimdall2-lmnv.45`; these files are rewritten here, so the defect is fixed here).
- [ ] Nothing in the draft package refers to `/usr/libexec/heimdall-server/runtime`, to a
      private service unit, or to a retired helper stub.
- [ ] `rpmspec -P` parses the spec on Rocky Linux 9.
- [ ] `rpmbuild` completes with the container's network disabled, using only the source and
      vendor tarballs.
- [ ] `rpmlint` runs on the spec and both built packages; every remaining message is fixed or
      waived with a reason.
- [ ] The package installs with `dnf` on a clean Rocky Linux 9 container with `nodejs:24`
      enabled, pulling Node.js from the distribution; whether `dnf` enables the stream by itself
      is recorded.
- [ ] The application starts under its unit against the distribution's plain PostgreSQL 13 and
      answers on its port. The test creates the role and database by hand; `heimdall-ctl setup`
      is reworked in Phase 3.
- [ ] A written inventory of what in `apps/heimdall-ctl` and `packaging/rpm/tests` depends on
      the bundled runtimes, by file, with the size of each change.

**Verification:** fixed when the phase starts; it must run the build with no network.

#### Phase 2: Complete the package (blocked by Phase 1)

- [ ] The new spec replaces `packaging/rpm/heimdall-server.spec`; the runtime sources, private
      units, `runtime-lock.json` and the toolchain downloads are deleted.
- [ ] The layout in `packaging/rpm/LAYOUT.md` is what the package installs (D5): code under
      `/usr/lib/heimdall-server`, static files under `/usr/share/heimdall-server`; the fapolicyd
      scriptlets go.
- [ ] sysusers file, `-selinux` subpackage with `ipp_`-prefixed interfaces, `%check`.
- [ ] Upgrade flow (D7): scriptlets only replace files, print nothing and leave the service
      stopped until setup has migrated; no backup in `%pre`, no banners, no
      `RESTART_ON_UPGRADE`; no `.repo` file.
- [ ] Builds and installs on EL10 (interpreter `/usr/bin/node-24`), then on EL8 (D2).
- [ ] Each "confirm gone" item in the tracking checklist confirmed gone, or kept with a reason.

#### Phase 3: Rework `heimdall-ctl` for distribution runtimes (blocked by Phase 2)

- [ ] The private-runtime modes are removed. `heimdall-ctl setup` on a clean host ends with a
      working Heimdall (Decision 8): nginx by default, Caddy on request (D3); the release's
      PostgreSQL and nginx, with the `postgresql:16` and `nginx:1.24` streams enabled on EL8
      (D10).
- [ ] On upgrade, setup backs up, then migrates, then starts, and refuses to migrate when the
      backup fails; this covers an install whose services were stopped (D7; card
      `heimdall2-lmnv.28`).
- [ ] Setup is safe to run again: a second run changes nothing on a healthy host and restores
      a host whose database access, proxy configuration or services have been broken.
- [ ] Every change setup makes to a file another package owns is made once, is marked as
      Heimdall's, and the original is saved first.
- [ ] The setup logic is in `heimdall-ctl`; the July shell helpers are the record of what setup
      did, not code to restore.
- [ ] The retired helper stubs (`heimdall-postgres-setup.sh`, `heimdall-configure.sh`) and their
      `Source` lines are removed; `heimdall-setup.sh` is kept or removed with them.
- [ ] `reset-password` runs on the application's runtime with the CLI as a wrapper: masked
      prompt, password by standard input, no hash in the process list, existing sessions ended.
- [ ] The tracking checklist's Phase 3 findings fixed on the reworked code: restore
      confirmation, restore target and `backend.env` handling; restoring a pre-upgrade backup
      onto a migrated database; the external-proxy firewall rule; firewalld cleanup on erase;
      the md5-verifier check for external databases; SELinux port labels and booleans on
      failure; the proxy configuration setup writes (IPv6, ACME contact).

#### Phase 4: Tests and CI (blocked by Phase 3)

- [ ] An RPM testing guide exists, and whether tmt runs the suite is decided.
- [ ] The RPM tests run against the new design; the two assertions that cannot fail are fixed.
- [ ] CI runs install, upgrade, erase, backup and restore, and a failed-migration case, on each
      release's PostgreSQL.
- [ ] The lint sweeps: shellcheck, actionlint, golangci-lint, gosec and zizmor run in CI with
      their findings fixed (D4).
- [ ] CI builds the disconnected-install artifact: the RPMs, checksums and the dependency list
      (D8).

#### Phase 5: Host qualification (blocked by Phase 4)

- [ ] SELinux enforcing run, FIPS-mode run and fapolicyd run on RHEL hosts, x86_64 included.
- [ ] The RHEL Node.js 24 package confirmed as a shared-OpenSSL build using the host's FIPS
      provider.
- [ ] `heimdall-ctl` in FIPS mode (D9), and proxy TLS in FIPS mode for nginx and for Caddy (D3).
- [ ] fapolicyd trusts the files under `/usr/lib/heimdall-server` with no entries of ours (D5).
- [ ] The test-host definition (`packaging/test-infra/fips-ec2` on the FIPS branch) available to
      this work.

#### Phase 6: Merge readiness (blocked by Phase 5)

- [ ] Man pages and the packaging README match the shipped behaviour.
- [ ] Review threads answered; SonarCloud and GitGuardian findings resolved.
- [ ] The backend items in the tracking checklist fixed.
- [ ] The branch is up to date with `master`.
- [ ] ADR-006 §14 updated to point here (on the FIPS branch).

### How the work is recorded across sessions

- **This ADR:** the design and the rulings. Each decision is recorded here once.
- **The tracking issue:** the checklist by phase; each line names its card or its source.
  Every finding appears there once. It is mitre/heimdall2 issue #9088.
- **The board:** cards for the current phase, evidence in card notes, and one state note on
  epic `heimdall2-lmnv` rewritten at the end of every session (where the work is, the next
  card, open decisions).

## Relationship to ADR-006

ADR-006 (password hashing by a FIPS 140-3 validated module) holds packaging material in §14 to
§16. It is on `feature/fips-compliant-password-hashing`, not on this branch.

- **Superseded by this ADR:** §14 "Why the CLI stays separate" and rejected alternative 7 (the
  CLI is in this repository); the `HEIMDALL_CLI_REF` clone and the prebuilt `Source15` binary
  (the CLI is compiled in `%build`); the statement that `%build` needs network access.
- **Still authoritative:** §14 on distribution (COPR, GitHub Releases, signing with RSA, the
  air-gapped bundle); §15 on FIPS and the platform; §16 on PostgreSQL password verifiers.
- **To correct there:** §16's "RHEL 8 AppStream (Postgres 13)". RHEL 8's default stream is
  PostgreSQL 10; 13 is the ordinary package on EL9. Compare the PostgreSQL 16.16 found in
  Rocky Linux 8's AppStream metadata.

## Verified facts

Checked 2026-12-02 against the AppStream repository metadata of Rocky Linux 8, 9 and 10. Red
Hat's own repositories were not queried; Red Hat's Application Streams page agrees on Node.js 24
(RHEL 8.10, 9.7, 10.1). Re-check before relying on a version.
The `golang` versions were checked again on 2026-12-22 with `dnf` in Rocky Linux 8, 9 and 10
containers.

- **EL8:** `nodejs`, `nodejs-devel` 24.22.3 and `npm` 11.19.1 from module stream `nodejs:24`
  (the default stream is 10); `/usr/bin/node`; `golang` 1.27.5; `rpmlint` 1.10. PostgreSQL
  and nginx are module streams too: the defaults are `postgresql:10` and `nginx:1.14`, and the
  newest are `postgresql:16` (16.16) and `nginx:1.24` (1.24.0). **(V)**
- **EL9:** the same Node.js packages from module stream `nodejs:24` (no default stream);
  `/usr/bin/node`; `golang` 1.27.5; `rpmlint` 1.11. The ordinary packages are PostgreSQL 13.23
  and nginx 1.20.1; newer ones are module streams, up to `postgresql:18` (18.7) and
  `nginx:1.26` (1.26.3). **(V)**
- **EL10:** `nodejs24`, `nodejs24-devel`, `nodejs24-npm` as ordinary packages; the interpreter
  is `/usr/bin/node-24` only; both `nodejs-devel` (Node.js 22) and `nodejs24-devel` provide
  `nodejs-devel`, so the requirement must carry a version; `golang` 1.27.5; PostgreSQL 16.16
  and nginx 1.26.3 as ordinary packages, with no module streams; `rpmlint` in EPEL only. **(V)**
- **What a plain `dnf install postgresql-server` gives (V, 2026-12-03, same metadata):**
  PostgreSQL 10 on EL8, 13 on EL9, 16 on EL10. The application needs 13 or newer, so EL8 must
  have a newer `postgresql` stream enabled; a plain `dnf install nginx` gives 1.14 on EL8 and
  1.20 on EL9.
- **Requirements met everywhere:** `package.json` needs Node.js 24.22.1 or newer;
  `apps/heimdall-ctl/go.mod` needs Go 1.27.5. **(V)**
- **EPEL:** Caddy is the only runtime package that needs it. `yarnpkg` 1.22.22 is in EPEL 8, 9
  and 10. The sysusers macros for EL8 are in `epel-rpm-macros`. **(V)**
- **fapolicyd:** default trust is `rpmdb,file`; its RPM filter skips most of `/usr/share`,
  keeping `*.js` but not compiled `.node` addons. **(V)** from fapolicyd's README and filter file.
- **Not verified (U):** whether `dnf` enables a module stream by itself to satisfy a dependency
  (believed not); how long Red Hat maintains each PostgreSQL and nginx stream; everything that
  needs a real host.
- **How long Red Hat maintains each stream (V, Application Streams life cycle page):** full
  life of the release for PostgreSQL 13 and nginx 1.20 on RHEL 9, PostgreSQL 16 and nginx 1.26
  on RHEL 10, and PostgreSQL 12 on RHEL 8. On RHEL 8, PostgreSQL 10 retired in May 2024 and 13
  in May 2026; 15 retires in May 2028; 16 and nginx 1.24 in May 2029. On RHEL 9, PostgreSQL 16
  retires in May 2029 and 18 in November 2030. **Node.js 24 retires in April 2028 on all
  three releases** (Node.js 26: April 2029), so the application has to accept a newer Node.js
  before then.
- **RHEL 8:** Red Hat's errata policy page puts the start of extended support for RHEL 8.10 at
  2029-06-01, so maintenance support ends in May 2029. **(V)** read 2026-12-03.

## What to read

- [Fedora Packaging Guidelines](https://docs.fedoraproject.org/en-US/packaging-guidelines/):
  bundling, build-time network access, configuration files, rpmlint, test suites.
- [Scriptlets](https://docs.fedoraproject.org/en-US/packaging-guidelines/Scriptlets/),
  [Users and Groups](https://docs.fedoraproject.org/en-US/packaging-guidelines/UsersAndGroups/),
  [Systemd](https://docs.fedoraproject.org/en-US/packaging-guidelines/Systemd/).
- [Node.js Packaging Guidelines](https://docs.fedoraproject.org/en-US/packaging-guidelines/Node.js/).
- [SELinux Independent Policy](https://fedoraproject.org/wiki/SELinux/IndependentPolicy).
- [EPEL packaging](https://docs.fedoraproject.org/en-US/epel/epel-packaging/).
- The model package: Fedora's
  [grafana.spec](https://src.fedoraproject.org/rpms/grafana/raw/rawhide/f/grafana.spec) and the
  script that makes its vendor tarball,
  [create_bundles.sh](https://src.fedoraproject.org/rpms/grafana/raw/rawhide/f/create_bundles.sh).
- [RHEL Application Streams Life Cycle](https://access.redhat.com/support/policy/updates/rhel-app-streams-life-cycle).
- fapolicyd [README](https://github.com/linux-application-whitelisting/fapolicyd/blob/main/README.md)
  and [RPM filter](https://github.com/linux-application-whitelisting/fapolicyd/blob/main/init/fapolicyd-filter.conf).
- Testing RPMs: [Fedora CI](https://docs.fedoraproject.org/en-US/ci/) and
  [tmt](https://tmt.readthedocs.io/en/stable/).
- In this repository: the July spec at `35d47dee3:packaging/rpm/heimdall-server.spec`; the draft
  at `packaging/rpm/draft/heimdall-server.spec`.
