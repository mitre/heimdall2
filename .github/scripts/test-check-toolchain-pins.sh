#!/usr/bin/env bash
# Tests for check-toolchain-pins.sh.
#
# Each case builds a small git repository in a temporary directory with the
# pins of this repository (.nvmrc, mise.toml, mise.lock and the toolchain
# action), changes one thing, and runs the check there. The versions come
# from those files, so a new pin needs no change here. It needs mise and jq,
# as the check does, and it runs offline. Run from anywhere:
#   bash .github/scripts/test-check-toolchain-pins.sh
# Exit status 0 means every case behaved as expected.
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../.." && pwd)
# shellcheck source-path=SCRIPTDIR
# shellcheck source=test-helpers.sh
source "$here/test-helpers.sh"

run_check() {
  local repo=$1
  "$BASH" "$repo/.github/scripts/check-toolchain-pins.sh" >"$work/out.txt" 2>&1
}

# new_repo NAME: a repository with the pins of this one. Prints its path.
new_repo() {
  local repo=$work/$1
  mkdir -p "$repo/.github/scripts" "$repo/.github/workflows" "$repo/.github/actions/toolchain"
  cp "$here/check-toolchain-pins.sh" "$repo/.github/scripts/"
  cp "$root/.nvmrc" "$root/mise.toml" "$root/mise.lock" "$repo/"
  cp "$root/.github/actions/toolchain/action.yml" "$repo/.github/actions/toolchain/"
  printf 'jobs:\n  build:\n    steps:\n      - uses: ./.github/actions/toolchain\n        with:\n          tools: node\n' >"$repo/.github/workflows/ci.yml"
  git -C "$repo" init --quiet
  printf '%s\n' "$repo"
}

# pin TOOL: the version that mise.toml gives TOOL.
pin() {
  local tool=$1
  local line
  line=$(grep -E "^$tool = \"" "$root/mise.toml")
  line=${line#*\"}
  printf '%s\n' "${line%\"*}"
}

# replace FILE OLD NEW: changes the one OLD in FILE to NEW. A case that
# changes nothing would pass for the wrong reason, so a missing OLD stops
# the run.
replace() {
  local file=$1
  local old=$2
  local new=$3
  local text
  text=$(<"$file")
  if [[ $text != *"$old"* ]]; then
    printf 'test-check-toolchain-pins.sh: %s has no "%s"\n' "$file" "$old" >&2
    exit 2
  fi
  printf '%s\n' "${text/"$old"/$new}" >"$file"
}

node_version=$(<"$root/.nvmrc")
actionlint=$(pin actionlint)
shellcheck=$(pin shellcheck)
zizmor=$(pin zizmor)

repo=$(new_repo clean)
expect_pass 'the pins of this repository pass' "$repo"

repo=$(new_repo workflow-node-version)
printf '      - uses: actions/setup-node@v6\n        with:\n          node-version: 24\n' >>"$repo/.github/workflows/ci.yml"
expect_fail 'a workflow that sets a Node.js version itself fails' "$repo" '.github/workflows/ci.yml: line 9 sets a Node.js version itself'

repo=$(new_repo action-node-version)
printf '    # node-version: 24\n' >>"$repo/.github/actions/toolchain/action.yml"
expect_fail 'the toolchain action that names a Node.js version itself fails' "$repo" '.github/actions/toolchain/action.yml: line'

repo=$(new_repo workflow-mise-action)
printf '      - uses: jdx/mise-action@v5\n' >>"$repo/.github/workflows/ci.yml"
expect_fail 'a workflow that calls the mise action itself fails' "$repo" '.github/workflows/ci.yml: line 7 calls jdx/mise-action'

repo=$(new_repo node-second-source)
replace "$repo/mise.toml" '[tools]' "[tools]
node = \"$node_version\""
expect_fail 'a second source for the Node.js version fails' "$repo" "mise takes node from 'mise.toml', not from .nvmrc"

repo=$(new_repo node-no-source)
mv "$repo/.nvmrc" "$work/node-no-source.nvmrc"
expect_fail 'no source for the Node.js version fails' "$repo" "mise takes node from '', not from .nvmrc"

repo=$(new_repo loose-pin)
replace "$repo/mise.toml" "actionlint = \"$actionlint\"" "actionlint = \"${actionlint%.*}\""
expect_fail 'a lint tool without an exact version fails' "$repo" "mise.toml does not pin actionlint to one exact version (found '${actionlint%.*}')"

repo=$(new_repo other-file)
replace "$repo/mise.toml" "zizmor = \"$zizmor\"" ''
printf '[tools]\nzizmor = "%s"\n' "$zizmor" >"$repo/mise.local.toml"
expect_fail 'a lint tool that another file pins fails' "$repo" "mise takes zizmor from 'mise.local.toml', not from mise.toml"

repo=$(new_repo not-locked)
replace "$repo/mise.toml" "shellcheck = \"$shellcheck\"" 'shellcheck = "0.0.1"'
expect_fail 'a version that the lock file does not have fails' "$repo" 'mise install --locked --dry-run failed'

finish
