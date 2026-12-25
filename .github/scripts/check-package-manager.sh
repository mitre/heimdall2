#!/usr/bin/env bash
# Fails when Yarn or Lerna comes back into the repository.
#
# npm is the package manager, and npm's workspaces run the root scripts. The
# check bans the files of both tools and their names in the places that run
# commands; it does not parse shell, so a comment that names one fails too.
# It reads the files git tracks or would add, so a new workspace is checked
# before its first commit.
#
# It also fails when a workflow, a local action or a Dockerfile installs
# packages without a restriction on the install scripts of the dependencies:
# the line of "npm ci" or "npm install" must have --strict-allow-scripts (only
# the packages approved in "allowScripts" of package.json run their scripts)
# or --ignore-scripts.
# Tests: .github/scripts/test-check-package-manager.sh
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

failures=0
fail() {
  printf 'FAIL: %s\n' "$1" >&2
  failures=$((failures + 1))
}

files=$(git ls-files --cached --others --exclude-standard)

[[ -f package-lock.json ]] || fail 'package-lock.json is missing'

while IFS= read -r file; do
  case /$file in
    */yarn.lock | */.yarnrc | */.yarnrc.yml | */.pnp.* | */.yarn/*)
      [[ -e $file ]] && fail "$file exists; npm is the only package manager"
      ;;
    */lerna.json)
      [[ -e $file ]] && fail "$file exists; npm's workspaces run the root scripts"
      ;;
    *)
      # Any other file is not a file of those tools: there is nothing to check.
      ;;
  esac
done <<<"$files"

manifests=$(grep -E '(^|/)package\.json$' <<<"$files" || true)
# The files that run commands, read line by line: the entry points, the
# workflows and the local actions.
commands=$(grep -E '^(Procfile|cmd\.sh|\.github/workflows/[^/]+\.ya?ml|\.github/actions/.+/action\.ya?ml)$' <<<"$files" || true)
# The files that install packages: the Dockerfiles, the workflows and the
# local actions.
installs=$(grep -E '^(([^/]+/)*Dockerfile[^/]*|\.github/workflows/[^/]+\.ya?ml|\.github/actions/.+/action\.ya?ml)$' <<<"$files" || true)
findings=$(
  MANIFESTS=$manifests COMMANDS=$commands INSTALLS=$installs node - <<'NODE'
const fs = require("node:fs");
const banned = [["yarn", /(^|[^a-z0-9_])yarn(pkg)?([^a-z0-9_]|$)/i], ["lerna", /(^|[^a-z0-9_])lerna([^a-z0-9_]|$)/i]];
const named = (text) => banned.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
for (const file of process.env.MANIFESTS.split("\n").filter((name) => fs.existsSync(name))) {
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const [name, command] of Object.entries(manifest.scripts ?? {})) {
    for (const tool of named(command)) console.log(`${file}: script "${name}" names ${tool}`);
  }
  for (const list of ["dependencies", "devDependencies", "optionalDependencies"]) {
    if (manifest[list]?.lerna !== undefined) console.log(`${file}: depends on lerna; npm's workspaces run the root scripts`);
  }
  if (manifest.resolutions !== undefined) console.log(`${file}: has a Yarn "resolutions" field; npm reads "overrides"`);
  if (manifest.workspaces?.nohoist !== undefined) console.log(`${file}: has a Yarn "workspaces.nohoist" field; npm ignores it`);
  if (manifest.packageManager !== undefined && !String(manifest.packageManager).startsWith("npm@")) {
    console.log(`${file}: packageManager is ${manifest.packageManager}, not npm`);
  }
}
for (const file of process.env.COMMANDS.split("\n").filter((name) => fs.existsSync(name))) {
  fs.readFileSync(file, "utf8").split("\n").forEach((line, index) => {
    for (const tool of named(line)) console.log(`${file}: line ${index + 1} names ${tool} (${line.trim()})`);
  });
}
const install = /(^|[^a-z0-9_-])npm\s+(ci|install|i)([^a-z0-9_-]|$)/i;
const restricted = /(^|\s)--(strict-allow-scripts|ignore-scripts)(\s|$)/;
for (const file of process.env.INSTALLS.split("\n").filter((name) => fs.existsSync(name))) {
  fs.readFileSync(file, "utf8").split("\n").forEach((line, index) => {
    if (install.test(line) && !restricted.test(line)) {
      console.log(`${file}: line ${index + 1} installs packages without --strict-allow-scripts or --ignore-scripts (${line.trim()})`);
    }
  });
}
NODE
)
while IFS= read -r finding; do
  [[ -n $finding ]] && fail "$finding"
done <<<"$findings"

if ((failures > 0)); then
  printf '%d package-manager check(s) failed\n' "$failures" >&2
  exit 1
fi
printf 'package manager: npm only\n'
