#!/usr/bin/env bash
# Fails when a package.json lists a dependency in the wrong place.
#
# The packages under "dependencies" are what an installation keeps after
# "npm prune --omit=dev": the container images and the RPM ship them. A build,
# test or lint tool under "dependencies" ships with the application; a package
# that code imports but no manifest lists works only by accident.
#
# Three checks, over the root and all workspaces (configuration: knip.json):
#   1. knip, default mode: no unused dependency, no unlisted dependency or
#      binary, and no hint that knip.json is out of date.
#   2. knip, production mode: every package under "dependencies" is used by
#      the code that runs (the entry files marked "!" in knip.json).
#   3. No type package (@types/...) under "dependencies". knip does not
#      report these: a type package is needed to compile, not to run. A
#      published library whose public declarations import from a type package
#      keeps it under "dependencies" and is named in type_packages_kept below.
#
# Run it after "npm ci": knip reads the installed tree.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$root"

# "workspace-directory:package" for each type package that stays under
# "dependencies", one for each line, with the reason beside it.
type_packages_kept=()

failures=0
fail() {
  printf 'FAIL: %s\n' "$1" >&2
  failures=$((failures + 1))
}

if ! npx --no -- knip --dependencies --no-progress --treat-config-hints-as-errors; then
  fail 'knip (default mode) reports a dependency that is unused or not listed, or a stale knip.json'
fi

if ! npx --no -- knip --production --dependencies --no-progress; then
  fail 'knip (production mode) reports a package under "dependencies" that the running code does not use; move it to "devDependencies"'
fi

kept=$(printf '%s\n' "${type_packages_kept[@]+"${type_packages_kept[@]}"}")
if ! found=$(KEPT="$kept" node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const kept = new Set(process.env.KEPT.split("\n").filter(Boolean));
  const root = JSON.parse(fs.readFileSync("package.json", "utf8"));
  const directories = ["."];
  for (const pattern of root.workspaces) {
    if (pattern.endsWith("/*")) {
      const parent = pattern.slice(0, -2);
      for (const entry of fs.readdirSync(parent, {withFileTypes: true})) {
        const directory = path.join(parent, entry.name);
        if (entry.isDirectory() && fs.existsSync(path.join(directory, "package.json"))) {
          directories.push(directory);
        }
      }
    } else {
      directories.push(pattern);
    }
  }
  for (const directory of directories) {
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8"));
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      if (name.startsWith("@types/") && !kept.has(directory + ":" + name)) {
        console.log(directory + "/package.json: " + name);
      }
    }
  }
'); then
  fail 'the manifests could not be read for the type package check'
elif [[ -n $found ]]; then
  printf '%s\n' "$found" >&2
  fail 'a type package is under "dependencies"; move it to "devDependencies"'
fi

if ((failures > 0)); then
  printf '%d dependency check(s) failed\n' "$failures" >&2
  exit 1
fi
printf 'dependencies: every package is listed where it is used\n'
