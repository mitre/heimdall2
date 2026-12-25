#!/usr/bin/env bash
# Tests for setup-dev-env.sh and setup-docker-env.sh.
#
# Each case makes a small project folder in a temporary directory, copies the
# script into it and runs it there, with the answers of the person on standard
# input. No case runs in this repository: the scripts write the settings file
# of the folder they run in. Needs openssl. Run from anywhere:
#   bash .github/scripts/test-setup-env-scripts.sh
# Exit status 0 means every case behaved as expected.
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../.." && pwd)
# shellcheck source-path=SCRIPTDIR
# shellcheck source=test-helpers.sh
source "$here/test-helpers.sh"

# The settings files that the two scripts write, from the project folder.
dev_file=apps/backend/.env
docker_file=.env

# Enter at each of the four questions of the dev script.
ALL_DEFAULTS=$'\n\n\n\n'

HEX_64_BYTES='^[0-9a-f]{128}$'
HEX_33_BYTES='^[0-9a-f]{66}$'

# new_project NAME: a project folder with both scripts and a certificate, so
# that a run makes no certificate. Prints its path.
new_project() {
  local name=$1
  local project=$work/$name
  mkdir -p "$project/apps/backend" "$project/nginx/certs" "$project/bin"
  cp "$root/setup-dev-env.sh" "$root/setup-docker-env.sh" "$project/"
  printf 'a certificate\n' >"$project/nginx/certs/ssl_certificate.crt"
  printf '%s\n' "$project"
}

# run_dev PROJECT ANSWERS [ARGUMENT...]: sources the dev script in a new shell
# in the project folder, as a person does. The output goes to output.txt of
# the project. The commands in bin of the project come first.
run_dev() {
  local project=$1
  local answers=$2
  shift 2
  (cd "$project" && printf '%s' "$answers" |
    PATH="$project/bin:$PATH" "$BASH" -c 'source ./setup-dev-env.sh "$@"' setup "$@") >"$project/output.txt" 2>&1
}

# run_docker PROJECT ANSWERS: runs the Docker script in the project folder.
run_docker() {
  local project=$1
  local answers=$2
  (cd "$project" && printf '%s' "$answers" |
    PATH="$project/bin:$PATH" "$BASH" ./setup-docker-env.sh) >"$project/output.txt" 2>&1
}

# value_of FILE KEY: the value of the last assignment line of KEY.
value_of() {
  local file=$1
  local key=$2
  local line
  line=$(grep -E "^[[:space:]]*(export[[:space:]]+)?$key=" "$file" | tail -n 1)
  printf '%s\n' "${line#*=}"
}

# lines_of FILE KEY: how many assignment lines FILE has for KEY.
lines_of() {
  local file=$1
  local key=$2
  grep -cE "^[[:space:]]*(export[[:space:]]+)?$key=" "$file" || true
}

# same WHAT EXPECTED ACTUAL: status 1, and a line that says so, when they differ.
same() {
  local what=$1
  local expected=$2
  local actual=$3
  if [[ $actual != "$expected" ]]; then
    printf '%s: expected "%s", got "%s"\n' "$what" "$expected" "$actual"
    return 1
  fi
}

# has_lines FILE NUMBER: same, for the number of lines of FILE.
has_lines() {
  local file=$1
  local number=$2
  same 'lines in the file' "$number" "$(grep -c '' "$file")"
}

# file_is FILE TEXT: same, for the whole text of FILE.
file_is() {
  local file=$1
  local text=$2
  same 'the file' "$text" "$(<"$file")"
}

# matches WHAT PATTERN ACTUAL: status 1 when ACTUAL does not match the pattern.
# The value is not printed: it can be a secret.
matches() {
  local what=$1
  local pattern=$2
  local actual=$3
  if [[ ! $actual =~ $pattern ]]; then
    printf '%s: a value of %d characters does not match %s\n' "$what" "${#actual}" "$pattern"
    return 1
  fi
}

# says PROJECT TEXT: status 1 when the output of the last run has no TEXT.
says() {
  local project=$1
  local text=$2
  if ! grep -qF -- "$text" "$project/output.txt"; then
    printf 'the output has no "%s":\n' "$text"
    cat "$project/output.txt"
    return 1
  fi
}

