#!/usr/bin/env bash
# Shared by the test scripts of the checks in this folder.
#
# A test script sources this file and defines one function:
#   run_check REPO   runs its check in REPO, with all output in "$work/out.txt"
# The temporary directory "$work" is left in place (finish prints its path),
# so a failing case can be inspected.

work=$(mktemp -d)
passed=0
failed=0

report() { # report ok|bad NAME
  local result=$1
  local name=$2
  if [[ $result == ok ]]; then
    passed=$((passed + 1))
    printf 'ok   %s\n' "$name"
  else
    failed=$((failed + 1))
    printf 'FAIL %s\n' "$name"
    sed 's/^/       /' "$work/out.txt"
  fi
}

expect_pass() { # expect_pass NAME REPO
  local name=$1
  local repo=$2
  if run_check "$repo"; then report ok "$name"; else report bad "$name"; fi
}

expect_fail() { # expect_fail NAME REPO TEXT: the check exits non-zero and says TEXT
  local name=$1
  local repo=$2
  local text=$3
  if run_check "$repo"; then
    report bad "$name (the check passed)"
  elif grep -qF -- "$text" "$work/out.txt"; then
    report ok "$name"
  else
    report bad "$name (failed, but without: $text)"
  fi
}

expect_true() { # expect_true NAME COMMAND...: the command gives status 0; what it printed is shown when it does not
  local name=$1
  shift
  if "$@" >"$work/out.txt" 2>&1; then report ok "$name"; else report bad "$name"; fi
}

finish() { # prints the totals; the status is 0 when every case behaved as expected
  printf '%d passed, %d failed (fixtures in %s)\n' "$passed" "$failed" "$work"
  ((failed == 0))
}
