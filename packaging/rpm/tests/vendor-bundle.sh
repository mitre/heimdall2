#!/bin/bash
# Test of packaging/rpm/scripts/create-vendor-bundle.sh (ADR-011 Decision 3:
# rpmbuild runs with no network). Run from the repository root on a Linux host
# with network access, GNU tar, xz, npm, go, git and podman or docker.
#
#  1. The bundle is reproducible: two runs on the same commit give the same
#     sha256.
#  2. The script fails, naming the cause, when package.json and the lock file
#     disagree.
#  3. From the bundle alone, in an EL9 container started with --network=none,
#     npm installs every dependency of the lock file, the development ones are
#     pruned, and go build -mod=vendor builds heimdall-ctl.
set -euo pipefail

repo=$(git rev-parse --show-toplevel)
script="$repo/packaging/rpm/scripts/create-vendor-bundle.sh"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
engine=${CONTAINER_ENGINE:-$(command -v podman || command -v docker || true)}
[[ -n $engine ]] || { echo "FAIL: podman or docker is required" >&2; exit 1; }
version=$(sed -e 's/[[:space:]]//g' -e 's/^v//' "$repo/VERSION")

echo "== 1. reproducible"
bash "$script" --output "$scratch/first.tar.xz"
bash "$script" --output "$scratch/second.tar.xz"
first=$(sha256sum "$scratch/first.tar.xz" | cut -d' ' -f1)
second=$(sha256sum "$scratch/second.tar.xz" | cut -d' ' -f1)
echo "first:  $first"
echo "second: $second"
[[ $first == "$second" ]] || { echo "FAIL: the two bundles differ" >&2; exit 1; }

echo "== 2. package.json and the lock file disagree"
mismatch="$scratch/mismatch"
mkdir -p "$mismatch"
git -C "$repo" archive HEAD | tar -x -C "$mismatch"
# mise selects tools only in directories whose settings it trusts.
if command -v mise > /dev/null; then mise trust --quiet "$mismatch"; fi
node -e '
  const fs = require("node:fs");
  const file = process.argv[1];
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  manifest.dependencies["left-pad"] = "1.3.0";
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");
' "$mismatch/apps/backend/package.json"
if SOURCE_DATE_EPOCH=0 bash "$script" --source "$mismatch" --output "$scratch/mismatch.tar.xz" 2> "$scratch/mismatch.err"; then
  echo "FAIL: the script accepted a lock file that disagrees with package.json" >&2
  exit 1
fi
cat "$scratch/mismatch.err"
grep -q 'package.json and package-lock.json disagree' "$scratch/mismatch.err" \
  || { echo "FAIL: the error does not name the cause" >&2; exit 1; }

echo "== 3. offline install and build in an EL9 container"
src="$scratch/src/heimdall2-$version"
mkdir -p "$src"
git -C "$repo" archive HEAD | tar -x -C "$src"
tar -xJf "$scratch/first.tar.xz" -C "$src"
cat > "$scratch/Containerfile" <<'EOF'
FROM quay.io/rockylinux/rockylinux:9
RUN dnf -y module enable nodejs:24 \
 && dnf -y install nodejs npm golang git make gcc-c++ python3 \
 && dnf clean all
EOF
"$engine" build -q -t heimdall-vendor-test -f "$scratch/Containerfile" "$scratch" > /dev/null
"$engine" run --rm --network=none -v "$src:/src:Z" -w /src \
  -e CYPRESS_INSTALL_BINARY=0 heimdall-vendor-test bash -euo pipefail -c '
    node --version; go version
    npm ci --offline --cache vendor/npm-cache --include=dev --no-audit --no-fund
    npm prune --offline --omit=dev --no-audit --no-fund
    node -e "require.resolve(\"@nestjs/core\", {paths: [\"apps/backend\"]}); console.log(\"backend dependency present: @nestjs/core\")"
    if [ -e node_modules/typescript ]; then echo "FAIL: typescript survived the prune" >&2; exit 1; fi
    echo "development dependency pruned: typescript"
    cd apps/heimdall-ctl
    GOFLAGS=-mod=vendor GOTOOLCHAIN=local GOPROXY=off CGO_ENABLED=0 \
      go build -trimpath -o /tmp/heimdall-ctl ./cmd/heimdall-ctl
    /tmp/heimdall-ctl --version
  '
echo "PASS: vendor bundle"
