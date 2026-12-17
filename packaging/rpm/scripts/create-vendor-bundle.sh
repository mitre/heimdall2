#!/bin/bash
# Creates heimdall2-<version>-vendor.tar.xz: every dependency the RPM build
# needs, so that rpmbuild runs with no network (ADR-011 Decision 3).
#
#   create-vendor-bundle.sh [--source DIR] [--output FILE]
#
# --source  the source tree (default: this repository's working tree)
# --output  the bundle (default: ./heimdall2-<version>-vendor.tar.xz)
#
# The bundle unpacks into the source tree (the spec's %autosetup -a 22) and
# holds two folders:
#
#   vendor/npm-cache/  npm's content store, holding the package file of every
#                      lock-file entry that a Linux glibc x86_64 or aarch64
#                      build installs, development dependencies included
#                      (the build tools are development dependencies). The
#                      build installs from it with
#                      npm ci --offline --cache vendor/npm-cache
#   apps/heimdall-ctl/vendor/
#                      the Go modules of heimdall-ctl (go mod vendor); the
#                      build uses go build -mod=vendor
#
# npm's offline install reads a package from the content store by its
# integrity hash, so the store's index, which records times, is left out and
# the bundle is the same byte for byte for the same lock file and go.sum. The
# tar options follow Fedora's grafana package (create_bundles.sh).
#
# Needs network access, npm, go, GNU tar and xz.
set -euo pipefail

fail() { echo "create-vendor-bundle: $*" >&2; exit 1; }

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
source_dir=$repo
output=
while [[ $# -gt 0 ]]; do
  case $1 in
    --source) source_dir=${2:?--source needs a directory}; shift 2 ;;
    --output) output=${2:?--output needs a file}; shift 2 ;;
    *) fail "unknown argument: $1" ;;
  esac
done
source_dir=$(cd "$source_dir" && pwd)
[[ -f $source_dir/package-lock.json ]] || fail "no package-lock.json in $source_dir"
[[ -f $source_dir/VERSION ]] || fail "no VERSION file in $source_dir"
version=$(sed -e 's/[[:space:]]//g' -e 's/^v//' "$source_dir/VERSION")
output=${output:-$PWD/heimdall2-$version-vendor.tar.xz}

tar_cmd=
for candidate in tar gtar; do
  if command -v "$candidate" > /dev/null && "$candidate" --version 2>/dev/null | grep -q 'GNU tar'; then
    tar_cmd=$candidate
    break
  fi
done
[[ -n $tar_cmd ]] || fail "GNU tar is required (tar or gtar)"
for tool in npm go xz node; do
  command -v "$tool" > /dev/null || fail "$tool is required"
done

# The time stamp of every file in the bundle: the commit's time, or the
# caller's SOURCE_DATE_EPOCH for a tree outside git.
if [[ -z ${SOURCE_DATE_EPOCH:-} ]]; then
  SOURCE_DATE_EPOCH=$(git -C "$source_dir" log -1 --format=%ct 2>/dev/null) \
    || fail "set SOURCE_DATE_EPOCH: $source_dir is not a git checkout"
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
stage="$work/stage"
mkdir -p "$stage"

# npm: install the lock file's tree once for each target architecture into a
# throwaway copy holding only the manifests, so that npm verifies every
# package against the lock file's integrity hash and stores it in the cache.
manifests="$work/manifests"
mkdir -p "$manifests"
cp "$source_dir/package.json" "$source_dir/package-lock.json" "$manifests/"
while IFS= read -r workspace; do
  mkdir -p "$manifests/$workspace"
  cp "$source_dir/$workspace/package.json" "$manifests/$workspace/"
done < <(node -e '
  const lock = require(process.argv[1]);
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (path && !path.includes("node_modules/") && !entry.link) console.log(path);
  }
' "$source_dir/package-lock.json")

