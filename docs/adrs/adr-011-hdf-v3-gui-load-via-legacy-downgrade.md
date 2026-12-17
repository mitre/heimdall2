# ADR-011: Load HDF v3 in the GUI by Downgrading to v2 at the Intake Choke Point

**Date:** 2026-12-16
**Status:** proposed
**Deciders:** Will Dower (`will@dower.dev`)
**Branch:** `feat/hdf-v3-gui-load`
**Related:** `heimdall2-hl1` (native v3 migration epic — the eventual supersession),
ADR-008 (frontend data-loading choke point — the precedent this follows)

## Context

### What Heimdall does with an HDF v3 file today

Heimdall is the source of truth for HDF v2. Nothing in the app — not the UI, not the
database, not `inspecjs`, not `libs/hdf-converters` — can read HDF v3.

The GUI load path is `apps/frontend/src/store/report_intake.ts`:

1. `loadFile()` reads the file and calls `isHDF(text)` (`report_intake.ts:151`).
2. `isHDF` returns true when the parsed JSON has `Array.isArray(parsed.profiles)`, or
   both `controls` and `sha256` (`report_intake.ts:196-197`).
3. True routes to `loadText()`, which runs `inspecjs`'s `convertFile()`.
4. False routes to `convertToHdf()`, which calls `fingerprint()` and dispatches to one of
   ~30 format mappers.

An HDF v3 results document has `baselines`, not `profiles`. So `isHDF` returns false, the
file falls through to `fingerprint()`, matches nothing, and the user is told:

```text
Invalid file uploaded (<name>), no fingerprints matched.
```

That message is actively misleading — the file is a perfectly valid HDF document of a
version Heimdall does not know about, not an unrecognised blob.

### There are two intake entry families, not one

This matters for where a fix belongs:

- Calls `loadFile()` (fingerprint + convert): `upload_tabs/FileReader.vue:169`,
  `upload_tabs/SampleList.vue:176`, `upload_tabs/tenable/FileList.vue:242`,
  `views/Base.vue:100`, `store/evaluations.ts:131`.
- Calls `loadText()` directly, bypassing fingerprinting entirely:
  `upload_tabs/splunk/FileList.vue:153`, `upload_tabs/aws/FileList.vue:97` (S3),
  `store/evaluations.ts:106` (database reader).

A fix placed only in `convertToHdf()` would make v3 work from drag-and-drop and fail from
S3, Splunk and the database reader — the same file loading from one source and not another.

### What hdf-libs already provides

hdf-libs (v3.9.0) carries a bidirectional legacy converter at
`hdf-converters/converters/legacyhdf-to-hdf/`, in both TypeScript and Go, held at
behavioural parity by a differential suite:

- `convertLegacyHdf(v2) -> v3` — the upgrade.
- `downgradeToLegacyHdf(v3) -> {hdf, warnings}` — the downgrade this ADR uses
  (`typescript/converter.ts:967`, the declared peer of Go's `downgradeV3ToV2` in
  `shared/go/hdfversion/hdf_version.go:53`).
- `isLegacyHdf(data)` — v2 shape detection (`typescript/converter.ts:1187`).

Document-type detection is separate and lives in `@mitre/hdf-engine`:
`detect(input)` returns one of the eight HDF document type strings, or `''` when the input
is not a recognised HDF document (`hdf-engine/src/detect.ts:24`). It keys on root
properties, checking the most specific first, so a results document — which carries both
`baselines` and `components` — resolves to `results` and not `system`.

There is no schema-version field in an HDF v3 document. The fixture root keys are
`baselines, components, generator, statistics, timestamp, tool`. Version identification is
therefore *structural*, which is a constraint this ADR inherits rather than solves.

### Two blockers found during design

**Blocker 1 — the downgrade is unreachable from the published package.**
`downgradeToLegacyHdf` is exported from the converter's own `index.ts` but is **not**
re-exported from `hdf-converters/src/index.ts`, which forwards only `convertLegacyHdf`,
`isLegacyHdf` and the shared types. Confirmed against the built artifact, not the source:

