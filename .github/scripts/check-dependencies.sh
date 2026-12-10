#!/usr/bin/env bash
# Fails when a package.json lists a dependency in the wrong place.
#
# The packages under "dependencies" are what an installation keeps after
# "npm prune --omit=dev": the container images and the RPM ship them. A build,
# test or lint tool under "dependencies" ships with the application; a package
# that code imports but no manifest lists works only by accident.
#
# Four checks, over the root and all workspaces (configuration: knip.json):
#   1. knip, default mode: no unused dependency, no unlisted dependency or
#      binary, and no hint that knip.json is out of date.
#   2. knip, production mode: every package under "dependencies" is used by
#      the code that runs (the entry files marked "!" in knip.json).
#   3. No type package (@types/...) under "dependencies". knip does not
#      report these: a type package is needed to compile, not to run. A
#      published library whose public declarations import from a type package
#      keeps it under "dependencies" and is named in type_packages_kept below.
#   4. What knip cannot decide, as rules of this repository:
#      - the root and the test workspace run nothing in an installation:
#        they have no "dependencies";
#      - the frontend is built into static files; the only code of it that
#        runs under Node.js is src/server.js: "express" and nothing else;
#      - a compiler or a build tool that knip does not report (it counts a
#        stylesheet or a type import as a use, and it never reports itself)
#        is never under "dependencies";
#      - a package on an ignore list of knip.json is a tool that is loaded by
#        its name, so knip does not see it in either mode: it stays under
#        "devDependencies", unless it is named in runtime_tools below; and a
#        package in runtime_tools must be under "dependencies";
#      - an ignore list of knip.json is written in the workspace that has the
#        package, as plain package names, so this check can read it;
#      - "dependencies" has no npm alias ("npm:other-package@..."): the name
#        would say one package and the installation would hold another.
#
# Run it after "npm ci": knip reads the installed tree.
set -euo pipefail
unset CDPATH

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
cd "$root"

# The lists below are the places to change when a rule of check 4 refuses a
# package that an installation really runs.

# "workspace-directory:package" for each type package that stays under
# "dependencies", with the reason beside it.
type_packages_kept=()

# "workspace-directory:package" for each package on an ignore list of
# knip.json that the installed application runs.
runtime_tools=(
  'apps/backend:pg'            # the database driver; Sequelize loads it by name
  'apps/backend:sequelize-cli' # cmd.sh and heimdall-db-setup.sh run its binary
)

# Compilers and build tools that are never needed in an installation. knip
# does not report knip or typescript in any mode. It counts the stylesheet of
# the hdf-converters prebuild step (data/reverse-html-mapper/tailwind.css) as
# code that runs, so a package that only that stylesheet loads is named here.
build_only=(knip typescript sass tailwindcss tw-elements)

# The workspaces with no code that runs in an installation.
no_runtime_dependencies=(. test)

# What src/server.js of the frontend imports. The prepack script of
# apps/frontend/package.json keeps the same packages in the published manifest.
frontend_runtime=(express)

failures=0
fail() {
  printf 'FAIL: %s\n' "$1" >&2
  failures=$((failures + 1))
}

# lines ELEMENT...: the elements, one for each line. The callers write an
# array so that an empty one is not an error in an old bash.
lines() {
  printf '%s\n' "$@"
}

if ! npx --no -- knip --dependencies --no-progress --treat-config-hints-as-errors; then
  fail 'knip (default mode) reports a dependency that is unused or not listed, or a stale knip.json'
fi

if ! npx --no -- knip --production --dependencies --no-progress; then
  fail 'knip (production mode) reports a package under "dependencies" that the running code does not use; move it to "devDependencies"'
fi