# npm and go run with their working directory in the source tree, so that a
# version manager that selects tools by directory (mise) finds them; --prefix
# and -C point them at the copies.
cache="$stage/vendor/npm-cache"
for cpu in x64 arm64; do
  if ! (cd "$source_dir" && npm ci --prefix "$manifests" --cache "$cache" \
      --os=linux --cpu="$cpu" --libc=glibc \
      --ignore-scripts --include=dev --no-audit --no-fund) > "$work/npm-$cpu.log" 2>&1; then
    cat "$work/npm-$cpu.log" >&2
    if grep -qiE 'in sync|Missing: .* from lock file|Invalid: lock file' "$work/npm-$cpu.log"; then
      fail "package.json and package-lock.json disagree; run npm install and commit the lock file"
    fi
    if grep -q 'EINTEGRITY' "$work/npm-$cpu.log"; then
      fail "a downloaded package does not match its integrity hash in package-lock.json"
    fi
    fail "npm ci for linux $cpu failed (output above)"
  fi
  rm -rf "${manifests:?}/node_modules"
done
rm -rf "${cache:?}/_cacache/index-v5" "${cache:?}/_cacache/tmp" "${cache:?}/_logs" "${cache:?}/_update-notifier-last-checked"

# Every lock-file entry a Linux glibc x86_64 or aarch64 build can install must
# be in the store, found by its integrity hash.
node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const [lockFile, store] = process.argv.slice(1);
  const lock = JSON.parse(fs.readFileSync(lockFile, "utf8"));
  const fits = (list, wanted) => !list || list.some((item) => wanted.includes(item));
  const forTarget = (entry) =>
    fits(entry.os, ["linux"]) && fits(entry.cpu, ["x64", "arm64"]) && fits(entry.libc, ["glibc"]);
  // A package nested under another installs only when every package above it
  // does: node_modules/a/node_modules/b depends on node_modules/a.
  const installs = (entryPath) => {
    const parts = entryPath.split("/node_modules/");
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const ancestor = lock.packages[parts.slice(0, depth).join("/node_modules/")];
      if (ancestor && !forTarget(ancestor)) return false;
    }
    return true;
  };
  const missing = [];
  for (const [entryPath, entry] of Object.entries(lock.packages)) {
    if (!entry.integrity || entry.inBundle) continue;
    if (!installs(entryPath)) continue;
    const [algorithm, digest] = entry.integrity.split(" ")[0].split("-");
    const hex = Buffer.from(digest, "base64").toString("hex");
    const file = path.join(store, "_cacache", "content-v2", algorithm, hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
    if (!fs.existsSync(file)) missing.push(entryPath);
  }
  if (missing.length > 0) {
    console.error("not in the npm store: " + missing.join(", "));
    process.exit(1);
  }
' "$source_dir/package-lock.json" "$cache" \
  || fail "the npm store is missing lock-file entries (listed above)"

# Go: vendor the modules of heimdall-ctl in a copy of its source.
cli="$work/heimdall-ctl"
mkdir -p "$cli"
(cd "$source_dir/apps/heimdall-ctl" && "$tar_cmd" -c --exclude=./vendor .) | "$tar_cmd" -x -C "$cli"
(cd "$source_dir/apps/heimdall-ctl" && GOFLAGS=-mod=mod GOTOOLCHAIN=local go -C "$cli" mod vendor) \
  || fail "go mod vendor failed for apps/heimdall-ctl"
mkdir -p "$stage/apps/heimdall-ctl"
mv "$cli/vendor" "$stage/apps/heimdall-ctl/vendor"

# A tar that is the same byte for byte for the same input.
mkdir -p "$(dirname "$output")"
(cd "$stage" && "$tar_cmd" --create --format=gnu --sort=name \
    --mtime="@$SOURCE_DATE_EPOCH" --owner=0 --group=0 --numeric-owner \
    --mode='u+rwX,go+rX,go-w' vendor apps) \
  | xz -9 -T1 > "$output.partial"
mv "$output.partial" "$output"
echo "created $output"