```console
$ grep -c "downgradeToLegacyHdf" dist/index.js dist/index.d.ts
dist/index.js:0
dist/index.d.ts:0
```

`dist/index.d.ts:835` exports `convertLegacyHdf as convertV1ToV2` and
`isLegacyHdf as isHDFV1` and the type aliases — and nothing that downgrades. Deep-importing
past the barrel is not a workaround either: the `exports` map publishes only `.`,
`./detect`, `./registry` and `./package.json`, so the converter file is not addressable.
**No version of `@mitre/hdf-converters` currently on npm can downgrade.**

**Blocker 2 — the npm name collides with Heimdall's own package.**
`libs/hdf-converters/package.json:2` declares heimdall2's embedded library as
`@mitre/hdf-converters` at `2.15.0`, and it is a yarn workspace member
(`lerna.json` packages `libs/*`). hdf-libs publishes under the *same npm name* on its own
`@stable` dist-tag — a collision hdf-libs' README acknowledges explicitly. Two packages
cannot occupy one name in one workspace, so a plain `yarn add @mitre/hdf-converters` is
not available to us.

### Fidelity gaps found during design

**`parent_profile` is dropped on the way down.** The upgrade maps
`parent_profile -> parentBaseline` (`typescript/converter.ts:695`; Go `converter.go:414`),
but `convertBaselineToV1Profile` — which builds the legacy profile on the way down — maps
`name`, `version`, `title`, `maintainer`, `summary`, `license`, `copyright`,
`copyright_email`, `groups`, `depends`, `sha256` and `controls`, and never maps
`parentBaseline` back (`typescript/converter.ts:914-942`). Both languages omit it, so this
is consistent parity on the same omission rather than a TS/Go divergence.

This is user-visible in Heimdall: `inspecjs/src/context.ts:182` builds the profile
hierarchy from `parent_profile`, so a v3 document whose baselines form an overlay chain
renders **flat** instead of nested. Measured on the `inspec-multilayered` fixture:
`parent_profile: [undefined, undefined, undefined, undefined, undefined]` across all five
downgraded profiles, while `depends` survives as `[2, 2, 1, 0, 0]`.

**`sha256` can be absent.** The downgrade derives the legacy `sha256` from the v3
baseline's `integrity.checksum`, so a v3 document authored without integrity metadata
produces profiles with no hash. This degrades gracefully: the only consumer is
`cards/ProfileInfo.vue:114` behind a `v-if`, so the row simply does not render.

### Prior and competing work

`heimdall2-hl1` is an open P1 epic (46 sp) — *"Migrate to hdf-libs v3 — composable
normalization layer + Pinia"* — with an 820-line design document at
`docs/design/hdf-v3-migration-plan.md` (on `feat/backend-modernization`). Its acceptance
criteria include *"zero imports from `inspecjs` in `apps/frontend/`"* and
*"`libs/inspecjs/` and `libs/hdf-converters/` deleted"*. That epic makes Heimdall speak v3
natively; this ADR does the opposite, and does it deliberately, to get v3 files loading now
without a 46-sp migration first.

Note that the hl1 design document has gone stale in places — it was written against
hdf-libs v3.2.0 and lists an ASFF-to-HDF forward converter as missing from v3, which
`hdf-converters/converters/asff-to-hdf/` now provides. Nothing in this ADR depends on that
document being accurate.

## Decision

**Normalize HDF v3 to HDF v2 at the single intake choke point, using hdf-libs'
`downgradeToLegacyHdf`, so that every existing Heimdall code path downstream of intake
continues to see exactly the v2 it sees today.**

Eight decisions, each ratified during design:

1. **This is an interim bridge; `heimdall2-hl1` is unchanged.** The downgrade shim is
   explicitly disposable scaffolding with a stated removal trigger (see *Supersession*).
   hl1's acceptance criteria stand as written.

