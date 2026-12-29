#!/usr/bin/env bash
# Fails when a development tool's version does not come from its one source.
#
# mise installs the tools. Each version has one source:
#   - Node.js: .nvmrc
#   - actionlint, shellcheck, zizmor: mise.toml, exact versions
#   - the workflows: the same files, through .github/actions/toolchain
# The check asks mise which version it uses and which file gave it, then asks
# mise to install everything from the lock file (a dry run). mise reads the
# files; this script does not. It runs offline, with an empty global and
# system configuration.
#
# Needs: mise and jq.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
cd "$root"
lint_tools=(actionlint shellcheck zizmor)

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
    [[ -n $hit ]] && fail "$file: line ${hit%%:*} sets a Node.js version itself; mise does that ($toolchain_action)"
  done < <(grep -niE 'node-version' "$file" || true)
  if [[ $file != "$toolchain_action" ]]; then
    while IFS= read -r hit; do
      [[ -n $hit ]] && fail "$file: line ${hit%%:*} calls jdx/mise-action; use $toolchain_action"
    done < <(grep -n 'jdx/mise-action@' "$file" || true)
  fi
done <<<"$ci_files"

# mise runs offline with an empty global and system configuration: these
# paths do not exist, so no file of the user or of the machine is read.
none=/nonexistent/heimdall-check-toolchain-pins
run_mise() { # arguments of mise...
  MISE_OFFLINE=1 MISE_TRUSTED_CONFIG_PATHS="$root" \
    MISE_GLOBAL_CONFIG_FILE="$none/config.toml" MISE_SYSTEM_CONFIG_FILE="$none/system.toml" \
    MISE_CONFIG_DIR="$none/config" MISE_SYSTEM_CONFIG_DIR="$none/system" mise "$@"
}
answer=$(run_mise ls --current --json)

# check TOOL SOURCE: mise uses one version of TOOL, and SOURCE gave it.
check() {
  local tool=$1
  local source_file=$2
  local from
  from=$(TOOL=$tool jq -r '[.[env.TOOL][]?.source.path] | join(" ")' <<<"$answer")
  [[ $from == "$root/$source_file" ]] || fail "mise takes $tool from '${from#"$root"/}', not from $source_file"
}
check node .nvmrc
for tool in "${lint_tools[@]}"; do
  asked=$(TOOL=$tool jq -r '[.[env.TOOL][]?.requested_version] | join(" ")' <<<"$answer")
  [[ $asked =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "mise.toml does not pin $tool to one exact version (found '$asked')"
  check "$tool" mise.toml
done

if ! installed=$(run_mise install --locked --dry-run node "${lint_tools[@]}" 2>&1); then
  fail "mise install --locked --dry-run failed (a version is not in the lock file): $(tr '\n' ' ' <<<"$installed")"
fi

if ((failures > 0)); then
  printf '%d toolchain check(s) failed\n' "$failures" >&2
  exit 1
fi
printf 'toolchain: every version comes from its one source and the lock file\n'
