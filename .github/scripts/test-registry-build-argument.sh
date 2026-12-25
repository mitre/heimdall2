#!/usr/bin/env bash
# Tests for the build argument that sets the registry npm installs from.
#
# NPM_REGISTRY is the argument. YARNREPO_MIRROR is its old name: it still
# works when NPM_REGISTRY is not given. Both Dockerfiles take both, and
# docker-bake.hcl passes both.
#
# Each case takes the lines of the argument from the real Dockerfile, puts
# them in an image that has nothing else, builds it and reads the registry
# from the image. The cases of the bake file read what it would pass; they
# build nothing. Needs docker with buildx and jq. Run from anywhere:
#   bash .github/scripts/test-registry-build-argument.sh
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../.." && pwd)
# shellcheck source-path=SCRIPTDIR
# shellcheck source=test-helpers.sh
source "$here/test-helpers.sh"

public=https://registry.npmjs.org
new=https://new.example/npm
old=https://old.example/npm

# expect_registry NAME DOCKERFILE EXPECTED [docker build option...]
expect_registry() {
  local name=$1
  local dockerfile=$2
  local expected=$3
  shift 3
  local context=$work/context
  local image
  local actual
  mkdir -p "$context"
  {
    printf 'FROM scratch\n'
    grep -E '^(ARG (NPM_REGISTRY|YARNREPO_MIRROR)|ENV npm_config_registry=)' "$root/$dockerfile"
  } >"$context/Dockerfile"
  if ! image=$(docker build --quiet "$@" "$context" 2>"$work/out.txt"); then
    report bad "$name (the build failed)"
    return
  fi
  actual=$(docker image inspect "$image" --format '{{range .Config.Env}}{{println .}}{{end}}' | grep '^npm_config_registry=' || true)
  docker image rm "$image" >/dev/null
  printf 'the image has "%s", expected "npm_config_registry=%s"\n' "$actual" "$expected" >"$work/out.txt"
  if [[ $actual == "npm_config_registry=$expected" ]]; then report ok "$name"; else report bad "$name"; fi
}

for dockerfile in Dockerfile Dockerfile.lite; do
  expect_registry "$dockerfile: no argument gives the public registry" "$dockerfile" "$public"
  expect_registry "$dockerfile: NPM_REGISTRY sets the registry" "$dockerfile" "$new" --build-arg "NPM_REGISTRY=$new"
  expect_registry "$dockerfile: the old name YARNREPO_MIRROR still sets the registry" "$dockerfile" "$old" --build-arg "YARNREPO_MIRROR=$old"
  expect_registry "$dockerfile: NPM_REGISTRY wins over the old name" "$dockerfile" "$new" --build-arg "NPM_REGISTRY=$new" --build-arg "YARNREPO_MIRROR=$old"
  expect_registry "$dockerfile: two empty arguments give the public registry" "$dockerfile" "$public" --build-arg NPM_REGISTRY= --build-arg YARNREPO_MIRROR=
  expect_registry "$dockerfile: an empty NPM_REGISTRY leaves the old name in force" "$dockerfile" "$old" --build-arg NPM_REGISTRY= --build-arg "YARNREPO_MIRROR=$old"
done

# expect_bake NAME TARGET EXPECTED_NEW EXPECTED_OLD [option of env...]: the
# arguments that docker-bake.hcl passes to TARGET. The options take a variable
# out of the environment (-u VARIABLE) or set it (VARIABLE=value), in that
# order, so that the variables of the person who runs the tests do not count.
expect_bake() {
  local name=$1
  local target=$2
  local expected_new=$3
  local expected_old=$4
  shift 4
  local actual
  if ! actual=$(cd "$root" && env "$@" docker buildx bake --file docker-bake.hcl --print "$target" 2>"$work/out.txt" |
    TARGET=$target jq -r '.target[env.TARGET].args | "\(.NPM_REGISTRY)|\(.YARNREPO_MIRROR)"'); then
    report bad "$name (docker buildx bake --print failed)"
    return
  fi
  printf 'the bake file passes "%s", expected "%s|%s" (NPM_REGISTRY|YARNREPO_MIRROR)\n' "$actual" "$expected_new" "$expected_old" >"$work/out.txt"
  if [[ $actual == "$expected_new|$expected_old" ]]; then report ok "$name"; else report bad "$name"; fi
}

for target in server-amd64 lite-amd64; do
  expect_bake "bake $target: passes two empty arguments by default" "$target" '' '' -u NPM_REGISTRY -u YARNREPO_MIRROR
  expect_bake "bake $target: passes NPM_REGISTRY" "$target" "$new" '' -u YARNREPO_MIRROR "NPM_REGISTRY=$new"
  expect_bake "bake $target: passes the old name YARNREPO_MIRROR, and no NPM_REGISTRY over it" "$target" '' "$old" -u NPM_REGISTRY "YARNREPO_MIRROR=$old"
done

finish