2. **Fix hdf-libs first, then depend on it via an npm alias.** Land the export upstream, cut
   an hdf-libs release, then add it to `apps/frontend` as
   `"hdf-converters-v3": "npm:@mitre/hdf-converters@<ver>"`. No code is forked into Heimdall
   and the name collision is sidestepped without renaming a published package.

   This repo's lockfile is `yarn lockfile v1` (Yarn classic), and the alias protocol is
   already resolving in it today — `yarn.lock:4858` carries
   `"@vue/vue-loader-v15@npm:vue-loader@^15.9.7"`, with seven further `npm:` entries. The
   mechanism is therefore demonstrated in this tree, not assumed from documentation.

3. **`results` documents only; everything else gets a named rejection.** Use
   `@mitre/hdf-engine`'s `detect()` to identify the document type. Downgrade `results`.
   For `baseline`, `system`, `plan`, `amendments`, `evidence-package`, `comparison` and
   `requirement-change-event`, fail with a message that names the detected type and says
   Heimdall cannot display it yet — not the generic fingerprint failure.

4. **Hook at the head of `loadText()`, and make `isHDF()` v3-aware.** One insertion point
   covers drag-and-drop, samples, Tenable, S3, Splunk and the database reader.
   `isHDF` returning true for v3 is what routes `loadFile` into `loadText` instead of into
   `convertToHdf`. This follows ADR-008's choke-point precedent.

5. **Rely on tree-shaking for `hdf-mappings`, but measure it.** The downgrade's import graph
   reaches `@mitre/hdf-mappings` through
   `hdf-converters/shared/typescript/converterutil.ts:12`
   (`getCweNistControl`, `DEFAULT_STATIC_ANALYSIS_NIST_TAGS`), and that package ships as a
   single 1,976 KB `dist/index.js`. Every package in the graph declares
   `sideEffects: false`, so webpack should eliminate it — but through one 2 MB module that
   is a hope, not a guarantee, so it becomes a hard, measured acceptance criterion with a
   named fallback.

6. **Ship with flat profile nesting; card the `parent_profile` fix separately.** Document it
   as a known limitation rather than blocking Heimdall on a second hdf-libs release.

7. **Surface conversion warnings in a non-blocking snackbar.** Reuse the `SnackbarModule`
   the intake path already uses, in an informational variant.

8. **Persist the downgraded v2 only.** The database and every backend consumer speak v2, and
   the downgrade already carries `components[]` and `extensions.passthrough` provenance
   through the legacy `passthrough` key for a lossless round trip. No backend or schema
   change is in scope.

### Why this approach

The downgrade is the only option that reuses rather than reinvents. `inspecjs`,
`contextualizeEvaluation`, the status/severity rollups, the compare view, the export
mappers, the Vuex stores and the database schema all speak v2 today and keep speaking v2
unchanged — the diff is confined to the intake module. Every alternative either rewrites
Heimdall's rendering stack, splits Heimdall Lite from Heimdall Server, or forks shared
converter code.

### Verification evidence

The load-bearing assumption is that `downgradeToLegacyHdf`'s output parses through
Heimdall's actual `inspecjs` exec-json parser. This was executed against ten v3 documents —
five round-tripped from legacy inputs and five authored natively in v3, including documents
from non-InSpec sources — by feeding each downgrade result to
`EXEC_JSON_1_0.Convert.toExecJSON` from
`libs/inspecjs/src/generated_parsers/v_1_0/exec-json.ts`:

```text
PASS minimal:                    profiles=1  controls=1
PASS ubi9-scan:                  profiles=1  controls=452
PASS container-scan:             profiles=1  controls=452
PASS three-layer-overlay:        profiles=1  controls=247
PASS wrapper:                    profiles=1  controls=534
PASS native-duplicate-baselines: profiles=16 controls=7/4/5/5/3/5/5/5/5/11/6/6/6/7/7/7
PASS native-inspec-multilayered: profiles=5  controls=535/534/81/452/1
PASS native-merge-grype:         profiles=1  controls=26
PASS native-merge-zap:           profiles=4  controls=1/1/1/25
PASS native-minimal:             profiles=1  controls=1
```

Downgraded root keys are `version, platform, profiles, statistics, passthrough`, and
`platform` resolves correctly (`{"name":"redhat","release":"9.7","target_id":"redhat"}` on
the UBI9 scan). Every fixture emitted exactly one warning, about components being carried
via passthrough.

