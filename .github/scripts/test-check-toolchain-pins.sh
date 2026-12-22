#!/usr/bin/env bash
# Tests for the Go version rule of check-toolchain-pins.sh: every tracked file
# that names a Go version names the one in apps/heimdall-ctl/go.mod.
#
# Each case builds a small git repository in a temporary directory from the
# real mise files, copies the guard into it, and runs it there. Needs what the
# guard needs: mise and jq. Run from anywhere:
#   bash .github/scripts/test-check-toolchain-pins.sh
# The temporary directory is left in place (its path is printed) so a failing
# case can be inspected.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
work=$(mktemp -d)
pinned=$(sed -n 's/^go //p' "$root/apps/heimdall-ctl/go.mod")
other=1.2.3

passed=0
failed=0

# new_repo NAME: a repository that the guard accepts. Prints its path.
new_repo() {
  local repo=$work/$1 file
  for file in .nvmrc mise.toml mise.lock .github/actions/toolchain/action.yml \
    .github/scripts/check-toolchain-pins.sh \
    apps/heimdall-ctl/{go.mod,mise.toml,mise.lock,tools/go.mod}; do
    mkdir -p "$repo/$(dirname "$file")"
    cp "$root/$file" "$repo/$file"
  done
  git -C "$repo" init --quiet
  printf '%s\n' "$repo"
}

run_guard() {
  "$BASH" "$1/.github/scripts/check-toolchain-pins.sh" >"$work/out.txt" 2>&1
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

# The ways this repository writes a Go version, one per line; @ stands
# for the version.
forms=()
while IFS= read -r form; do forms+=("$form"); done <<'FORMS'
go @
Uses Go @ here.
test "$(go env GOVERSION)" = go@
PATH=/opt/heimdall-build/go-@/bin
COPY --from=golang:@ /usr/local/go /usr/local/go
BuildRequires:  golang >= @
# golang is @ on EL8
GO_VERSION="${GO_VERSION:-@}"
FORMS

repo=$(new_repo same)
printf '%s\n' "${forms[@]//@/$pinned}" >"$repo/pins.txt"
expect_pass "every form with the go.mod version ($pinned) passes" "$repo"

repo=$(new_repo different)
number=0
for form in "${forms[@]}"; do
  number=$((number + 1))
  printf '%s\n' "${form//@/$other}" >"$repo/pins.txt"
  expect_fail "form $number with another version fails: $form" "$repo" "pins.txt: line 1 names Go $other"
done

repo=$(new_repo tools-module)
printf 'module tools\n\ngo %s\n' "$other" >"$repo/apps/heimdall-ctl/tools/go.mod"
expect_fail 'a different version in tools/go.mod fails' "$repo" "apps/heimdall-ctl/tools/go.mod: line 3 names Go $other"

repo=$(new_repo longer)
printf 'Uses Go %s0 here.\n' "$pinned" >"$repo/pins.txt"
expect_fail 'a version that only starts with the pinned one fails' "$repo" "names Go ${pinned}0"

repo=$(new_repo history)
mkdir -p "$repo/docs/adrs"
printf 'Checked: Go %s\n' "$other" | tee "$repo/CHANGELOG" >"$repo/docs/adrs/adr-001.md"
expect_pass 'the change log and the decision records may name old versions' "$repo"

repo=$(new_repo other-words)
printf 'mongo 7.0.1\ngolang.org/x/sys v0.42.0\ngolangci-lint 2.15.0\ncargo 1.80.0\n' >"$repo/pins.txt"
expect_pass 'versions of other tools pass' "$repo"

printf '%d passed, %d failed (fixtures in %s)\n' "$passed" "$failed" "$work"
((failed == 0))