# mode_of FILE: the permissions as ls shows them, for example -rw-------.
mode_of() {
  local file=$1
  local listing
  listing=$(ls -l "$file")
  printf '%s\n' "${listing:0:10}"
}

# fake PROJECT COMMAND BODY: a command of that name, first in PATH of the runs.
fake() {
  local project=$1
  local command=$2
  local body=$3
  printf '#!/bin/sh\n%s\n' "$body" >"$project/bin/$command"
  chmod +x "$project/bin/$command"
}

# ---------------------------------------------------------------------------
# setup-dev-env.sh
# ---------------------------------------------------------------------------

dev_fresh_defaults() {
  local project file
  project=$(new_project dev-fresh)
  file=$project/$dev_file
  # Four empty answers: user name, password, expire time, host.
  run_dev "$project" "$ALL_DEFAULTS" || { echo "the script gave status $?"; cat "$project/output.txt"; return 1; }
  same 'permissions of the new file' '-rw-------' "$(mode_of "$file")" &&
    same NODE_ENV development "$(value_of "$file" NODE_ENV)" &&
    same DATABASE_USERNAME postgres "$(value_of "$file" DATABASE_USERNAME)" &&
    same DATABASE_PASSWORD '' "$(value_of "$file" DATABASE_PASSWORD)" &&
    same JWT_EXPIRE_TIME 1d "$(value_of "$file" JWT_EXPIRE_TIME)" &&
    same NGINX_HOST localhost "$(value_of "$file" NGINX_HOST)" &&
    matches JWT_SECRET "$HEX_64_BYTES" "$(value_of "$file" JWT_SECRET)" &&
    matches SESSION_SECRET "$HEX_64_BYTES" "$(value_of "$file" SESSION_SECRET)" &&
    matches API_KEY_SECRET "$HEX_33_BYTES" "$(value_of "$file" API_KEY_SECRET)" &&
    has_lines "$file" 8
}

dev_secrets_differ() {
  local project file
  project=$(new_project dev-differ)
  file=$project/$dev_file
  run_dev "$project" "$ALL_DEFAULTS" || return 1
  if [[ $(value_of "$file" JWT_SECRET) == "$(value_of "$file" SESSION_SECRET)" ]]; then
    echo 'JWT_SECRET and SESSION_SECRET have the same value'
    return 1
  fi
}

dev_answers() {
  local project file
  project=$(new_project dev-answers)
  file=$project/$dev_file
  run_dev "$project" $'heimdall\ns3cret word\n25m\nheimdall.example.org\n' || return 1
  same DATABASE_USERNAME heimdall "$(value_of "$file" DATABASE_USERNAME)" &&
    same DATABASE_PASSWORD 's3cret word' "$(value_of "$file" DATABASE_PASSWORD)" &&
    same JWT_EXPIRE_TIME 25m "$(value_of "$file" JWT_EXPIRE_TIME)" &&
    same NGINX_HOST heimdall.example.org "$(value_of "$file" NGINX_HOST)"
}

dev_complete_file_is_kept() {
  local project file before
  project=$(new_project dev-complete)
  file=$project/$dev_file
  printf 'NODE_ENV=production\nDATABASE_USERNAME=u\nDATABASE_PASSWORD=p\nJWT_EXPIRE_TIME=5m\nJWT_SECRET=j\nSESSION_SECRET=s\nAPI_KEY_SECRET=a\nNGINX_HOST=h\n' >"$file"
  before=$(<"$file")
  run_dev "$project" '' || return 1
  file_is "$file" "$before"
}

dev_empty_secrets_are_filled() {
  local project file
  project=$(new_project dev-empty)
  file=$project/$dev_file
  printf 'NODE_ENV=development\nDATABASE_USERNAME=u\nDATABASE_PASSWORD=\nJWT_EXPIRE_TIME=1d\nJWT_SECRET=\nSESSION_SECRET=""\nAPI_KEY_SECRET=\nNGINX_HOST=h\n' >"$file"
  run_dev "$project" '' || return 1
  matches 'JWT_SECRET, on its own line 5' "^JWT_SECRET=[0-9a-f]{128}\$" "$(sed -n 5p "$file")" &&
    matches 'SESSION_SECRET, on its own line 6' "^SESSION_SECRET=[0-9a-f]{128}\$" "$(sed -n 6p "$file")" &&
    same 'DATABASE_PASSWORD with no value (no password) is kept' 'DATABASE_PASSWORD=' "$(sed -n 3p "$file")" &&
    same 'API_KEY_SECRET with no value (API keys off) is kept' 'API_KEY_SECRET=' "$(sed -n 7p "$file")" &&
    has_lines "$file" 8
}