This probe is **not** a substitute for the TDD specs in the plan below. It proves the
approach is viable; it does not prove the integration is correct.

## Alternatives Considered

### Alternative A: Native HDF v3 support (epic `heimdall2-hl1`)

Replace `inspecjs` and `libs/hdf-converters` with hdf-libs v3 packages behind a composable
normalization layer, teaching Heimdall to render v3 directly.

- **Pros:** The correct end state. No lossy conversion, no shim to remove later, and it
  fixes the vocabulary mismatch (Control/Profile versus Requirement/Baseline) rather than
  hiding it. Amendments, multi-component targets and the full v3 feature surface become
  representable.
- **Cons:** 46 story points across six phases, touching 61 frontend files, and it is
  entangled with a Vuex-to-Pinia migration. Nothing loads v3 until a large fraction of it
  lands.
- **Why rejected:** Not rejected — deferred, and explicitly preserved. This ADR is the
  bridge that makes v3 files loadable while hl1 remains the strategic target. hl1
  supersedes this ADR when it lands.

### Alternative B: Compile the Go downgrade to WebAssembly

`downgradeV3ToV2` already exists in Go. Compile `shared/go/hdfversion` to WASM and call it
from the browser.

- **Pros:** Single implementation, no TypeScript/Go parity burden, and it would work
  identically in Heimdall Lite and Heimdall Server.
- **Cons:** A Go WASM binary is megabytes before compression, needs the Go runtime shim, and
  introduces an async initialization step into a synchronous parse path. It adds a Go
  toolchain to Heimdall's frontend build, which currently has none.
- **Why rejected:** The TypeScript peer already exists and is held at tested parity with the
  Go implementation. Shipping a Go runtime to solve a problem a published TypeScript
  function solves is strictly more machinery for strictly less integration.

### Alternative C: Convert on the backend via an API endpoint

Add a backend endpoint that accepts an uploaded file and returns downgraded v2, calling
either the TypeScript function or the `hdf` CLI (`hdf convert --to hdf@2`, which the CLI
documents as *"loads in Heimdall2"*).

- **Pros:** Keeps v3 dependencies out of the browser bundle entirely, sidestepping the
  `hdf-mappings` question. The CLI path is already a supported, tested conversion route.
- **Cons:** **Breaks Heimdall Lite**, which has no backend at all — the same file would load
  in Heimdall Server and fail in Heimdall Lite. A CLI subprocess also means shipping and
  version-pinning a Go binary in the container, and uploading files to a server is a
  different trust and data-handling posture than parsing them locally.
- **Why rejected:** Heimdall Lite is a first-class deployment, not a degraded mode. An
  intake feature that only works with a backend is not an intake feature.

### Alternative D: Vendor the downgrade into `libs/hdf-converters`

Copy `downgradeToLegacyHdf` and its `hdf-parsers`/`hdf-utilities`/`converterutil` helpers
into Heimdall's own converter library.

- **Pros:** No upstream dependency, no release to wait on, no name collision, and total
  control over the bundle graph.
- **Cons:** Forks shared code that has a tested Go peer. The fork drifts the moment hdf-libs
  changes the mapping, and the drift is silent — no differential test spans the two repos.
  It also means copying transitive helpers, which is where a copy turns into a rewrite.
- **Why rejected:** Cuts directly against *extend shared utilities, don't fork them*. The
  upstream gap is a missing `export` line, which is a far cheaper thing to fix than a fork
  is to maintain. Retained as the contingency if the upstream release stalls.

### Alternative E: Rename Heimdall's `@mitre/hdf-converters` package

Rename `libs/hdf-converters` off the shared npm name so the v3 package can be depended on
normally.

- **Pros:** Cleanest end state, and it permanently resolves a collision that will recur
  every time these two repos interact.
- **Cons:** A breaking change to a published package with external consumers, requiring a
  deprecation path, and it touches every import site in the monorepo.
- **Why rejected:** A large, unrelated rider on a feature PR. It escapes review precisely
  because reviewers scope attention to the PR's stated purpose. If the collision needs
  solving, it gets its own ADR and its own PR.

