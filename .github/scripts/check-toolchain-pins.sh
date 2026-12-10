#!/usr/bin/env bash
# Fails when the development toolchain is not pinned in one place.
#
# mise installs the tools (docs/adrs/adr-011-rpm-packaging-on-distribution-runtimes.md,
# D4). Each version has one source:
#   - Node.js: .nvmrc
#   - Go: the "go" line of apps/heimdall-ctl/go.mod (mise selects Go inside
#     that folder; its lock is apps/heimdall-ctl/mise.lock)
#   - actionlint, shellcheck, golangci-lint, zizmor: mise.toml, as exact
#     versions, with their downloads and checksums in mise.lock
#
# The check asks mise which version it would use and which file gave it, so
# mise reads the TOML, not this script. It then reads the two lock files
# with a TOML reader. It installs nothing and needs no network. The RPM build
# does not use mise.
#
# Needs: mise, jq and Python 3.11 or newer (for its TOML reader).
set -euo pipefail
unset CDPATH

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
cd "$root"

ctl=apps/heimdall-ctl
lint_tools=(actionlint golangci-lint shellcheck zizmor)
# The platforms that each lock entry must cover.
platforms='linux-arm64 linux-arm64-musl linux-x64 linux-x64-musl macos-arm64 macos-x64 windows-x64'
# A second file that mise would read a version from.
other_version_files=(.node-version .tool-versions "$ctl/.go-version" "$ctl/.tool-versions" "$ctl/go.work")

failures=0
fail() {
  printf 'FAIL: %s\n' "$1" >&2
  failures=$((failures + 1))
}
stop_if_failed() {
  if ((failures > 0)); then
    printf '%d toolchain check(s) failed\n' "$failures" >&2
    exit 1
  fi
}

mise=$(command -v mise || true)
for program in mise jq python3; do
  if ! command -v "$program" >/dev/null 2>&1; then
    fail "$program is not installed"
  fi
done
# tomllib, the TOML reader of Python, came with Python 3.11.
if command -v python3 >/dev/null 2>&1 && ! python3 -c 'import tomllib' 2>/dev/null; then
  fail "python3 is $(python3 --version 2>&1), and the check needs Python 3.11 or newer"
fi
for file in mise.toml mise.lock .nvmrc "$ctl/go.mod" "$ctl/mise.toml" "$ctl/mise.lock"; do
  if [[ ! -f $file ]]; then
    fail "$file is missing"
  fi
done
for file in "${other_version_files[@]}"; do
  if [[ -e $file ]]; then
    fail "$file is a second source of a version; remove it"
  fi
done
stop_if_failed

# mise runs with this repository's configuration only: an empty home folder
# and empty configuration folders (so no file of the user or of the machine
# is read), no folder above the repository, and no MISE_ variable of the
# calling shell that could supply a version or a setting. It runs offline.
# The trust that mise needs to read mise.toml is given for this run only.
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -p "$scratch/home" "$scratch/config" "$scratch/system"
: >"$scratch/global.toml"
: >"$scratch/system.toml"
run_mise() { # directory, arguments of mise...
  local directory=$1
  shift
  (
    cd "$directory"
    env -i HOME="$scratch/home" PATH="$PATH" \
      ${TMPDIR:+TMPDIR="$TMPDIR"} \
      MISE_OFFLINE=1 \
      MISE_TRUSTED_CONFIG_PATHS="$root" \
      MISE_CONFIG_DIR="$scratch/config" \
      MISE_SYSTEM_CONFIG_DIR="$scratch/system" \
      MISE_GLOBAL_CONFIG_FILE="$scratch/global.toml" \
      MISE_SYSTEM_CONFIG_FILE="$scratch/system.toml" \
      MISE_CEILING_PATHS="$(dirname "$root")" \
      "$mise" "$@"
  )
}