if ! found=$(
  TYPE_PACKAGES_KEPT=$(lines "${type_packages_kept[@]+"${type_packages_kept[@]}"}") \
    RUNTIME_TOOLS=$(lines "${runtime_tools[@]+"${runtime_tools[@]}"}") \
    BUILD_ONLY=$(lines "${build_only[@]+"${build_only[@]}"}") \
    NO_RUNTIME=$(lines "${no_runtime_dependencies[@]+"${no_runtime_dependencies[@]}"}") \
    FRONTEND_RUNTIME=$(lines "${frontend_runtime[@]+"${frontend_runtime[@]}"}") \
    node -e '
  const fs = require("node:fs");
  const list = (name) => new Set((process.env[name] ?? "").split("\n").filter(Boolean));
  const kept = list("TYPE_PACKAGES_KEPT");
  const runtimeTools = list("RUNTIME_TOOLS");
  const buildOnly = list("BUILD_ONLY");
  const noRuntime = list("NO_RUNTIME");
  const frontendRuntime = list("FRONTEND_RUNTIME");
  const script = ".github/scripts/check-dependencies.sh";
  const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
  const knip = read("knip.json");

  // The workspace directories, written with "/" on every system.
  const directories = ["."];
  for (const entry of read("package.json").workspaces) {
    const pattern = entry.replace(/^\.\//, "").replace(/\/+$/, "");
    if (pattern.endsWith("/*")) {
      const parent = pattern.slice(0, -2);
      for (const name of fs.readdirSync(parent).sort()) {
        const directory = parent + "/" + name;
        if (fs.statSync(directory).isDirectory() && fs.existsSync(directory + "/package.json")) {
          directories.push(directory);
        }
      }
    } else {
      directories.push(pattern);
    }
  }

  // Ignore lists: only in the workspace that has the package, plain names.
  if (knip.ignoreDependencies !== undefined) {
    console.log("knip.json: \"ignoreDependencies\" at the top applies to every workspace; write it in the workspace that has the package");
  }
  const plain = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
  const ignoredIn = new Map();
  for (const [directory, settings] of Object.entries(knip.workspaces ?? {})) {
    const names = settings.ignoreDependencies ?? [];
    if (directory === "." && names.length > 0) {
      console.log("knip.json: \"ignoreDependencies\" of the root workspace applies to every workspace; write it in the workspace that has the package");
    }
    for (const name of names) {
      if (!plain.test(name)) {
        console.log("knip.json, " + directory + ": the ignore entry \"" + name + "\" is not a plain package name");
      }
    }
    ignoredIn.set(directory, new Set(names));
  }

  for (const directory of directories) {
    const manifest = read(directory + "/package.json");
    const dependencies = manifest.dependencies ?? {};
    const ignored = ignoredIn.get(directory) ?? new Set();
    for (const [name, wanted] of Object.entries(dependencies)) {
      const where = directory + "/package.json: " + name;
      if (String(wanted).startsWith("npm:")) {
        console.log(where + " is an alias (" + wanted + "); list the package under its own name");
      } else if (name.startsWith("@types/") && !kept.has(directory + ":" + name)) {
        console.log(where + " is a type package; move it to devDependencies (or, when the public declarations of a published library import from it, name it in type_packages_kept of " + script + ")");
      } else if (noRuntime.has(directory)) {
        console.log(where + ": this workspace runs nothing in an installation; move it to devDependencies");
      } else if (directory === "apps/frontend" && !frontendRuntime.has(name)) {
        console.log(where + ": the build puts the frontend into static files; move it to devDependencies (or, when src/server.js imports it, name it in frontend_runtime of " + script + " and in the prepack script of apps/frontend/package.json)");
      } else if (buildOnly.has(name)) {
        console.log(where + " is a compiler or build tool (build_only of " + script + "); move it to devDependencies");
      } else if (ignored.has(name) && !runtimeTools.has(directory + ":" + name)) {
        console.log(where + " is on an ignore list of knip.json; move it to devDependencies (or, when the installed application runs it, name it in runtime_tools of " + script + ")");
      }
    }
    for (const tool of runtimeTools) {
      const [where, name] = [tool.slice(0, tool.indexOf(":")), tool.slice(tool.indexOf(":") + 1)];
      if (where === directory && dependencies[name] === undefined) {
        console.log(directory + "/package.json: " + name + " is not under dependencies; the installed application runs it (runtime_tools of " + script + ")");
      }
    }
  }
  for (const tool of runtimeTools) {
    if (!directories.includes(tool.slice(0, tool.indexOf(":")))) {
      console.log(script + ": runtime_tools names " + tool + ", and no workspace has that directory");
    }
  }
'
); then
  fail 'the manifests could not be read for the placement check'
elif [[ -n $found ]]; then
  printf '%s\n' "$found" >&2
  fail 'a package is listed in the wrong place; each line above says what to do'
fi

if ((failures > 0)); then
  printf '%d dependency check(s) failed\n' "$failures" >&2
  exit 1
fi
printf 'dependencies: every package is listed where it is used\n'