dev_regenerate() {
  local project file first
  project=$(new_project dev-regenerate)
  file=$project/$dev_file
  run_dev "$project" "$ALL_DEFAULTS" || return 1
  first=$(value_of "$file" JWT_SECRET)
  printf 'EXTRA=1\n' >>"$file"
  run_dev "$project" "$ALL_DEFAULTS" --regenerate || return 1
  same 'a line of the old file' 0 "$(lines_of "$file" EXTRA)" &&
    matches JWT_SECRET "$HEX_64_BYTES" "$(value_of "$file" JWT_SECRET)" || return 1
  if [[ $(value_of "$file" JWT_SECRET) == "$first" ]]; then
    echo 'JWT_SECRET is the one of the old file'
    return 1
  fi
}

dev_help_changes_nothing() {
  local project
  project=$(new_project dev-help)
  run_dev "$project" '' --help || { echo "the script gave status $?"; return 1; }
  says "$project" 'Usage: source ./setup-dev-env.sh' || return 1
  if [[ -e $project/$dev_file ]]; then
    echo '--help made the settings file'
    return 1
  fi
}

dev_help_when_executed() {
  local project
  project=$(new_project dev-help-executed)
  (cd "$project" && "$BASH" ./setup-dev-env.sh --help) >"$project/output.txt" 2>&1 || { echo "the script gave status $?"; return 1; }
  says "$project" 'Usage: source ./setup-dev-env.sh' || return 1
  if [[ -e $project/$dev_file ]]; then
    echo '--help made the settings file'
    return 1
  fi
}

dev_openssl_fails() {
  local project file
  project=$(new_project dev-openssl)
  file=$project/$dev_file
  fake "$project" openssl 'exit 1'
  if run_dev "$project" "$ALL_DEFAULTS"; then
    echo 'the script gave status 0'
    return 1
  fi
  says "$project" 'openssl gave no random value of 64 bytes, so no secret was written.' &&
    same 'JWT_SECRET lines' 0 "$(lines_of "$file" JWT_SECRET)" &&
    same 'SESSION_SECRET lines' 0 "$(lines_of "$file" SESSION_SECRET)"
}

dev_file_cannot_be_written() {
  local project file before
  project=$(new_project dev-unwritable)
  file=$project/$dev_file
  printf 'NODE_ENV=development\n' >"$file"
  before=$(<"$file")
  fake "$project" mktemp 'exit 1'
  if run_dev "$project" "$ALL_DEFAULTS"; then
    echo 'the script gave status 0'
    return 1
  fi
  says "$project" "The file $dev_file could not be written." &&
    says "$project" 'No secret was written for JWT_SECRET.' &&
    file_is "$file" "$before"
}

dev_certificate() {
  local project
  project=$(new_project dev-certificate)
  rm "$project/nginx/certs/ssl_certificate.crt"
  # Four empty answers, then 3 days for the certificate.
  run_dev "$project" $'\n\n\n\n3\n' || { cat "$project/output.txt"; return 1; }
  says "$project" 'Generating certificate (Expires in 3 days)...' || return 1
  if ! openssl x509 -in "$project/nginx/certs/ssl_certificate.crt" -noout -checkend 172800 >/dev/null; then
    echo 'the certificate is not valid for the next two days'
    return 1
  fi
  if openssl x509 -in "$project/nginx/certs/ssl_certificate.crt" -noout -checkend 345600 >/dev/null; then
    echo 'the certificate is still valid in four days: it was asked for three'
    return 1
  fi
  [[ -s $project/nginx/certs/ssl_certificate_key.key ]] || { echo 'no key file'; return 1; }
}

