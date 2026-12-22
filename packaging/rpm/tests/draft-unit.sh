#!/bin/bash
# Test of the draft unit, launcher and db-setup (ADR-011, card heimdall2-lmnv.63):
# the files for the distribution's Node.js and PostgreSQL that sit beside the
# draft spec. Run from the repository root. The last check needs podman or
# docker; without either it is reported as not run and the test fails.
set -euo pipefail

repo=$(git rev-parse --show-toplevel)
draft="$repo/packaging/rpm/draft"
spec="$draft/heimdall-server.spec"
unit="$draft/heimdall-server.service"
launcher="$draft/heimdall-server.sh"
db_setup="$draft/heimdall-db-setup.sh"
live_unit="$repo/packaging/rpm/heimdall-server.service"
failures=0
fail() { echo "FAIL: $*" >&2; failures=$((failures + 1)); }

for file in "$unit" "$launcher" "$db_setup"; do
  [[ -f $file ]] || { echo "FAIL: missing ${file#"$repo"/}" >&2; exit 1; }
done
drafts=("$unit" "$launcher" "$db_setup")

echo "== 1. nothing of the bundled design"
for pattern in '/usr/libexec/heimdall-server/runtime' 'heimdall-postgresql' 'heimdall-nginx' 'heimdall-caddy'; do
  if grep -n -F "$pattern" "${drafts[@]}"; then fail "a draft file names $pattern"; fi
done

echo "== 2. one definition of the Node.js path, set by the spec"
# The drafts carry the placeholder; no draft names a Node.js path itself.
if grep -n -E '/usr/bin/node|node-24|runtime/node|bin/node' "${drafts[@]}"; then
  fail "a draft file names a Node.js path instead of @HEIMDALL_NODE@"
fi
grep -q 'ExecStartPre=/usr/bin/test -x @HEIMDALL_NODE@$' "$unit" \
  || fail "the unit does not check @HEIMDALL_NODE@ before it starts"
for script in "$launcher" "$db_setup"; do
  grep -q '^NODE_BIN=@HEIMDALL_NODE@$' "$script" \
    || fail "${script#"$repo"/} does not take NODE_BIN from @HEIMDALL_NODE@"
done
[[ $(grep -c '^%global heimdall_node ' "$spec") -eq 2 ]] \
  || fail "the spec does not define heimdall_node once per branch of the EL10 conditional"
# The path belongs to its release: node-24 under the EL10 branch, node otherwise.
expected_block='%if 0%{?rhel} >= 10
%global heimdall_node /usr/bin/node-24
%else
%global heimdall_node /usr/bin/node
%endif'
[[ $(grep -x -F -A4 '%if 0%{?rhel} >= 10' "$spec") == "$expected_block" ]] \
  || fail "the spec does not set /usr/bin/node-24 for EL10 and /usr/bin/node for EL8/EL9"
for source in SOURCE1 SOURCE3 SOURCE4; do
  grep -q "s|@HEIMDALL_NODE@|%{heimdall_node}|g\" %{$source}" "$spec" \
    || fail "the spec does not fill in @HEIMDALL_NODE@ in %{$source}"
done

echo "== 3. the draft spec's Source lines point at the draft copies"
for number in 1 3 4; do
  name=$(sed -n "s/^Source$number:[[:space:]]*//p" "$spec")
  [[ -n $name && -f $draft/$name ]] || fail "Source$number ($name) is not a file in packaging/rpm/draft"
done

echo "== 4. ordered after the distribution's PostgreSQL"
grep -q '^After=network-online.target postgresql.service$' "$unit" \
  || fail "the unit is not ordered after postgresql.service"
# Ordering only (Aaron, 2026-12-17): an external database has no local unit to pull in.
for key in Wants Requires BindsTo Requisite PartOf; do
  if grep -n -E "^$key=.*postgresql\.service" "$unit"; then
    fail "the unit declares $key= on postgresql.service; it must be ordered after it only"
  fi
done

echo "== 5. the live unit's hardening is kept"
hardening='^(NoNewPrivileges|PrivateTmp|PrivateDevices|ProtectSystem|ProtectHome|ProtectKernelTunables|ProtectKernelModules|ProtectControlGroups|RestrictSUIDSGID|LockPersonality|RestrictAddressFamilies|RestrictNamespaces|ProtectClock|ProtectHostname|ProtectKernelLogs|ProtectProc|RemoveIPC|RestrictRealtime|SystemCallArchitectures|CapabilityBoundingSet|AmbientCapabilities|UMask|LimitNOFILE|ReadWritePaths)='
while IFS= read -r line; do
  grep -qxF "$line" "$unit" || fail "hardening line missing or changed: $line"
  # Exactly once: a later line with the same key would override it.
  [[ $(grep -c "^${line%%=*}=" "$unit") -eq 1 ]] || fail "hardening key set more than once: ${line%%=*}"
done < <(grep -E "$hardening" "$live_unit")

echo "== 6. systemd-analyze verify in Rocky Linux 9"
engine=${CONTAINER_ENGINE:-$(command -v podman || command -v docker || true)}
if [[ -z $engine ]]; then
  fail "podman or docker is required for systemd-analyze verify"
else
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  sed 's|@HEIMDALL_NODE@|/usr/bin/node|g' "$unit" > "$work/heimdall-server.service"
  cat > "$work/verify.sh" <<'EOF'
set -euo pipefail
dnf -y -q install systemd > /dev/null
useradd --system --no-create-home heimdall
# The programs the unit names, as stand-ins; verify checks that they exist.
for program in /usr/bin/node /usr/bin/heimdall-ctl /usr/bin/heimdall-server; do
  printf '#!/bin/sh\n' > "$program"
  chmod 0755 "$program"
done
mkdir -p /var/lib/heimdall-server /var/log/heimdall-server
cp /work/heimdall-server.service /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/heimdall-server.service
echo "systemd-analyze verify: no error"
EOF
  if ! "$engine" run --rm -v "$work:/work:Z" quay.io/rockylinux/rockylinux:9 bash /work/verify.sh; then
    fail "systemd-analyze verify reported an error"
  fi
fi

if [[ $failures -gt 0 ]]; then
  echo "draft-unit: $failures failure(s)" >&2
  exit 1
fi
echo "PASS: draft unit, launcher and db-setup"