# ask NAME DIRECTORY ARGUMENTS...: runs mise and keeps its answer in the
# file $scratch/NAME.json. A failure of mise is a failure of the check.
ask() {
  local name=$1
  shift
  if ! run_mise "$@" >"$scratch/$name.json" 2>"$scratch/$name.err"; then
    fail "mise ${*:2} failed in $1: $(tr '\n' ' ' <"$scratch/$name.err")"
  fi
}
ask root . ls --current --json
ask ctl "$ctl" ls --current --json
ask settings . settings ls --all --json
ask ctl-settings "$ctl" settings ls --all --json
ask variables . env --json
ask ctl-variables "$ctl" env --json
stop_if_failed

# value NAME FILTER [TOOL]: one value from an answer of mise. The filter
# names the tool as env.TOOL.
value() {
  TOOL=${3:-} jq -r "$2" "$scratch/$1.json"
}

exact='^[0-9]+\.[0-9]+\.[0-9]+$'

# check_lock TOOL VERSION LOCK: the lock has exactly one entry of this version
# of the tool, and that entry has, for each platform, a download address and
# a SHA-256 checksum of full length. Python reads the lock as TOML, so the
# check does not depend on how the file is laid out.
check_lock() {
  local problems
  if ! problems=$(TOOL=$1 VERSION=$2 PLATFORMS=$platforms python3 -c '
import os, re, sys, tomllib

tool, version = os.environ["TOOL"], os.environ["VERSION"]
with open(sys.argv[1], "rb") as lock:
    entries = tomllib.load(lock).get("tools", {}).get(tool, [])
if isinstance(entries, dict):
    entries = [entries]
if len(entries) != 1 or entries[0].get("version") != version:
    found = ", ".join(str(entry.get("version")) for entry in entries) or "none"
    print("it must have one entry, of version", version + ";", "it has:", found)
    sys.exit(0)
digest = re.compile("sha256:[0-9a-f]{64}|sha512:[0-9a-f]{128}|blake3:[0-9a-f]{64}")
by_address = {}
for platform in os.environ["PLATFORMS"].split():
    record = entries[0].get("platforms." + platform)
    if record is None:
        record = entries[0].get("platforms", {}).get(platform, {})
    checksum, address = str(record.get("checksum", "")), str(record.get("url", ""))
    if not digest.fullmatch(checksum):
        print("no full checksum for", platform)
    if not re.fullmatch(r"https://\S+", address):
        print("no https download address for", platform)
    elif by_address.setdefault(address, checksum) != checksum:
        print("two checksums for one download address, at", platform)
' "$3" 2>&1); then
    fail "$3 could not be read as TOML: $(tr '\n' ' ' <<<"$problems")"
  elif [[ -n $problems ]]; then
    fail "$3, $1 $2: $(tr '\n' ';' <<<"$problems") run: mise lock"
  fi
}

# check_tool ANSWER TOOL SOURCE VERSION: mise uses exactly one version of the
# tool, it is VERSION, and the file that gave it is SOURCE.
check_tool() {
  local answer=$1 tool=$2 source=$3 version=$4 uses from
  uses=$(value "$answer" '(.[env.TOOL] // []) | map(.version) | join(" ")' "$tool")
  from=$(value "$answer" '(.[env.TOOL] // []) | map(.source.path // "") | join(" ")' "$tool")
  if [[ $uses != "$version" ]]; then
    fail "mise would use $tool '$uses', and $source says '$version'"
  fi
  if [[ $from != "$root/$source" ]]; then
    fail "mise takes the version of $tool from '${from#"$root"/}', not from $source"
  fi
}

node_source=$(tr -d '[:space:]' <.nvmrc)
node_source=${node_source#v}
# Go itself, and mise, take a "toolchain" line of go.mod before its "go" line.
go_source=$(tr -d '\r' <"$ctl/go.mod" | awk '
  $1 == "toolchain" && $2 != "default" && !chain { chain = $2; sub(/^go/, "", chain) }
  $1 == "go" && !line { line = $2 }
  END { print (chain ? chain : line) }
')
if [[ ! $node_source =~ $exact ]]; then
  fail ".nvmrc does not hold an exact version (found '$node_source')"
fi
if [[ ! $go_source =~ $exact ]]; then
  fail "$ctl/go.mod does not give an exact Go version in its toolchain or go line (found '$go_source')"
fi
stop_if_failed

# The tools that mise selects, and no other: at the root, and inside the
# folder of heimdall-ctl, where Go is added.
expected_root=$(printf '%s\n' "${lint_tools[@]}" node | LC_ALL=C sort | tr '\n' ' ')
expected_ctl=$(printf '%s\n' "${lint_tools[@]}" node go | LC_ALL=C sort | tr '\n' ' ')
found_root=$(value root 'keys | sort | join(" ")')
found_ctl=$(value ctl 'keys | sort | join(" ")')
if [[ "$found_root " != "$expected_root" ]]; then
  fail "at the root mise selects '$found_root', expected '${expected_root% }'"
fi
if [[ "$found_ctl " != "$expected_ctl" ]]; then
  fail "in $ctl mise selects '$found_ctl', expected '${expected_ctl% }'"
fi

for answer in root ctl; do
  check_tool "$answer" node .nvmrc "$node_source"
done
check_tool ctl go "$ctl/go.mod" "$go_source"
check_lock node "$node_source" mise.lock
check_lock go "$go_source" "$ctl/mise.lock"

for tool in "${lint_tools[@]}"; do
  # What mise.toml asks for must be an exact version, not a range or "latest".
  asked=$(value root '(.[env.TOOL] // []) | map(.requested_version // "") | join(" ")' "$tool")
  if [[ ! $asked =~ $exact ]]; then
    fail "mise.toml does not pin $tool to one exact version (found '$asked')"
    continue
  fi
  for answer in root ctl; do
    check_tool "$answer" "$tool" mise.toml "$asked"
  done
  check_lock "$tool" "$asked" mise.lock
done

for answer in settings ctl-settings; do
  if [[ $(value "$answer" '.lockfile') != true ]]; then
    fail "the setting \"lockfile\" is not true ($answer): mise would not use the lock files"
  fi
  # Without this, a folder with a package.json and no .nvmrc of its own
  # would take a Node.js version from package.json.
  if [[ $(value "$answer" '(.idiomatic_version_file_disable_files // []) | index("node:package.json") != null') != true ]]; then
    fail "the setting idiomatic_version_file_disable_files does not name node:package.json ($answer)"
  fi
done

# mise must not hand Go another toolchain than the one of go.mod.
for answer in variables ctl-variables; do
  forced=$(value "$answer" '.GOTOOLCHAIN // ""')
  if [[ -n $forced ]]; then
    fail "mise gives GOTOOLCHAIN the value '$forced' ($answer); the Go version comes from $ctl/go.mod"
  fi
done

# One lock beside each configuration: mise.toml must say so, because a newer
# mise moves the locks of a monorepo into one file when it is not said.
if ! layout=$(python3 -c '
import sys, tomllib

with open("mise.toml", "rb") as config:
    print(tomllib.load(config).get("monorepo", {}).get("lockfile"))
' 2>&1); then
  fail "mise.toml could not be read as TOML: $layout"
elif [[ $layout != False ]]; then
  fail "mise.toml: [monorepo] lockfile must be false (found '$layout'): the Go lock is in $ctl"
fi

# The last word is mise: in locked mode it must find every tool of the
# repository in the lock files, for the platform of this machine.
if ! run_mise . install --monorepo --locked --dry-run node go "${lint_tools[@]}" >"$scratch/install.out" 2>&1; then
  fail "mise install --monorepo --locked --dry-run failed: $(tr '\n' ' ' <"$scratch/install.out")"
fi

stop_if_failed
printf 'toolchain: every version has one source, and mise uses it\n'