expect_true 'dev: a new file has mode 600, the defaults and three secrets of the right size' dev_fresh_defaults
expect_true 'dev: the two secrets of 64 bytes are not the same value' dev_secrets_differ
expect_true 'dev: the answers of the person are written' dev_answers
expect_true 'dev: a complete file is not changed' dev_complete_file_is_kept
expect_true 'dev: JWT_SECRET and SESSION_SECRET with no value are filled in place; other empty lines are kept' dev_empty_secrets_are_filled
expect_true 'dev: --regenerate makes a new file with new secrets' dev_regenerate
expect_true 'dev: --help shows the usage and changes nothing' dev_help_changes_nothing
expect_true 'dev: --help does the same when the script is executed, not sourced' dev_help_when_executed
expect_true 'dev: a failing openssl ends the setup with a message and writes no secret' dev_openssl_fails
expect_true 'dev: a file that cannot be written ends the setup and is left as it was' dev_file_cannot_be_written
expect_true 'dev: a missing certificate is made for the number of days that was asked' dev_certificate

# ---------------------------------------------------------------------------
# setup-docker-env.sh
# ---------------------------------------------------------------------------

docker_fresh() {
  local project file
  project=$(new_project docker-fresh)
  file=$project/$docker_file
  # Expire time, then "y" for API keys (one key, no Enter), then the host.
  run_docker "$project" $'30m\nyheimdall.example.org\n' || { echo "the script gave status $?"; cat "$project/output.txt"; return 1; }
  same 'permissions of the new file' '-rw-------' "$(mode_of "$file")" &&
    matches DATABASE_PASSWORD "$HEX_33_BYTES" "$(value_of "$file" DATABASE_PASSWORD)" &&
    same JWT_EXPIRE_TIME 30m "$(value_of "$file" JWT_EXPIRE_TIME)" &&
    matches JWT_SECRET "$HEX_64_BYTES" "$(value_of "$file" JWT_SECRET)" &&
    matches SESSION_SECRET "$HEX_64_BYTES" "$(value_of "$file" SESSION_SECRET)" &&
    matches API_KEY_SECRET "$HEX_33_BYTES" "$(value_of "$file" API_KEY_SECRET)" &&
    same NGINX_HOST heimdall.example.org "$(value_of "$file" NGINX_HOST)" &&
    has_lines "$file" 6
}

docker_api_keys_default_yes() {
  local project
  project=$(new_project docker-api-default)
  # Enter alone at the question about API keys takes the default, yes.
  run_docker "$project" $'1d\n\nhost\n' || return 1
  matches API_KEY_SECRET "$HEX_33_BYTES" "$(value_of "$project/$docker_file" API_KEY_SECRET)" &&
    same NGINX_HOST host "$(value_of "$project/$docker_file" NGINX_HOST)"
}

docker_api_keys_no() {
  local project
  project=$(new_project docker-api-no)
  run_docker "$project" $'1d\nnhost\n' || return 1
  same 'API_KEY_SECRET lines' 0 "$(lines_of "$project/$docker_file" API_KEY_SECRET)" &&
    same NGINX_HOST host "$(value_of "$project/$docker_file" NGINX_HOST)"
}

docker_empty_choices_are_kept() {
  local project file
  project=$(new_project docker-choices)
  file=$project/$docker_file
  printf 'DATABASE_PASSWORD=\nJWT_EXPIRE_TIME=1d\nJWT_SECRET=j\nSESSION_SECRET=s\nAPI_KEY_SECRET=\nNGINX_HOST=h\n' >"$file"
  run_docker "$project" '' || return 1
  file_is "$file" $'DATABASE_PASSWORD=\nJWT_EXPIRE_TIME=1d\nJWT_SECRET=j\nSESSION_SECRET=s\nAPI_KEY_SECRET=\nNGINX_HOST=h'
}

# docker_key_form NAME LINE: LINE is a JWT_SECRET line with no value in one of
# the forms a person writes. The secret is written in its place.
docker_key_form() {
  local name=$1
  local line=$2
  local project file
  project=$(new_project "docker-form-$name")
  file=$project/$docker_file
  printf 'DATABASE_PASSWORD=p\nJWT_EXPIRE_TIME=1d\n%s\nSESSION_SECRET=s\nAPI_KEY_SECRET=a\nNGINX_HOST=h\n' "$line" >"$file"
  run_docker "$project" '' || return 1
  matches "line 3, which was: $line" "^JWT_SECRET=[0-9a-f]{128}\$" "$(sed -n 3p "$file")" &&
    has_lines "$file" 6
}