### Alternative F: Do nothing

Leave v3 files failing, and wait for hl1.

- **Pros:** Zero new dependencies, zero new code, zero shim to remove. hl1 does arrive
  eventually and does it properly.
- **Cons:** hdf-libs is at v3.9.0 and generating v3 documents today — the `hdf` CLI emits v3
  by default. Users producing v3 output cannot view it in Heimdall at all, and the error
  they get tells them their file is invalid rather than unsupported.
- **Why rejected:** The gap is real and present, and the bridge is small. A ~100-line
  normalization step behind a feature-flagged choke point is a proportionate answer to
  "Heimdall cannot open the format its own ecosystem now emits".

## Consequences

**What becomes easier:**

- HDF v3 results load in both Heimdall Lite and Heimdall Server, from disk, samples,
  Tenable, S3, Splunk and the database reader, through one code path.
- Users get a truthful error for the seven v3 document types Heimdall cannot show, naming
  the type instead of claiming the file is unrecognised.
- hl1 gains a working v3 corpus and real intake fixtures to migrate against, rather than
  having to bring up parsing and rendering simultaneously.
- Heimdall acquires its first dependency on hdf-libs, which de-risks hl1's much larger
  dependency swap.

**What becomes harder:**

- Heimdall now depends on an hdf-libs release cadence it does not control, and on an npm
  alias whose indirection is non-obvious to a reader of `package.json`.
- There are now two competing truths about HDF v3 in the codebase: this shim, and hl1's
  native plan. Until hl1 lands, a contributor touching intake must know which one applies.
- Every v3 feature with no v2 representation — amendments, multi-component targets, the
  non-results document types — is now *visibly* absent rather than merely unimplemented,
  which will generate questions the bridge cannot answer.
- The frontend bundle graph gains a dependency whose weight must be re-measured on every
  hdf-libs bump, not just on first adoption.

**Risks:**

- *`hdf-mappings` is not tree-shaken, adding ~2 MB to Heimdall Lite.* Mitigated by making it
  a measured acceptance criterion with a named fallback: request a lean
  `@mitre/hdf-converters/legacy` subpath export upstream whose graph provably excludes
  `hdf-mappings` and `hdf-validators`. The measurement decides; it is not assumed either way.
- *The upstream export release stalls, blocking Phase 2 indefinitely.* Mitigated by
  sequencing Phase 1 (detection and rejection) against `@mitre/hdf-engine`, which needs no
  upstream change and has no name collision, so user-visible progress does not wait. If the
  release stalls past that, Alternative D is the documented contingency.
- *Version identification is structural, so a future HDF v4 with a `baselines` key would be
  misidentified as v3 and silently mis-downgraded.* Mitigated by validating detected
  `results` documents against the v3 schema before downgrading, so a shape that is not
  actually v3 is rejected rather than mangled.
- *The ten probe fixtures are not representative of the whole v3 surface.* Mitigated by
  taking the fixture corpus from the published `@mitre/hdf-fixtures` package — the corpus
  hdf-libs itself tests against — rather than from hand-written samples, and by asserting on
  conversion warnings rather than only on parse success.
- *A lossy conversion is persisted to the database and later mistaken for source data.*
  Partially mitigated: `passthrough.hdf_components` and `extensions.passthrough` survive, so
  the round trip is near-lossless. Accepted for amendments and `parent_profile`, and
  recorded as a known limitation.

## Implementation Plan

### Quality Standards

These are established once here and inherited by **every** card. They are not restated per
card.

**Framework-first and existing patterns:**

- The conversion itself MUST come from hdf-libs. No card may reimplement a mapping that
  `downgradeToLegacyHdf` already performs.
- Document-type detection MUST use `@mitre/hdf-engine`'s `detect()`. No card may hand-roll
  root-key sniffing.
- Errors and warnings MUST go through the existing `SnackbarModule`
  (`apps/frontend/src/store/snackbar.ts`), the mechanism `report_intake` already uses. No new
  notification surface.
