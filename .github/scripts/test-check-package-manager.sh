#!/usr/bin/env bash
# Tests for check-package-manager.sh.
#
# Each case builds a small git repository in a temporary directory, copies the
# guard into it, and runs it there. Run from anywhere:
#   bash .github/scripts/test-check-package-manager.sh
# Exit status 0 means every case behaved as expected. The temporary directory
# is left in place (its path is printed) so a failing case can be inspected.
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
work=$(mktemp -d)

passed=0
failed=0

# new_repo NAME: a repository that the guard accepts. Prints its path.
new_repo() {
  local repo=$work/$1
  mkdir -p "$repo/.github/scripts" "$repo/apps/web"
  cp "$here/check-package-manager.sh" "$repo/.github/scripts/"
  git -C "$repo" init --quiet
  printf '{"name": "root", "workspaces": ["apps/*"]}\n' >"$repo/package.json"
  printf '{"name": "web", "scripts": {"build": "tsc"}}\n' >"$repo/apps/web/package.json"
  printf '{"lockfileVersion": 3}\n' >"$repo/package-lock.json"
  printf 'web: npm run start\n' >"$repo/Procfile"
  printf '#!/bin/sh\nnpm run start\n' >"$repo/cmd.sh"
  printf '%s\n' "$repo"
}

# The guard runs under the same bash as this script, so a run with /bin/bash
# (3.2 on macOS) tests the guard on that version too.
run_guard() {
  "$BASH" "$1/.github/scripts/check-package-manager.sh" >"$work/out.txt" 2>&1
}

report() { # report ok|bad NAME
  if [[ $1 == ok ]]; then
    passed=$((passed + 1))
    printf 'ok   %s\n' "$2"
  else
    failed=$((failed + 1))
    printf 'FAIL %s\n' "$2"
    sed 's/^/       /' "$work/out.txt"
  fi
}

expect_pass() { # expect_pass NAME REPO
  if run_guard "$2"; then report ok "$1"; else report bad "$1"; fi
}

expect_fail() { # expect_fail NAME REPO TEXT: the guard exits non-zero and says TEXT
  if run_guard "$2"; then
    report bad "$1 (the guard passed)"
  elif grep -qF -- "$3" "$work/out.txt"; then
    report ok "$1"
  else
    report bad "$1 (failed, but without: $3)"
  fi
}

repo=$(new_repo clean)
expect_pass 'an npm-only tree passes' "$repo"

repo=$(new_repo no-lock)
mv "$repo/package-lock.json" "$work/no-lock.json"
expect_fail 'a missing package-lock.json fails' "$repo" 'package-lock.json is missing'

repo=$(new_repo yarn-lock)
: >"$repo/apps/web/yarn.lock"
expect_fail 'a yarn.lock in a workspace fails' "$repo" 'apps/web/yarn.lock'

repo=$(new_repo yarnrc)
printf 'nodeLinker: node-modules\n' >"$repo/.yarnrc.yml"
expect_fail 'a Yarn configuration file fails' "$repo" '.yarnrc.yml'

repo=$(new_repo script-yarn)
printf '{"name": "web", "scripts": {"build": "yarn tsc"}}\n' >"$repo/apps/web/package.json"
expect_fail 'a package script that runs yarn fails' "$repo" 'script "build" names yarn'

repo=$(new_repo procfile-yarn)
printf 'web: yarn start\n' >"$repo/Procfile"
expect_fail 'a Procfile that runs yarn fails' "$repo" 'Procfile: line 1 names yarn'

repo=$(new_repo cmd-yarn)
printf '#!/bin/sh\nyarn start\n' >"$repo/cmd.sh"
expect_fail 'cmd.sh that runs yarn fails' "$repo" 'cmd.sh: line 2 names yarn'

repo=$(new_repo resolutions)
printf '{"name": "root", "workspaces": ["apps/*"], "resolutions": {"a": "1.0.0"}}\n' >"$repo/package.json"
expect_fail 'the Yarn resolutions field fails' "$repo" 'resolutions'

repo=$(new_repo nohoist)
printf '{"name": "root", "workspaces": {"packages": ["apps/*"], "nohoist": ["**/x"]}}\n' >"$repo/package.json"
expect_fail 'the Yarn workspaces.nohoist field fails' "$repo" 'nohoist'

repo=$(new_repo package-manager)
printf '{"name": "root", "workspaces": ["apps/*"], "packageManager": "yarn@1.22.22"}\n' >"$repo/package.json"
expect_fail 'packageManager set to yarn fails' "$repo" 'packageManager is yarn@1.22.22'

repo=$(new_repo lerna-file)
printf '{"npmClient": "npm"}\n' >"$repo/lerna.json"
expect_fail 'a lerna.json fails' "$repo" 'lerna.json exists'

repo=$(new_repo lerna-dependency)
printf '{"name": "root", "workspaces": ["apps/*"], "devDependencies": {"lerna": "^10.0.0"}}\n' >"$repo/package.json"
expect_fail 'a dependency on lerna fails' "$repo" 'package.json: depends on lerna'

repo=$(new_repo lerna-script)
printf '{"name": "web", "scripts": {"build": "lerna run build"}}\n' >"$repo/apps/web/package.json"
expect_fail 'a package script that runs lerna fails' "$repo" 'script "build" names lerna'

repo=$(new_repo lerna-workflow)
mkdir -p "$repo/.github/workflows"
printf 'jobs:\n  build:\n    steps:\n      - run: npx lerna run build\n' >"$repo/.github/workflows/ci.yml"
expect_fail 'a workflow that runs lerna fails' "$repo" '.github/workflows/ci.yml: line 4 names lerna'

repo=$(new_repo workflow-yarn)
mkdir -p "$repo/.github/workflows"
printf 'jobs:\n  build:\n    steps:\n      - run: yarn install\n' >"$repo/.github/workflows/ci.yml"
expect_fail 'a workflow that runs yarn fails' "$repo" '.github/workflows/ci.yml: line 4 names yarn'

repo=$(new_repo workflow-npm)
mkdir -p "$repo/.github/workflows" "$repo/.github/actions/setup"
printf 'jobs:\n  build:\n    steps:\n      - run: npm ci\n' >"$repo/.github/workflows/ci.yml"
printf 'runs:\n  using: composite\n  steps:\n    - run: npm ci\n      shell: bash\n' >"$repo/.github/actions/setup/action.yml"
expect_pass 'a workflow and a local action that run npm pass' "$repo"

printf '%d passed, %d failed (fixtures in %s)\n' "$passed" "$failed" "$work"
((failed == 0))