# docker_not_the_key NAME LINE: LINE names JWT_SECRET and is not its
# assignment. It is kept, and the secret gets a line of its own at the end.
docker_not_the_key() {
  local name=$1
  local line=$2
  local project file
  project=$(new_project "docker-other-$name")
  file=$project/$docker_file
  printf 'DATABASE_PASSWORD=p\nJWT_EXPIRE_TIME=1d\n%s\nSESSION_SECRET=s\nAPI_KEY_SECRET=a\nNGINX_HOST=h\n' "$line" >"$file"
  run_docker "$project" '' || return 1
  same 'line 3' "$line" "$(sed -n 3p "$file")" &&
    matches 'the new last line' "^JWT_SECRET=[0-9a-f]{128}\$" "$(sed -n 7p "$file")" &&
    has_lines "$file" 7
}

docker_last_line_counts_empty() {
  local project file
  project=$(new_project docker-last-empty)
  file=$project/$docker_file
  printf 'JWT_SECRET=first\nDATABASE_PASSWORD=p\nJWT_EXPIRE_TIME=1d\nSESSION_SECRET=s\nAPI_KEY_SECRET=a\nNGINX_HOST=h\nJWT_SECRET=\n' >"$file"
  run_docker "$project" '' || return 1
  same 'the first JWT_SECRET line' 'JWT_SECRET=first' "$(sed -n 1p "$file")" &&
    matches 'the last JWT_SECRET line' "^JWT_SECRET=[0-9a-f]{128}\$" "$(sed -n 7p "$file")" &&
    has_lines "$file" 7
}

docker_last_line_counts_set() {
  local project file before
  project=$(new_project docker-last-set)
  file=$project/$docker_file
  printf 'JWT_SECRET=\nDATABASE_PASSWORD=p\nJWT_EXPIRE_TIME=1d\nSESSION_SECRET=s\nAPI_KEY_SECRET=a\nNGINX_HOST=h\nJWT_SECRET=last\n' >"$file"
  before=$(<"$file")
  run_docker "$project" '' || return 1
  file_is "$file" "$before"
}

docker_no_final_line_break() {
  local project file
  project=$(new_project docker-no-break)
  file=$project/$docker_file
  printf 'DATABASE_PASSWORD=p\nJWT_EXPIRE_TIME=1d\nJWT_SECRET=j\nAPI_KEY_SECRET=a\nNGINX_HOST=h' >"$file"
  run_docker "$project" '' || return 1
  same 'the line that had no line break' 'NGINX_HOST=h' "$(sed -n 5p "$file")" &&
    matches 'the new line' "^SESSION_SECRET=[0-9a-f]{128}\$" "$(sed -n 6p "$file")" &&
    has_lines "$file" 6
}

docker_permissions_are_kept() {
  local project file
  project=$(new_project docker-permissions)
  file=$project/$docker_file
  printf 'DATABASE_PASSWORD=p\nJWT_EXPIRE_TIME=1d\nJWT_SECRET=\nSESSION_SECRET=s\nAPI_KEY_SECRET=a\nNGINX_HOST=h\n' >"$file"
  chmod 640 "$file"
  run_docker "$project" '' || return 1
  same 'permissions after the write' '-rw-r-----' "$(mode_of "$file")"
}

# docker_openssl NAME BODY: openssl is a command with that body. No secret is
# written and the file is as it was.
docker_openssl() {
  local name=$1
  local body=$2
  local project file before
  project=$(new_project "docker-openssl-$name")
  file=$project/$docker_file
  printf 'DATABASE_PASSWORD=p\nJWT_EXPIRE_TIME=1d\nJWT_SECRET=\nSESSION_SECRET=s\nAPI_KEY_SECRET=a\nNGINX_HOST=h\n' >"$file"
  before=$(<"$file")
  fake "$project" openssl "$body"
  if run_docker "$project" ''; then
    echo 'the script gave status 0'
    return 1
  fi
  says "$project" 'openssl gave no random value of 64 bytes, so no secret was written.' &&
    file_is "$file" "$before"
}