- The permitted dependency set is exactly these, and a new one beyond them requires an
  amendment to this ADR. None collides with a Heimdall package name except the aliased one.
  - Runtime: `@mitre/hdf-engine` (document-type detection), `@mitre/hdf-utilities`
    (`validateInputSize`, `DEFAULT_MAX_INPUT_SIZE`), `@mitre/hdf-validators`
    (`validateResults`, 56 KB dist — the v3 schema guard against a future major being
    misread as v3), and the aliased `hdf-converters-v3` (the downgrade itself).
  - Development only: `@mitre/hdf-fixtures` and `@mitre/hdf-schema`, for the fixture corpus.
  - `@mitre/hdf-schema`, `@mitre/hdf-parsers` and `@mitre/hdf-utilities` arrive transitively
    regardless, because the downgrade imports them; declaring the two we import directly is
    explicitness, not added weight.

**Test strategy per layer:**

- Normalization logic (pure functions): unit specs under `apps/frontend/tests/unit/`, run by
  `yarn frontend test:ci`.
- Intake integration (Vuex actions): spec in `apps/frontend/tests/unit/`, and it **MUST be
  `describe.sequential`** — `vitest.config.mts` sets `sequence.concurrent` and every spec
  shares one Vuex store, so a concurrent store-touching spec sees sibling tests' loaded
  files mid-assertion.
- Do **not** add v3 fixtures to `apps/frontend/tests/hdf_data/raw_data/`.
  `tests/unit/parsing_and_counting.spec.ts` loads every file in that directory through
  `loadText` and asserts counts from `tests/hdf_data/counts/`; a new fixture there breaks
  that spec for reasons unrelated to this feature. v3 fixtures get their own directory.
- That same spec is this feature's **regression net**: normalization sits at the head of
  `loadText`, so every existing v2 fixture must still parse identically. It must stay green
  with no changes to it.
- Type checking: `yarn frontend build`. Per repo convention the vue-cli build is the only
  real typecheck — vitest transpiles without checking types, and bare `tsc` cannot resolve
  `.vue`. A green test suite proves nothing about types here.
- Visual verification: run the app and load a v3 file in a browser. A passing suite is not
  evidence that the UI renders.

**Security by design:**

- Validate input size before parsing. `@mitre/hdf-utilities` exports `validateInputSize` and
  `DEFAULT_MAX_INPUT_SIZE` from its package root (verified present in
  `hdf-utilities/dist/index.d.ts`); use those rather than inventing a limit. That package
  carries no npm name collision with Heimdall, so it is a direct dependency.
- Downgrade output writes `passthrough` from attacker-influenced provenance keys. The
  upstream implementation already builds that bag on a null-prototype object against
  prototype pollution (`typescript/converter.ts`); no card may replace it with a plain object
  literal.
- Error messages must name the detected document type and nothing else — never echo file
  contents into a snackbar.

**Performance:**

- Hard bundle budget: the production frontend build must not grow by more than 250 KB of
  emitted JavaScript versus `master`, and `@mitre/hdf-mappings` must not appear in the
  emitted module graph. Instrument with `yarn frontend build --report` and inspect
  `dist/frontend/report.html`. Exceeding the budget triggers the lean-subpath fallback named
  in *Risks* — an upstream `@mitre/hdf-converters/legacy` entry point whose graph provably
  excludes `hdf-mappings` and `hdf-validators` — not a budget increase.
- Normalization runs on the parse path. It must be a no-op — a single `detect()` call on an
  already-parsed object — for v2 input, which is the overwhelmingly common case.

**Accessibility:**

- The only new UI surface is a snackbar, which is an existing accessible component. If any
  card adds more, it inherits the repo's keyboard-navigation and ARIA requirements.

**Migration and data safety:**

- No schema change, no migration, no backfill. If a card believes it needs one, that is a
  signal the card has left this ADR's scope.

### Shared Abstractions

Built first, in Phase 1, before anything consumes them:

- `apps/frontend/src/utilities/hdf_version.ts` — the normalization boundary. Owns v3
  detection, the `results`-only gate, the named rejection for the other seven types, and
  (from Phase 2) the downgrade call. Used by Phase 2 and Phase 3.
