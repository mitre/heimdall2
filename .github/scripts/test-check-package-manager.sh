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
guard=$here/check-package-manager.sh
work=$(mktemp -d)

passed=0
failed=0

# new_repo NAME [WITHOUT]: a repository that the guard accepts. Prints its
# path. WITHOUT leaves out one part: "lock" or "manifests".
new_repo() {
  local repo=$work/$1 without=${2:-}
  mkdir -p "$repo/.github/scripts" "$repo/apps/web"
  cp "$guard" "$repo/.github/scripts/"
  git -C "$repo" init --quiet
  if [[ $without != manifests ]]; then
    printf '{"name": "root", "scripts": {"build": "npm run --workspace web build"}}\n' >"$repo/package.json"
    printf '{"name": "web", "scripts": {"build": "tsc"}}\n' >"$repo/apps/web/package.json"
  fi
  if [[ $without != lock ]]; then
    printf '{"lockfileVersion": 3}\n' >"$repo/package-lock.json"
  fi
  printf '{"npmClient": "npm"}\n' >"$repo/lerna.json"
  printf 'web: npm run start\n' >"$repo/Procfile"
  printf '#!/bin/sh\nnpm run start\n' >"$repo/cmd.sh"
  # Track the root manifest only: the guard must also see files that are
  # not tracked yet.
  if [[ $without != manifests ]]; then
    git -C "$repo" add package.json
  fi
  printf '%s\n' "$repo"
}

run_guard() {
  # The guard runs under the same bash as this script, so a run with
  # /bin/bash (3.2 on macOS) tests the guard on that version too.
  "$BASH" "$1/.github/scripts/check-package-manager.sh" >"$work/out.txt" 2>&1
}

report() {
  local outcome=$1 name=$2
  if [[ $outcome == ok ]]; then
    passed=$((passed + 1))
    printf 'ok   %s\n' "$name"
  else
    failed=$((failed + 1))
    printf 'FAIL %s\n' "$name"
    sed 's/^/       /' "$work/out.txt"
  fi
}

# expect_pass NAME REPO
expect_pass() {
  if run_guard "$2"; then report ok "$1"; else report bad "$1"; fi
}