docker_file_cannot_be_written() {
  local project file before
  project=$(new_project docker-unwritable)
  file=$project/$docker_file
  printf 'DATABASE_PASSWORD=p\nJWT_EXPIRE_TIME=1d\nJWT_SECRET=\nSESSION_SECRET=s\nAPI_KEY_SECRET=a\nNGINX_HOST=h\n' >"$file"
  before=$(<"$file")
  fake "$project" mktemp 'exit 1'
  if run_docker "$project" ''; then
    echo 'the script gave status 0'
    return 1
  fi
  says "$project" "The file $docker_file could not be written." &&
    says "$project" 'No secret was written for JWT_SECRET.' &&
    file_is "$file" "$before"
}

expect_true 'docker: a new file has mode 600 and the secrets of the right size' docker_fresh
expect_true 'docker: Enter at the question about API keys means yes' docker_api_keys_default_yes
expect_true 'docker: "n" at the question about API keys writes no API_KEY_SECRET' docker_api_keys_no
expect_true 'docker: DATABASE_PASSWORD and API_KEY_SECRET with no value are kept' docker_empty_choices_are_kept
expect_true 'docker: fills "JWT_SECRET=" in place' docker_key_form plain 'JWT_SECRET='
expect_true 'docker: fills a line that starts with export' docker_key_form export 'export JWT_SECRET='
expect_true 'docker: fills a line that starts with spaces' docker_key_form spaces '   JWT_SECRET='
expect_true 'docker: fills empty double quotes' docker_key_form double 'JWT_SECRET=""'
expect_true 'docker: fills single quotes with spaces in them' docker_key_form single "JWT_SECRET='  '"
expect_true 'docker: fills a line with only a comment after the equals sign' docker_key_form comment 'JWT_SECRET=   # put the secret here'
expect_true 'docker: a comment that names the key is not the key' docker_not_the_key comment '# JWT_SECRET=example'
expect_true 'docker: a longer key name is not the key' docker_not_the_key longer 'OLD_JWT_SECRET='
expect_true 'docker: the name in small letters is not the key' docker_not_the_key small 'jwt_secret='
expect_true 'docker: the last line of a key counts: empty after a value is filled' docker_last_line_counts_empty
expect_true 'docker: the last line of a key counts: a value after an empty line is kept' docker_last_line_counts_set
expect_true 'docker: a file with no final line break gets the new line on its own line' docker_no_final_line_break
expect_true 'docker: the permissions of the file are kept' docker_permissions_are_kept
expect_true 'docker: an openssl that fails writes nothing' docker_openssl fails 'exit 1'
expect_true 'docker: an openssl that gives too few characters writes nothing' docker_openssl short 'echo abc'
expect_true 'docker: an openssl that gives other characters writes nothing' docker_openssl other "printf '%0128d' 0 | tr 0 z"
expect_true 'docker: a file that cannot be written ends the setup and is left as it was' docker_file_cannot_be_written

# ---------------------------------------------------------------------------
# Both scripts
# ---------------------------------------------------------------------------

# The functions that read and write the file are the same text in both
# scripts: each script must work alone, so the text is in both.
same_functions() {
  local start='--- The keys of the env file: start ---'
  local end='--- The keys of the env file: end ---'
  local dev docker
  dev=$(awk -v s="$start" -v e="$end" 'index($0, s) {p = 1} p {print} index($0, e) {p = 0}' "$root/setup-dev-env.sh")
  docker=$(awk -v s="$start" -v e="$end" 'index($0, s) {p = 1} p {print} index($0, e) {p = 0}' "$root/setup-docker-env.sh")
  [[ -n $dev ]] || { echo 'setup-dev-env.sh has no marked block'; return 1; }
  if [[ $dev != "$docker" ]]; then
    echo 'the block between the two marks differs:'
    diff <(printf '%s\n' "$dev") <(printf '%s\n' "$docker") || true
    return 1
  fi
}

expect_true 'both: the functions for the file are the same text in the two scripts' same_functions

finish