- `apps/frontend/tests/fixtures/hdf_v3/` — the v3 fixture corpus. Used by every test card.
  Deliberately **not** `tests/hdf_data/raw_data/`. Two sources, because neither covers
  everything:
  - `@mitre/hdf-fixtures` supplies real-world **results** (5), **baseline** (1) and
    **amendments** (2) documents, plus four non-HDF InSpec runner outputs. It carries
    nothing for `system`, `plan`, `evidence-package`, `comparison` or
    `requirement-change-event`.
  - The remaining document types come from the `examples` keyword on the bundled schemas
    in `@mitre/hdf-schema` — the same source `hdf-engine/test/detect.test.ts` reads, and
    the same contract the Go parity test reads through `validators.SchemaBytes`. Note the
    **comparison schema carries no top-level example**, so that one case needs a minimal
    hand-built document, exactly as `detect.test.ts:26-35` and `go/detect_test.go` already do.
- The upstream hdf-libs export (Phase 0) — a prerequisite, not an abstraction, but it blocks
  Phase 2 and so is sequenced first.

### Phases

#### Phase 0: Upstream hdf-libs export (unblocked — start here; blocks Phase 2)

Work in `~/a/hdf-libs`, tracked on **that** repo's beads board, not heimdall2's.

**Files:**

- Modify: `hdf-converters/src/index.ts`
- Test: `hdf-converters/test/index.test.ts`

**Acceptance criteria:**

- [ ] `downgradeToLegacyHdf` is re-exported from `hdf-converters/src/index.ts`.
- [ ] A test asserts the symbol is reachable from the package root, so the regression cannot
      recur silently.
- [ ] `grep -c downgradeToLegacyHdf dist/index.d.ts` is non-zero after a build.
- [ ] Go/TypeScript parity is untouched — this card adds an export and changes no mapping.
- [ ] A release is cut and the version is recorded on the Phase 2 card.

**Verification:** `pnpm --filter @mitre/hdf-converters build && grep -c "downgradeToLegacyHdf" hdf-converters/dist/index.d.ts`

#### Phase 1: Detection and named rejection (unblocked; parallel with Phase 0)

Needs only `@mitre/hdf-engine`, which has no name collision and no upstream gap. Delivers
the truthful error message on its own, before any downgrade exists.

**Files:**

- Create: `apps/frontend/src/utilities/hdf_version.ts`
- Create: `apps/frontend/tests/unit/hdf_version.spec.ts`
- Create: `apps/frontend/tests/fixtures/hdf_v3/` (corpus per *Shared Abstractions*)
- Modify: `apps/frontend/package.json` (add `@mitre/hdf-engine`, `@mitre/hdf-utilities` and
  `@mitre/hdf-validators`; `@mitre/hdf-fixtures` and `@mitre/hdf-schema` as devDependencies
  for the fixture corpus)

**Acceptance criteria:**

- [ ] `detectHdfVersion(data)` returns a discriminated result: v2, v3-results, v3-other with
      the detected type name, or not-HDF.
- [ ] All eight HDF document types are classified correctly, asserted per type — not as an
      aggregate. Three come from `@mitre/hdf-fixtures`, four from `@mitre/hdf-schema`
      examples, and `comparison` from a minimal hand-built document.
- [ ] A v2 exec-json document and a v2 profile-json document both classify as v2.
- [ ] Rejection messages name the detected document type and do not echo file contents.
- [ ] Input size is validated before parse.
- [ ] `yarn frontend build` passes (the typecheck gate).

**Verification:** `yarn frontend test:ci && yarn frontend build`

#### Phase 2: Downgrade at the `loadText` choke point (blocked by Phases 0 and 1)

**Files:**

- Modify: `apps/frontend/src/utilities/hdf_version.ts` (add the downgrade)
- Modify: `apps/frontend/src/store/report_intake.ts` (`isHDF` v3-aware; normalize at the head
  of `loadText`)
- Modify: `apps/frontend/package.json` (alias `"hdf-converters-v3": "npm:@mitre/hdf-converters@<ver>"`)
- Create: `apps/frontend/tests/unit/report_intake_v3.spec.ts`