# expect_fail NAME REPO TEXT: the guard must exit non-zero and say TEXT.
expect_fail() {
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

repo=$(new_repo no-lock lock)
expect_fail 'a missing package-lock.json fails' "$repo" 'package-lock.json is missing'

repo=$(new_repo root-yarn-lock)
: >"$repo/yarn.lock"
expect_fail 'a yarn.lock at the root fails' "$repo" 'yarn.lock'

repo=$(new_repo nested-yarn-lock)
: >"$repo/apps/web/yarn.lock"
expect_fail 'a yarn.lock inside a workspace fails, tracked or not' "$repo" 'apps/web/yarn.lock'

repo=$(new_repo yarnrc)
printf 'nodeLinker: node-modules\n' >"$repo/.yarnrc.yml"
expect_fail 'a Yarn configuration file fails' "$repo" '.yarnrc.yml'

repo=$(new_repo script-yarn)
printf '{"name": "web", "scripts": {"build": "yarn tsc"}}\n' >"$repo/apps/web/package.json"
expect_fail 'a script that runs yarn fails' "$repo" 'script "build" names yarn'

repo=$(new_repo script-yarnpkg)
printf '{"name": "web", "scripts": {"setup": "yarnpkg install"}}\n' >"$repo/apps/web/package.json"
expect_fail 'a script that runs yarnpkg fails' "$repo" 'script "setup" names yarn'

repo=$(new_repo script-upper-case)
printf '{"name": "web", "scripts": {"build": "YARN.CMD build"}}\n' >"$repo/apps/web/package.json"
expect_fail 'a script that names yarn in upper case fails (Windows runs it)' "$repo" 'script "build" names yarn'

repo=$(new_repo procfile-mixed-case)
printf 'web: Yarn start\n' >"$repo/Procfile"
expect_fail 'a Procfile that names yarn in mixed case fails' "$repo" 'Procfile: line 1 names yarn'

# npm reads a manifest that starts with a byte-order mark (\357\273\277).
repo=$(new_repo manifest-bom)
printf '\357\273\277{"name": "web", "scripts": {"build": "tsc"}}\n' >"$repo/apps/web/package.json"
expect_pass 'a manifest that starts with a byte-order mark passes' "$repo"

repo=$(new_repo script-similar-word)
printf '{"name": "web", "scripts": {"knit": "knitter --yarns 3 yarnball myyarn caféyarn yarné"}}\n' >"$repo/apps/web/package.json"
expect_pass 'a script whose words only contain the letters "yarn" passes' "$repo"

# A hyphen does not hide the word: "${PACKAGE_MANAGER:-yarn}" runs yarn when
# the variable is not set.
repo=$(new_repo shell-default)
printf '#!/bin/sh\n"\044{PACKAGE_MANAGER:-yarn}" start\n' >"$repo/cmd.sh"
expect_fail 'cmd.sh that falls back to yarn through a shell default fails' "$repo" 'cmd.sh: line 2 names yarn'

repo=$(new_repo hyphenated-word)
printf '{"name": "web", "scripts": {"knit": "my-yarn-tool"}}\n' >"$repo/apps/web/package.json"
expect_fail 'a script with yarn as a hyphenated part of a name fails (the guard does not guess)' "$repo" 'script "knit" names yarn'

repo=$(new_repo untracked-manifest)
mkdir -p "$repo/libs/new"
printf '{"name": "new", "scripts": {"build": "yarn build"}}\n' >"$repo/libs/new/package.json"
expect_fail 'a manifest that is not yet tracked is still checked' "$repo" 'libs/new/package.json'

repo=$(new_repo bad-json)
printf '{"name": "web", "scripts": {\n' >"$repo/apps/web/package.json"
expect_fail 'a manifest that is not valid JSON fails' "$repo" 'apps/web/package.json: not valid JSON'

repo=$(new_repo resolutions)
printf '{"name": "root", "resolutions": {"left-pad": "1.3.0"}}\n' >"$repo/package.json"
expect_fail 'the Yarn resolutions field fails' "$repo" 'resolutions'

repo=$(new_repo nohoist)
printf '{"name": "web", "workspaces": {"nohoist": ["**"]}}\n' >"$repo/apps/web/package.json"
expect_fail 'the Yarn workspaces.nohoist field fails' "$repo" 'nohoist'

repo=$(new_repo workspaces-array)
printf '{"name": "root", "workspaces": ["apps/*"]}\n' >"$repo/package.json"
expect_pass 'an npm workspaces list passes' "$repo"

repo=$(new_repo package-manager-yarn)
printf '{"name": "root", "packageManager": "yarn@1.22.22"}\n' >"$repo/package.json"
expect_fail 'packageManager set to yarn fails' "$repo" 'packageManager is yarn@1.22.22'

repo=$(new_repo package-manager-npm)
printf '{"name": "root", "packageManager": "npm@11.19.1"}\n' >"$repo/package.json"
expect_pass 'packageManager set to npm passes' "$repo"

repo=$(new_repo lerna-yarn)
printf '{"npmClient": "yarn"}\n' >"$repo/lerna.json"
expect_fail 'lerna driving yarn fails' "$repo" 'npmClient is "yarn"'

repo=$(new_repo procfile-yarn)
printf 'web: yarn start\n' >"$repo/Procfile"
expect_fail 'a Procfile that runs yarn fails' "$repo" 'Procfile'

repo=$(new_repo cmd-yarnpkg)
printf '#!/bin/sh\nyarnpkg start\n' >"$repo/cmd.sh"
expect_fail 'cmd.sh that runs yarnpkg fails' "$repo" 'cmd.sh'

# Procfile and cmd.sh may not contain the word yarn at all, not even in a
# comment. The guard does not parse shell: a line that starts with "#" can be
# the end of a quoted string that began on the line before, and the command
# after it would run.
repo=$(new_repo comment-line)
printf '#!/bin/sh\n# this was "yarn start"\nnpm run start\n' >"$repo/cmd.sh"
expect_fail 'a comment line in cmd.sh that names yarn fails (the guard does not parse shell)' "$repo" 'cmd.sh: line 2 names yarn'

repo=$(new_repo comment-line-procfile)
printf '\t# migrated from yarn\nweb: npm run start\n' >"$repo/Procfile"
expect_fail 'a comment line in a Procfile that names yarn fails' "$repo" 'Procfile: line 1 names yarn'

repo=$(new_repo quote-over-two-lines)
printf '#!/bin/sh\nprintf "release\n#42" && yarn build\n' >"$repo/cmd.sh"
expect_fail 'cmd.sh that runs yarn on a line that starts with # inside a quoted string fails' "$repo" 'cmd.sh: line 3 names yarn'

repo=$(new_repo line-continuation)
printf '#!/bin/sh\necho a\\\n#b && yarn start\n' >"$repo/cmd.sh"
expect_fail 'cmd.sh that runs yarn on a line that starts with # after a line continuation fails' "$repo" 'cmd.sh: line 3 names yarn'

repo=$(new_repo shebang-yarn)
printf '#!/usr/bin/env yarn\nstart\n' >"$repo/cmd.sh"
expect_fail 'cmd.sh whose first line runs yarn as the interpreter fails' "$repo" 'cmd.sh: line 1 names yarn'

repo=$(new_repo trailing-comment)
printf '#!/bin/sh\nnpm run start # this was "yarn start"\n' >"$repo/cmd.sh"
expect_fail 'a comment after a command that names yarn fails' "$repo" 'cmd.sh: line 2 names yarn'

repo=$(new_repo escaped-space-hash)
printf '#!/bin/sh\necho release\\ #1 && yarn build\n' >"$repo/cmd.sh"
expect_fail 'cmd.sh that runs yarn after an escaped space and a # fails' "$repo" 'cmd.sh: line 2 names yarn'

repo=$(new_repo substitution-hash)
# \044 is the dollar sign: the file gets  echo "$(echo "step #1")" && yarn start
printf '#!/bin/sh\necho "\044(echo "step #1")" && yarn start\n' >"$repo/cmd.sh"
expect_fail 'cmd.sh that runs yarn after a # inside a command substitution fails' "$repo" 'cmd.sh: line 2 names yarn'

repo=$(new_repo script-quoted-yarn)
printf '{"name": "web", "scripts": {"dev": "concurrently \\"yarn api\\" \\"yarn web\\""}}\n' >"$repo/apps/web/package.json"
expect_fail 'a script that names yarn inside quotes fails' "$repo" 'script "dev" names yarn'

repo=$(new_repo broken-symlink)
ln -s missing-target "$repo/apps/web/yarn.lock"
expect_fail 'a yarn.lock that is a broken symbolic link fails' "$repo" 'apps/web/yarn.lock exists'

repo=$(new_repo quoted-hash-cmd)
printf '#!/bin/sh\necho "step #1" && yarn start\n' >"$repo/cmd.sh"
expect_fail 'cmd.sh that runs yarn after a quoted # fails' "$repo" 'cmd.sh: line 2 names yarn'

repo=$(new_repo quoted-hash-procfile)
printf "release: echo ' # ready' && yarn migrate\n" >"$repo/Procfile"
expect_fail 'a Procfile that runs yarn after a quoted # fails' "$repo" 'Procfile: line 1 names yarn'

repo=$(new_repo script-comment)
printf '{"name": "web", "scripts": {"build": "tsc # formerly yarn tsc"}}\n' >"$repo/apps/web/package.json"
expect_fail 'a script whose comment names yarn fails (the guard does not parse shell)' "$repo" 'script "build" names yarn'

repo=$(new_repo script-quoted-hash)
printf '{"name": "web", "scripts": {"build": "echo \\"step #1\\" && yarn tsc"}}\n' >"$repo/apps/web/package.json"
expect_fail 'a script that runs yarn after a quoted # fails' "$repo" 'script "build" names yarn'

# git prints a path with a non-ASCII character in quotes with escapes unless
# it is asked for exact names.
repo=$(new_repo unusual-lock-path)
mkdir -p "$repo/apps/café"
: >"$repo/apps/café/yarn.lock"
expect_fail 'a yarn.lock under a non-ASCII directory fails' "$repo" 'apps/café/yarn.lock exists'

repo=$(new_repo unusual-manifest-path)
mkdir -p "$repo/libs/café menu"
printf '{"name": "menu", "scripts": {"build": "yarn build"}}\n' >"$repo/libs/café menu/package.json"
expect_fail 'a manifest under a non-ASCII directory with a space is checked' "$repo" 'libs/café menu/package.json: script "build" names yarn'

repo=$(new_repo yarn-directory)
mkdir -p "$repo/.yarn/releases" "$repo/apps/web/.yarn/cache"
: >"$repo/.yarn/releases/yarn-4.cjs"
: >"$repo/.yarn/releases/second.cjs"
: >"$repo/apps/web/.yarn/cache/a.zip"
: >"$repo/apps/web/.yarn/cache/b.zip"
expect_fail 'a .yarn directory at the root fails' "$repo" 'FAIL: .yarn exists'
if [[ $(grep -c -F 'FAIL: .yarn exists' "$work/out.txt") == 1 && $(grep -c -F 'FAIL: apps/web/.yarn exists' "$work/out.txt") == 1 ]]; then
  report ok 'each .yarn directory is reported once'
else
  report bad 'each .yarn directory is reported once'
fi

# npm reads the object form of "workspaces" when it has a "packages" list.
repo=$(new_repo workspaces-object)
printf '{"name": "root", "workspaces": {"packages": ["apps/*"]}}\n' >"$repo/package.json"
expect_pass 'the object form of workspaces without nohoist passes' "$repo"

repo=$(new_repo no-manifest manifests)
expect_fail 'a tree with no package.json fails cleanly' "$repo" 'no package.json found'

# A directory that is not a git repository: the guard cannot list files and
# must not report success.
mkdir -p "$work/not-a-repo/.github/scripts"
cp "$guard" "$work/not-a-repo/.github/scripts/"
printf '{"name": "root"}\n' >"$work/not-a-repo/package.json"
printf '{"lockfileVersion": 3}\n' >"$work/not-a-repo/package-lock.json"
export GIT_CEILING_DIRECTORIES=$work
expect_fail 'outside a git repository the guard says that git failed' "$work/not-a-repo" 'git could not list the files'
unset GIT_CEILING_DIRECTORIES

printf '%d passed, %d failed (fixtures in %s)\n' "$passed" "$failed" "$work"
((failed == 0))
