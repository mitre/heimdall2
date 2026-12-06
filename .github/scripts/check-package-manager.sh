#!/usr/bin/env bash
# Fails when the repository is not on npm.
#
# npm is the package manager (docs/adrs/adr-011-rpm-packaging-on-distribution-runtimes.md,
# Decision 9). This check keeps Yarn from coming back by a side door: a second
# lockfile, a Yarn configuration file or directory, a script that shells out
# to yarn, or a Yarn-only manifest field that npm silently ignores.
#
# It reads every file git knows about or would add (tracked, and untracked but
# not ignored), so a new workspace is checked before its first commit.
# Tests: .github/scripts/test-check-package-manager.sh
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$root"

failures=0
fail() {
  printf 'FAIL: %s\n' "$1" >&2
  failures=$((failures + 1))
}

# list_files PATTERN...: fills the array "listed" with the tracked and the
# untracked-but-not-ignored files that match and still exist. git gives the
# names NUL-separated, so a name with a space or a non-ASCII character
# arrives exact. The last record is git's exit status: the script stops when
# git could not list the files.
listed=()
list_files() {
  local record
  local records=()
  while IFS= read -r -d '' record; do
    records+=("$record")
  done < <(
    status=0
    git ls-files -z --cached --others --exclude-standard -- "$@" || status=$?
    printf 'status=%s\0' "$status"
  )
  local count=${#records[@]}
  if ((count == 0)) || [[ ${records[count - 1]} != status=0 ]]; then
    printf 'FAIL: git could not list the files under %s\n' "$root" >&2
    exit 2
  fi
  listed=()
  local index
  for ((index = 0; index < count - 1; index++)); do
    # A file deleted in the working tree, deletion not yet committed, is gone.
    # A symbolic link counts as present even when its target is missing.
    [[ -e ${records[index]} || -L ${records[index]} ]] || continue
    listed+=("${records[index]}")
  done
}

[[ -f package-lock.json ]] || fail 'package-lock.json is missing'

# Yarn's own files, anywhere in the tree. A .yarn directory is reported once,
# not once for each file in it.
list_files yarn.lock '*/yarn.lock' .yarnrc '*/.yarnrc' .yarnrc.yml '*/.yarnrc.yml' \
  '.pnp.*' '*/.pnp.*' '.yarn/*' '*/.yarn/*'
reported=$'\n'
for file in ${listed[@]+"${listed[@]}"}; do
  case $file in
    .yarn/*) file=.yarn ;;
    */.yarn/*) file=${file%%/.yarn/*}/.yarn ;;
  esac
  [[ $reported == *$'\n'"$file"$'\n'* ]] && continue
  reported+=$file$'\n'
  fail "$file exists; npm is the only package manager"
done

# Every manifest: no script may name yarn, and Yarn-only fields that npm
# ignores must not be used. The entry points that start the application
# (Procfile, cmd.sh) must not name yarn either, not even in a comment.
list_files package.json '*/package.json'
manifests=(${listed[@]+"${listed[@]}"})
((${#manifests[@]} > 0)) || fail 'no package.json found'

# The scan prints one finding per line. A manifest it cannot parse is a
# finding; any other failure of the scan stops this script (set -e).
findings=$(
  node - ${manifests[@]+"${manifests[@]}"} <<'NODE'
const fs = require('node:fs');

// The word yarn or yarnpkg with no letter, digit or underscore beside it, in
// any letter case (Windows runs YARN.CMD as readily as yarn). A hyphen beside
// it does not hide it: "${PM:-yarn}" runs yarn.
const yarnWord = /(^|[^\p{L}\p{Nd}_])(yarn|yarnpkg)([^\p{L}\p{Nd}_]|$)/iu;

// firstYarnLine(text): the number and the text of the first line that names
// yarn, or undefined. Every line is read, comments too. Telling a comment
// from a command needs a shell parser (a "#" can sit in quotes, after an
// escape, in a substitution, or at the start of a line inside a quoted string
// that began on the line before), and a wrong guess would hide a real yarn
// call. So these files may not contain the word at all.
function firstYarnLine(text) {
  const lines = String(text).split('\n');
  const index = lines.findIndex((line) => yarnWord.test(line));
  return index === -1 ? undefined : { number: index + 1, text: lines[index].trim() };
}

for (const file of process.argv.slice(2)) {
  let manifest;
  try {
    // npm accepts a manifest that starts with a byte-order mark.
    manifest = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    console.log(`${file}: not valid JSON`);
    continue;
  }
  for (const [name, command] of Object.entries(manifest.scripts ?? {})) {
    if (firstYarnLine(command) !== undefined) {
      console.log(`${file}: script "${name}" names yarn`);
    }
  }
  if (manifest.resolutions !== undefined) {
    console.log(`${file}: has a Yarn "resolutions" field; npm reads "overrides"`);
  }
  // npm reads "workspaces" as a list, or as an object with a "packages"
  // list. It ignores "nohoist" in that object.
  const workspaces = manifest.workspaces;
  if (workspaces !== null && typeof workspaces === 'object' && !Array.isArray(workspaces) && workspaces.nohoist !== undefined) {
    console.log(`${file}: has a Yarn "workspaces.nohoist" field; npm ignores it`);
  }
  if (typeof manifest.packageManager === 'string' && !manifest.packageManager.startsWith('npm@')) {
    console.log(`${file}: packageManager is ${manifest.packageManager}, not npm`);
  }
}

for (const entry of ['Procfile', 'cmd.sh']) {
  if (fs.existsSync(entry)) {
    const found = firstYarnLine(fs.readFileSync(entry, 'utf8'));
    if (found !== undefined) {
      console.log(`${entry}: line ${found.number} names yarn (${found.text})`);
    }
  }
}
NODE
)
while IFS= read -r finding; do
  [[ -n $finding ]] || continue
  fail "$finding"
done <<<"$findings"

# Lerna must drive npm.
if [[ -f lerna.json ]]; then
  client=$(node -e 'const c = require("./lerna.json").npmClient; process.stdout.write(c === undefined ? "npm" : String(c))')
  [[ $client == npm ]] || fail "lerna.json: npmClient is \"$client\", not npm"
fi

if ((failures > 0)); then
  printf '%d package-manager check(s) failed\n' "$failures" >&2
  exit 1
fi
printf 'package manager: npm only (%d manifests checked)\n' "${#manifests[@]}"
