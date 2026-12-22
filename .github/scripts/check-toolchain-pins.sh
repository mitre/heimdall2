#!/usr/bin/env bash
# Fails when a development tool's version does not come from its one source.
#
# mise installs the tools (docs/adrs/adr-011-rpm-packaging-on-distribution-runtimes.md,
# D4). Each version has one source:
#   - Node.js: .nvmrc
#   - Go: apps/heimdall-ctl/go.mod (mise selects Go inside that folder); the
#     files that must repeat the number name the same one
#   - actionlint, golangci-lint, shellcheck, zizmor: mise.toml, exact versions
#   - the workflows: the same files, through .github/actions/toolchain
# The check asks mise which version it uses and which file gave it, then asks
# mise to install everything from the lock files (a dry run). mise reads the
# files; this script does not. It runs offline, with an empty global and
# system configuration. The RPM build does not use mise.
#
# Needs: mise and jq.
# Tests: .github/scripts/test-check-toolchain-pins.sh
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
cd "$root"
ctl=apps/heimdall-ctl
lint_tools=(actionlint golangci-lint shellcheck zizmor)

failures=0
fail() {
  printf 'FAIL: %s\n' "$1" >&2
  failures=$((failures + 1))
}

# The workflows and local actions take their tools from mise, through the
# one local action that names jdx/mise-action. A word ban, in any letter
# case: the words fail in a comment too.
toolchain_action=.github/actions/toolchain/action.yml
ci_files=$(git ls-files --cached --others --exclude-standard -- .github/workflows .github/actions |
  grep -E '^\.github/(workflows/[^/]+|actions/.+/action)\.ya?ml$' || true)
while IFS= read -r file; do
  [[ -n $file && -e $file ]] || continue
  while IFS= read -r hit; do
    [[ -n $hit ]] && fail "$file: line ${hit%%:*} sets a Node.js or Go version or installs Go or golangci-lint itself; mise does that ($toolchain_action)"
  done < <(grep -niE 'node-version|go-version|actions/setup-go@|golangci/golangci-lint-action@' "$file" || true)
  if [[ $file != "$toolchain_action" ]]; then
    while IFS= read -r hit; do
      [[ -n $hit ]] && fail "$file: line ${hit%%:*} calls jdx/mise-action; use $toolchain_action"
    done < <(grep -n 'jdx/mise-action@' "$file" || true)
  fi
done <<<"$ci_files"

# Every file that names a Go version names the one in go.mod. Not read: the
# change log and the decision records (they keep old versions), the
# converters (data and types of other tools), and the two tests that need a
# second version.
go_version=$(sed -n 's/^go //p' "$ctl/go.mod")
go_named='(^|[^A-Za-z])([Gg]olang( is |:| *>= *)|GO_VERSION:-|[Gg]o[ -]?)[0-9]+(\.[0-9]+)+'
while IFS=: read -r file line text; do
  [[ -n $file ]] || continue
  while IFS= read -r named; do
    [[ $named == "$go_version" ]] || fail "$file: line $line names Go $named; $ctl/go.mod says $go_version"
  done < <(grep -oE "$go_named" <<<"$text" | grep -oE '[0-9]+(\.[0-9]+)+$')
done < <(git grep --untracked -nIE "$go_named" -- . \
  ':!CHANGELOG' ':!docs/adrs' ':!libs/hdf-converters' \
  ':!packaging/rpm/tests/cli-acquisition.py' ':!.github/scripts/test-check-toolchain-pins.sh' || true)

# mise runs offline with an empty global and system configuration: these
# paths do not exist, so no file of the user or of the machine is read.
none=/nonexistent/heimdall-check-toolchain-pins
run_mise() { # directory, arguments of mise...
  (cd "$1" && shift && MISE_OFFLINE=1 MISE_TRUSTED_CONFIG_PATHS="$root" \
    MISE_GLOBAL_CONFIG_FILE="$none/config.toml" MISE_SYSTEM_CONFIG_FILE="$none/system.toml" \
    MISE_CONFIG_DIR="$none/config" MISE_SYSTEM_CONFIG_DIR="$none/system" mise "$@")
}
root_answer=$(run_mise . ls --current --json)
ctl_answer=$(run_mise "$ctl" ls --current --json)

# check ANSWER TOOL SOURCE: mise uses one version of TOOL, and SOURCE gave it.
check() {
  local from
  from=$(TOOL=$2 jq -r '[.[env.TOOL][]?.source.path] | join(" ")' <<<"$1")
  [[ $from == "$root/$3" ]] || fail "mise takes $2 from '${from#"$root"/}', not from $3"
}
check "$root_answer" node .nvmrc
check "$ctl_answer" node .nvmrc
check "$ctl_answer" go "$ctl/go.mod"
for tool in "${lint_tools[@]}"; do
  asked=$(TOOL=$tool jq -r '[.[env.TOOL][]?.requested_version] | join(" ")' <<<"$root_answer")
  [[ $asked =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "mise.toml does not pin $tool to one exact version (found '$asked')"
  check "$root_answer" "$tool" mise.toml
done

if ! installed=$(run_mise . install --monorepo --locked --dry-run node go "${lint_tools[@]}" 2>&1); then
  fail "mise install --monorepo --locked --dry-run failed (a version is not in the lock files): $(tr '\n' ' ' <<<"$installed")"
fi

if ((failures > 0)); then
  printf '%d toolchain check(s) failed\n' "$failures" >&2
  exit 1
fi
printf 'toolchain: every version comes from its one source and the lock files\n'
