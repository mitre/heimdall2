#!/usr/bin/env bash
# Fails when a package.json lists a dependency in the wrong place.
#
# The packages under "dependencies" are what an installation keeps after
# "npm prune --omit=dev": the container images and the RPM ship them. A build,
# test or lint tool under "dependencies" ships with the application; a package
# that code imports but no manifest lists works only by accident.
#
# knip checks the use of every package (configuration: knip.json), in default
# mode and in production mode. The rules below cover what knip does not
# decide. Run it after "npm ci": knip and "npm query" read the installed tree.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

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

workspaces=$(npm query .workspace | node -e 'for (const w of JSON.parse(require("node:fs").readFileSync(0, "utf8"))) console.log(w.location)')
findings=$(
  WORKSPACES=$workspaces node - <<'NODE'
const fs = require("node:fs");
// Compilers and build tools: knip never reports knip or typescript, and it
// counts the stylesheet of the hdf-converters prebuild step as code that runs.
const buildOnly = new Set(["knip", "typescript", "sass", "tailwindcss", "tw-elements"]);
// Workspaces that run nothing in an installation.
const noRuntime = new Set([".", "test"]);
// What apps/frontend/src/server.js imports; the rest of the frontend is built
// into static files.
const frontendRuntime = new Set(["express"]);
// Packages the installed application runs by name, which knip does not see.
const runtimeTools = { "apps/backend": ["pg", "sequelize-cli"] };

for (const directory of [".", ...process.env.WORKSPACES.split("\n").filter(Boolean)]) {
  const dependencies = JSON.parse(fs.readFileSync(`${directory}/package.json`, "utf8")).dependencies ?? {};
  for (const name of Object.keys(dependencies)) {
    const where = `${directory}/package.json: ${name}`;
    if (name.startsWith("@types/")) console.log(`${where} is a type package; move it to devDependencies`);
    else if (noRuntime.has(directory)) console.log(`${where}: this workspace runs nothing in an installation; move it to devDependencies`);
    else if (directory === "apps/frontend" && !frontendRuntime.has(name)) console.log(`${where}: the frontend is built into static files; move it to devDependencies`);
    else if (buildOnly.has(name)) console.log(`${where} is a compiler or build tool; move it to devDependencies`);
  }
  for (const name of runtimeTools[directory] ?? []) {
    if (dependencies[name] === undefined) console.log(`${directory}/package.json: ${name} is not under dependencies; the installed application runs it`);
  }
}
NODE
)
while IFS= read -r finding; do
  [[ -n $finding ]] && fail "$finding"
done <<<"$findings"

if ((failures > 0)); then
  printf '%d dependency check(s) failed\n' "$failures" >&2
  exit 1
fi
printf 'dependencies: every package is listed where it is used\n'