**Acceptance criteria:**

- [ ] All ten probe fixtures load through `loadText` and produce a contextualized evaluation
      with the expected profile and control counts.
- [ ] `isHDF` returns true for a v3 results document and false for the other seven types.
- [ ] Normalization is a verified no-op for v2 input — asserted by identity, not by "it still
      works".
- [ ] `tests/unit/parsing_and_counting.spec.ts` passes **unmodified**.
- [ ] The new spec is `describe.sequential`.
- [ ] A v3 document that detects as `results` but fails v3 schema validation is rejected, not
      downgraded.
- [ ] Bundle budget met: no `@mitre/hdf-mappings` in the emitted graph, under +250 KB JS.
- [ ] `yarn frontend build` passes.

**Verification:** `yarn frontend test:ci && yarn frontend build --report` plus inspection of `dist/frontend/report.html`

#### Phase 3: Warning surfacing and visual verification (blocked by Phase 2)

**Files:**

- Modify: `apps/frontend/src/store/report_intake.ts` (snackbar on warnings)
- Modify: `apps/frontend/tests/unit/report_intake_v3.spec.ts`

**Acceptance criteria:**

- [ ] Conversion warnings surface in a non-blocking informational snackbar; load still
      succeeds.
- [ ] A v3 document with multiple components produces the components warning, asserted on
      content.
- [ ] Zero warnings produces no snackbar.
- [ ] A v3 file loads in a running browser and renders in the Results view — screenshot or
      equivalent evidence attached to the card.
- [ ] Flat profile nesting is confirmed and recorded as the known limitation, with the
      upstream card referenced.

**Verification:** `yarn frontend test:ci && yarn frontend build`, plus running the app

#### Phase 4: Upstream fidelity follow-ups (blocked by nothing; independent of 1-3)

Work in `~/a/hdf-libs`, on that repo's board. Does not gate Heimdall.

**Acceptance criteria:**

- [ ] `parentBaseline -> parent_profile` is mapped on downgrade in **both** TypeScript and
      Go, with a differential test.
- [ ] A round-trip test asserts `parent_profile` survives v2 to v3 to v2.
- [ ] The stale docstring on `legacyhdf-to-hdf/typescript/index.ts` — which calls the module
      a *"Legacy HDF (v1.0) to HDF v2.0 converter"*, contradicting the corrected taxonomy
      recorded in `hdf_version.go:27-38` — is fixed.
- [ ] Once released, Heimdall bumps the alias and the known limitation is withdrawn.

**Verification:** hdf-libs' own `pnpm test` (TypeScript, Go, and the differential suite)

### Verification Strategy

**End-to-end:** load each of the ten probe fixtures through the running GUI and confirm the
Results view renders with the control counts recorded above. Load one v3 document from each
of S3, Splunk and the database reader to prove the choke point covers the `loadText` callers,
not just `loadFile`.

**Edge cases:**

- Each of the seven non-results v3 document types — each must produce its own named rejection.
- A v3 document with no `components` (platform must still satisfy the exec-json schema).
- A v3 document with no `integrity.checksum` (absent `sha256` must not break ProfileInfo).
- A v3 document whose baselines form an overlay chain (confirms the known flat-nesting limit).
- A v2 file, to prove the no-op.
- A truncated or malformed v3 document (rejected cleanly, no unhandled throw).
- A document with `baselines` that is not valid v3 (the future-v4 guard).

**Performance:** bundle budget as above, plus confirming normalization adds no measurable
time to v2 parsing.

**Security:** size validation before parse; no file contents in error messages; the
null-prototype passthrough bag preserved.

## Supersession

This ADR is **explicitly interim**. It is superseded when `heimdall2-hl1` lands native HDF v3
parsing in the frontend. At that point:

- `apps/frontend/src/utilities/hdf_version.ts` is deleted.
- The `hdf-converters-v3` alias is replaced by a direct dependency (hl1 deletes
  `libs/hdf-converters`, which dissolves the name collision).
- The v3 fixture corpus is retained and becomes hl1's.

A superseding ADR records that transition. Until then, this document is the authority on how
v3 enters Heimdall.
