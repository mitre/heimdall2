Name:           heimdall-server
Version:        @HEIMDALL_VERSION@
%{!?heimdall_release:%global heimdall_release 0.1.integration}
Release:        %{heimdall_release}%{?dist}
Summary:        Heimdall server for security result persistence and review

# Node and ICU's complete third-party notices are shipped in their license dirs.
License:        Apache-2.0 AND MIT AND BSD-2-Clause AND BSD-3-Clause AND ISC AND Unicode-3.0 AND Unicode-DFS-2016 AND ICU AND Zlib AND LicenseRef-Public-Domain AND PostgreSQL
URL:            https://github.com/mitre/heimdall2
Source0:        https://github.com/mitre/heimdall2/archive/refs/tags/v%{version}.tar.gz#/heimdall2-%{version}.tar.gz
Source1:        heimdall-server.service
Source2:        heimdall-backend.env
Source3:        heimdall-server.sh
Source4:        heimdall-db-setup.sh
Source5:        heimdall-configure.sh
Source6:        heimdall-postgres-setup.sh
Source7:        heimdall-setup.sh
Source8:        heimdall-server-tmpfiles.conf
Source9:        heimdall_server.te
Source10:       heimdall_server.fc
Source11:       heimdall_server.if
Source13:       heimdall-server.xml
Source14:       heimdall-server.repo
Source15:       heimdall-ctl
Source16:       heimdall-Caddyfile
Source17:       heimdall-sysconfig
Source18:       heimdall-rsyslog.conf
Source19:       heimdall-logrotate.conf
Source20:       40-heimdall.rules
Source21:       SECURITY.md
Source22:       heimdall-ctl-man.tar.gz
Source23:       node-runtime.tar.xz
Source24:       postgresql-runtime.tar.bz2
Source25:       caddy-runtime.tar.gz
Source26:       runtime-manifest.json
Source27:       heimdall-postgresql.service
Source28:       heimdall-caddy.service
Source29:       nginx-runtime.tar.gz
Source30:       heimdall-nginx.service

# JS application with native addons: disable debug/debuginfo subpackages.
%global debug_package %{nil}
%global _debugsource_packages 0
# Private copies of OS libraries must not own the system libraries' build-ID links.
%global _build_id_links none

ExclusiveArch:  aarch64 x86_64

# Vendored node_modules are shipped with the application and must not drive
# automatic RPM dependency/provide generation.
%global __requires_exclude_from ^%{_datadir}/%{name}/(apps/backend/node_modules|libs)/.*$
%global __provides_exclude_from ^(%{_datadir}/%{name}/(apps/backend/node_modules|libs)|%{_libexecdir}/%{name}/runtime/postgresql/lib)/.*$
# Only these bundled SONAMEs resolve through PostgreSQL's private RPATH.
# Keep their base OS ELF requirements, including glibc, OpenSSL and zlib.
%global __requires_exclude ^lib(ecpg[.]so[.]6|ecpg_compat[.]so[.]3|pgtypes[.]so[.]3|pq[.]so[.]5|icu(data|i18n|uc)[.]so[.][0-9]+)[(][)][(]64bit[)]$

# Note: node_modules are vendored at build time via `yarn install --frozen-lockfile`.
# A full Provides: bundled(npm(...)) manifest is not generated; the lockfile in
# the source archive is the authoritative dependency record.

# EL8's stock GCC lacks Node 24's C++20 flag, and its Python 3.6 is too old for node-gyp.
%if 0%{?rhel} == 8
BuildRequires:  gcc-toolset-13-gcc-c++
%global heimdall_build_python /usr/bin/python3.9
%else
%global heimdall_build_python /usr/bin/python3
%endif

BuildRequires:  gcc-c++
BuildRequires:  gcc
BuildRequires:  libicu-devel
BuildRequires:  openssl-devel
BuildRequires:  zlib-devel
BuildRequires:  bison
BuildRequires:  flex
BuildRequires:  pkgconfig
BuildRequires:  tar
BuildRequires:  xz
BuildRequires:  bzip2
BuildRequires:  make
BuildRequires:  nodejs(engine) >= 24.22.1
BuildRequires:  python3
BuildRequires:  %{heimdall_build_python}
BuildRequires:  /usr/bin/perl
BuildRequires:  perl(FindBin)
BuildRequires:  perl(File::Compare)
BuildRequires:  perl(lib)
BuildRequires:  selinux-policy-devel
BuildRequires:  systemd-rpm-macros
BuildRequires:  /usr/bin/yarn

%{?systemd_requires}

Requires:       openssl
Requires:       policycoreutils-python-utils
Requires:       selinux-policy-targeted
Requires:       tar
Requires:       gzip
Requires:       util-linux
Requires:       iproute
Requires:       logrotate
Requires(pre):  shadow-utils
Requires(pre):  coreutils
Requires(pre):  findutils
Requires(pre):  gawk
Requires(preun): diffutils

Provides:       bundled(nodejs) = 24.22.1
Provides:       bundled(postgresql) = 18.6
Provides:       bundled(caddy) = 2.11.4
Provides:       bundled(nginx) = 1.30.6
Recommends:     firewalld-filesystem

%description
Heimdall Server provides data persistence, authentication, RBAC, and API
access for Heimdall evaluations.

After installation, run:
  sudo heimdall-ctl setup --interactive

Setup and first-login instructions:
  %{_docdir}/%{name}/INSTALL.md

%prep
%autosetup -n heimdall2-%{version}
cp packaging/rpm/README.md INSTALL.md
mkdir -p rpm-man
tar -xzf "%{SOURCE22}" -C rpm-man

# Keep archive members and link targets inside their private extraction roots.
python3 - <<'PY'
import os
import tarfile
for archive, directory, strip in [
    ("%{SOURCE23}", "runtime-node", True),
    ("%{SOURCE24}", "runtime-postgresql", True),
    ("%{SOURCE25}", "runtime-caddy", False),
    ("%{SOURCE29}", "runtime-nginx", True),
]:
    os.mkdir(directory)
    root = os.path.realpath(directory) + os.sep
    with tarfile.open(archive) as source:
        for member in source:
            if member.name.startswith("/") or ".." in member.name.split("/"):
                raise SystemExit("Unsafe archive path: " + member.name)
            if strip:
                member.name = member.name.partition("/")[2]
            if not member.name:
                continue
            target = os.path.realpath(os.path.join(directory, member.name))
            if not target.startswith(root):
                raise SystemExit("Archive path escapes destination: " + member.name)
            if member.islnk():
                if strip:
                    member.linkname = member.linkname.partition("/")[2]
                link = os.path.join(directory, member.linkname)
                if os.path.islink(link):
                    raise SystemExit("Archive hard link targets a symlink: " + member.name)
            elif member.issym():
                link = os.path.join(os.path.dirname(target), member.linkname)
            elif not (member.isfile() or member.isdir()):
                raise SystemExit("Unsupported archive member: " + member.name)
            else:
                link = target
            if not os.path.realpath(link).startswith(root):
                raise SystemExit("Archive link escapes destination: " + member.name)
            source.extract(member, directory)
PY

%build
export PATH="$PWD/runtime-node/bin:$PATH"
test "$(node --version)" = v24.22.1
export NODE_ENV=production
# Build native addons against the exact Node headers shipped in this archive.
export npm_config_nodedir="$PWD/runtime-node"
export npm_config_build_from_source=true
export npm_config_python=%{heimdall_build_python}
%if 0%{?rhel} == 8
export CXX=/opt/rh/gcc-toolset-13/root/usr/bin/g++
%endif

# YARN_CACHE_FOLDER: if caller exported one (e.g. `make rpm CACHE=1`
# for fast local rebuilds), honor it and leave it in place. Otherwise
# create a fresh mktemp and clean it up at the end — matches the
# stateless CI/mock/COPR build model.
if [ -n "${YARN_CACHE_FOLDER:-}" ]; then
  mkdir -p "${YARN_CACHE_FOLDER}"
  yarn_cache_owned=0
else
  export YARN_CACHE_FOLDER="$(mktemp -d)"
  yarn_cache_owned=1
fi

# Use system CA bundle so yarn/node trust corporate TLS inspection proxies.
if [ -f /etc/pki/tls/certs/ca-bundle.crt ]; then
  export NODE_EXTRA_CA_CERTS=/etc/pki/tls/certs/ca-bundle.crt
fi
yarn install --frozen-lockfile --production --network-timeout 600000
yarn frontend build
yarn backend build

test -s apps/backend/dist/src/main.js
test -s apps/backend/dist/db/database.js
test -s dist/frontend/index.html
test -x apps/backend/node_modules/.bin/sequelize

if [ "$yarn_cache_owned" = "1" ]; then
  rm -rf "${YARN_CACHE_FOLDER}"
fi

# Build SELinux policy module
mkdir -p selinux
cp %{SOURCE9} %{SOURCE10} %{SOURCE11} selinux/
make -f /usr/share/selinux/devel/Makefile -C selinux heimdall_server.pp

pushd runtime-postgresql
# ICU's indirect dependencies need the same private path as PostgreSQL itself.
sed -i 's/,--enable-new-dtags$/,--disable-new-dtags/' src/makefiles/Makefile.linux
./configure --prefix=%{_libexecdir}/%{name}/runtime/postgresql \
  --with-icu --with-ssl=openssl --with-zlib --without-readline
# PostgreSQL generates headers only at MAKELEVEL=0; Make also launches rpmbuild.
env -u MAKELEVEL -u MAKEFLAGS -u MFLAGS make %{?_smp_mflags}
popd

pushd runtime-nginx
./configure --prefix=%{_libexecdir}/%{name}/runtime/nginx \
  --conf-path=%{_sysconfdir}/%{name}/nginx/nginx.conf \
  --pid-path=/run/heimdall-nginx/nginx.pid --lock-path=/run/heimdall-nginx/nginx.lock \
  --error-log-path=stderr --http-log-path=/dev/null \
  --http-client-body-temp-path=/var/lib/heimdall-nginx/client_temp \
  --http-proxy-temp-path=/var/lib/heimdall-nginx/proxy_temp \
  --http-fastcgi-temp-path=/var/lib/heimdall-nginx/fastcgi_temp \
  --http-uwsgi-temp-path=/var/lib/heimdall-nginx/uwsgi_temp \
  --http-scgi-temp-path=/var/lib/heimdall-nginx/scgi_temp \
  --with-http_ssl_module --without-http_rewrite_module --without-pcre
env -u MAKELEVEL -u MAKEFLAGS -u MFLAGS make %{?_smp_mflags}
popd

%install
rm -rf %{buildroot}

install -d %{buildroot}%{_datadir}/%{name}
install -d %{buildroot}%{_datadir}/%{name}/apps/backend
install -d %{buildroot}%{_datadir}/%{name}/libs
install -d %{buildroot}%{_sysconfdir}/%{name}
install -d %{buildroot}%{_unitdir}
install -d %{buildroot}%{_tmpfilesdir}
install -d %{buildroot}%{_bindir}
install -d %{buildroot}%{_libexecdir}/%{name}

env -u MAKELEVEL -u MAKEFLAGS -u MFLAGS make -C runtime-postgresql install DESTDIR=%{buildroot}
# Headers, static archives and build integration files are not runtime inputs.
rm -rf %{buildroot}%{_libexecdir}/%{name}/runtime/postgresql/include \
       %{buildroot}%{_libexecdir}/%{name}/runtime/postgresql/lib/pgxs \
       %{buildroot}%{_libexecdir}/%{name}/runtime/postgresql/lib/pkgconfig
find %{buildroot}%{_libexecdir}/%{name}/runtime/postgresql -name '*.a' -delete
install -D -m 0755 runtime-node/bin/node \
  %{buildroot}%{_libexecdir}/%{name}/runtime/node/bin/node
install -D -m 0755 runtime-caddy/caddy \
  %{buildroot}%{_libexecdir}/%{name}/runtime/caddy/caddy
install -D -m 0755 runtime-nginx/objs/nginx \
  %{buildroot}%{_libexecdir}/%{name}/runtime/nginx/sbin/nginx
install -D -m 0644 runtime-nginx/LICENSE %{buildroot}%{_licensedir}/%{name}/nginx/LICENSE
install -m 0644 %{SOURCE26} %{buildroot}%{_datadir}/%{name}/runtime-manifest.json
install -D -m 0644 runtime-node/LICENSE %{buildroot}%{_licensedir}/%{name}/node/LICENSE
install -D -m 0644 runtime-postgresql/COPYRIGHT %{buildroot}%{_licensedir}/%{name}/postgresql/COPYRIGHT
install -D -m 0644 runtime-caddy/LICENSE %{buildroot}%{_licensedir}/%{name}/caddy/LICENSE

# Copy the builder's matching ICU runtime, retaining its distribution provenance.
python3 - <<'PY'
import glob
import hashlib
import json
import os
import shutil
import subprocess

library_dir = "%{buildroot}%{_libexecdir}/%{name}/runtime/postgresql/lib"
license_dir = "%{buildroot}%{_licensedir}/%{name}/icu"
os.makedirs(license_dir)
fields = ['name', 'epoch', 'version', 'release', 'arch', 'source_rpm', 'vendor', 'license', 'url']
tags = ['NAME', 'EPOCHNUM', 'VERSION', 'RELEASE', 'ARCH', 'SOURCERPM', 'VENDOR', 'LICENSE', 'URL']
query = '\\n'.join('%%{' + tag + '}' for tag in tags)
package = dict(zip(fields, subprocess.check_output(['rpm', '-q', '--qf', query, 'libicu'], universal_newlines=True).splitlines()))
manifest = {'package': package, 'libraries': [], 'license_files': []}
for name in ['libicudata', 'libicui18n', 'libicuuc']:
    sources = sorted(glob.glob('%{_libdir}/' + name + '.so.*'))
    if not sources:
        raise SystemExit('Missing ICU runtime library: ' + name)
    binaries = {os.path.realpath(source) for source in sources}
    if len(binaries) != 1:
        raise SystemExit('Ambiguous ICU runtime library: ' + name)
    binary = binaries.pop()
    target = os.path.join(library_dir, os.path.basename(binary))
    shutil.copy2(binary, target)
    for source in sources:
        if os.path.basename(source) != os.path.basename(binary):
            os.symlink(os.path.basename(binary), os.path.join(library_dir, os.path.basename(source)))
    with open(target, 'rb') as stream:
        digest = hashlib.sha256(stream.read()).hexdigest()
    manifest['libraries'].append({'path': 'postgresql/lib/' + os.path.basename(binary), 'source_sha256': digest})
for source in subprocess.check_output(['rpm', '-qL', 'libicu'], universal_newlines=True).splitlines():
    if os.path.isfile(source):
        shutil.copy2(source, license_dir)
        manifest['license_files'].append('icu/' + os.path.basename(source))
if not manifest['license_files']:
    raise SystemExit('Missing ICU license notices')
with open('%{buildroot}%{_datadir}/%{name}/icu-manifest.json', 'w') as stream:
    json.dump(manifest, stream, indent=2, sort_keys=True)
    stream.write('\n')
PY

cp -a apps/backend/package.json %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/node_modules %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/.sequelizerc %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/db %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/config %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/migrations %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/seeders %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/dist %{buildroot}%{_datadir}/%{name}/apps/backend/

# Strip upstream executable bits from application code and data without shebangs.
find %{buildroot}%{_datadir}/%{name}/apps/backend/node_modules \
  -type f \( -name '*.js' -o -name '*.cjs' -o -name '*.mjs' -o -name '*.json' -o -name '*.map' \) -perm /111 | \
while IFS= read -r file; do
  case "$(LC_ALL=C sed -n '1p' "${file}" 2>/dev/null || true)" in
    '#!'*) ;;
    *) chmod a-x "${file}" ;;
  esac
done

# This upstream CLI has CRLF line endings and lacks its executable bit.
bcrypt_cli=%{buildroot}%{_datadir}/%{name}/apps/backend/node_modules/ldapauth-fork/node_modules/bcryptjs/bin/bcrypt
sed -i 's/\r$//' "$bcrypt_cli"
chmod 0755 "$bcrypt_cli"

cp -a libs/common %{buildroot}%{_datadir}/%{name}/libs/
cp -a libs/password-complexity %{buildroot}%{_datadir}/%{name}/libs/
cp -a dist %{buildroot}%{_datadir}/%{name}/

install -m 0644 %{SOURCE1} %{buildroot}%{_unitdir}/%{name}.service
install -m 0644 %{SOURCE27} %{buildroot}%{_unitdir}/heimdall-postgresql.service
install -m 0644 %{SOURCE28} %{buildroot}%{_unitdir}/heimdall-caddy.service
install -m 0644 %{SOURCE30} %{buildroot}%{_unitdir}/heimdall-nginx.service
install -d -m 0750 %{buildroot}%{_sysconfdir}/%{name}/nginx/certs
install -d -m 0750 %{buildroot}%{_sysconfdir}/%{name}/caddy
install -m 0640 %{SOURCE2} %{buildroot}%{_sysconfdir}/%{name}/backend.env
install -m 0644 %{SOURCE8} %{buildroot}%{_tmpfilesdir}/%{name}.conf
install -m 0755 %{SOURCE3} %{buildroot}%{_bindir}/%{name}
install -m 0755 %{SOURCE4} %{buildroot}%{_bindir}/%{name}-db-setup
install -m 0755 %{SOURCE7} %{buildroot}%{_bindir}/%{name}-setup
install -m 0755 %{SOURCE5} %{buildroot}%{_libexecdir}/%{name}/configure.sh
install -m 0755 %{SOURCE6} %{buildroot}%{_libexecdir}/%{name}/postgres-setup.sh

# SELinux policy module
install -d %{buildroot}%{_datadir}/selinux/packages
install -m 0644 selinux/heimdall_server.pp %{buildroot}%{_datadir}/selinux/packages/%{name}.pp

# fapolicyd trust entries are managed by `heimdall-ctl fapolicyd add|remove`,
# invoked from the post and preun scriptlets (no shell helper to install).

# firewalld service definition
install -d %{buildroot}%{_prefix}/lib/firewalld/services
install -m 0644 %{SOURCE13} %{buildroot}%{_prefix}/lib/firewalld/services/%{name}.xml

# Yum/DNF repo file
install -d %{buildroot}%{_sysconfdir}/yum.repos.d
install -m 0644 %{SOURCE14} %{buildroot}%{_sysconfdir}/yum.repos.d/%{name}.repo

# Caddy reverse proxy template
install -m 0644 %{SOURCE16} %{buildroot}%{_libexecdir}/%{name}/heimdall-Caddyfile

# heimdall-ctl admin tool (pre-built Go static binary)
install -m 0755 %{SOURCE15} %{buildroot}%{_bindir}/heimdall-ctl

# Sysconfig file for service-level path overrides
install -d %{buildroot}%{_sysconfdir}/sysconfig
install -m 0640 %{SOURCE17} %{buildroot}%{_sysconfdir}/sysconfig/%{name}

# rsyslog config (routes journald messages to log files)
install -D -m 0644 %{SOURCE18} %{buildroot}%{_sysconfdir}/rsyslog.d/30-%{name}.conf

# logrotate config (90-day retention for FedRAMP compliance)
install -D -m 0644 %{SOURCE19} %{buildroot}%{_sysconfdir}/logrotate.d/%{name}

# Security samples (auditd rules, documentation — NOT activated by default)
install -d %{buildroot}%{_datadir}/%{name}/security
install -m 0644 %{SOURCE20} %{buildroot}%{_datadir}/%{name}/security/40-heimdall.rules
install -m 0644 %{SOURCE21} %{buildroot}%{_datadir}/%{name}/security/SECURITY.md

# Man pages generated from the in-tree CLI and carried in the source package.
install -d %{buildroot}%{_mandir}/man1
install -p -m 0644 rpm-man/man1/*.1 %{buildroot}%{_mandir}/man1/

# Service state and root-protected backup/journal directories
install -d -m 0750 %{buildroot}/var/lib/%{name}
install -d -m 0700 %{buildroot}/var/backups/%{name}
install -d -m 0750 %{buildroot}/var/log/%{name}
install -d -m 0750 %{buildroot}/var/log/%{name}-journal
install -d -m 0700 %{buildroot}/var/lib/heimdall-postgresql/18
install -d -m 0700 %{buildroot}/var/lib/heimdall-caddy
install -d -m 0700 %{buildroot}/var/lib/heimdall-nginx

# Relative symlink: avoids rpmbuild's "absolute-symlink" warning AND
# lets rpmbuild's file-recognition step resolve the target inside
# BUILDROOT instead of looking on the real filesystem (which would
# fail at build time with "broken symbolic link"). Per Fedora
# packaging guidelines on symlinks.
ln -sr %{buildroot}%{_sysconfdir}/%{name}/backend.env \
       %{buildroot}%{_datadir}/%{name}/apps/backend/.env

%check
# RPM strips ELF metadata after install; record both original and packaged bytes.
# shortcut: --nocheck omits packaged hashes; move this if that build mode is supported.
python3 - <<'PY'
import hashlib
import json
manifest_path = '%{buildroot}%{_datadir}/%{name}/icu-manifest.json'
with open(manifest_path) as stream:
    manifest = json.load(stream)
for library in manifest['libraries']:
    with open('%{buildroot}%{_libexecdir}/%{name}/runtime/' + library['path'], 'rb') as stream:
        library['sha256'] = hashlib.sha256(stream.read()).hexdigest()
with open(manifest_path, 'w') as stream:
    json.dump(manifest, stream, indent=2, sort_keys=True)
    stream.write('\n')
PY

%pre
# New root-written paths must never inherit trust from service-owned directories.
for protected in /var/backups/%{name} /var/log/%{name}-journal; do
  current="$protected"
  while [ "$current" != / ]; do
    if [ -e "$current" ] || [ -L "$current" ]; then
      if [ -L "$current" ] || [ ! -d "$current" ] || \
         [ "$(stat -c '%%u' "$current")" != 0 ] || \
         [ $((0$(stat -c '%%a' "$current") & 022)) -ne 0 ]; then
        echo "Unsafe protected directory: $current; review and move it aside before installing." >&2
        exit 1
      fi
    fi
    current=${current%/*}
    [ -n "$current" ] || current=/
  done
done
for logfile in /var/log/%{name}-journal/heimdall-server.log /var/log/%{name}-journal/heimdall-ctl.log; do
  if [ -e "$logfile" ] || [ -L "$logfile" ]; then
    if [ -L "$logfile" ] || [ ! -f "$logfile" ] || \
       [ "$(stat -c '%%u:%%h' "$logfile")" != 0:1 ] || \
       [ $((0$(stat -c '%%a' "$logfile") & 022)) -ne 0 ]; then
      echo "Unsafe protected log file: $logfile; review and move it aside before installing." >&2
      exit 1
    fi
  fi
done
# Refuse unsafe/incompatible state before backup, service stops, or replacement.
if [ "$1" -gt 1 ]; then
  unit_running() {
    state=$(systemctl is-active "$1") && query_status=0 || query_status=$?
    case "$state:$query_status" in
      active:0|reloading:0|activating:3|deactivating:3) return 0 ;;
      inactive:3|failed:3) return 1 ;;
      unknown:4|inactive:4)
        # Older packages did not install these private units.
        case "$1" in heimdall-caddy.service|heimdall-postgresql.service|heimdall-nginx.service) return 1 ;; esac ;;
    esac
    echo "Cannot safely determine state of $1 (status $query_status, state '$state'); upgrade aborted." >&2
    exit 1
  }
  pg_root=/var/lib/heimdall-postgresql
  if [ -L "$pg_root" ] || { [ -e "$pg_root" ] && [ ! -d "$pg_root" ]; }; then
    echo "Unsafe private PostgreSQL state path: $pg_root" >&2
    exit 1
  fi
  for major_dir in "$pg_root"/* "$pg_root"/.[!.]* "$pg_root"/..?*; do
    [ -e "$major_dir" ] || [ -L "$major_dir" ] || continue
    if [ "$major_dir" != "$pg_root/18" ] || [ -L "$major_dir" ] || [ ! -d "$major_dir" ]; then
      echo "Unsupported or ambiguous PostgreSQL cluster: $major_dir; major migration is manual." >&2
      exit 1
    fi
    for entry in "$major_dir"/* "$major_dir"/.[!.]* "$major_dir"/..?*; do
      [ -e "$entry" ] || [ -L "$entry" ] || continue
      if [ "$entry" != "$major_dir/data" ] || [ -L "$entry" ] || [ ! -d "$entry" ]; then
        echo "Unexpected private PostgreSQL state path: $entry" >&2
        exit 1
      fi
      version_file="$entry/PG_VERSION"
      if [ -L "$version_file" ] || { [ -e "$version_file" ] && [ ! -f "$version_file" ]; }; then
        echo "Unsafe PostgreSQL version file: $version_file" >&2
        exit 1
      fi
      if [ -f "$version_file" ]; then
        if [ "$(cat "$version_file")" != 18 ]; then
          echo "Private PostgreSQL cluster must be major 18; major migration is manual." >&2
          exit 1
        fi
      else
        contents=$(find "$entry" -mindepth 1 -maxdepth 1 -print -quit) || exit 1
        if [ -n "$contents" ]; then
          echo "Nonempty private PostgreSQL data has no PG_VERSION: $entry" >&2
          exit 1
        fi
      fi
    done
  done

  skip_backup=false
  sysconfig=%{_sysconfdir}/sysconfig/%{name}
  if [ -e "$sysconfig" ] || [ -L "$sysconfig" ]; then
    if [ -L "$sysconfig" ] || [ ! -f "$sysconfig" ] || \
       [ "$(stat -c '%%u' "$sysconfig")" != 0 ] || \
       [ $((0$(stat -c '%%a' "$sysconfig") & 022)) -ne 0 ]; then
      echo "Unsafe sysconfig path: $sysconfig" >&2
      exit 1
    fi
    skip_backup=$(awk '
      BEGIN { value = "false" }
      /^[[:space:]]*SKIP_PREUPGRADE_BACKUP([[:space:]]|=|$)/ {
        if (seen++ || $0 !~ /^[[:space:]]*SKIP_PREUPGRADE_BACKUP[[:space:]]*=[[:space:]]*(true|false)[[:space:]]*$/) {
          invalid = 1; exit
        }
        sub(/^[^=]*=[[:space:]]*/, ""); sub(/[[:space:]]*$/, ""); value = $0
      }
      END { if (invalid) exit 1; print value }
    ' "$sysconfig") || {
      echo "SKIP_PREUPGRADE_BACKUP must occur once at most and be unquoted true or false." >&2
      exit 1
    }
  fi

  config_dir=%{_sysconfdir}/%{name}
  marker="$config_dir/upgrade-pending"
  if [ -L "$config_dir" ] || [ ! -d "$config_dir" ] || \
     [ "$(stat -c '%%u' "$config_dir")" != 0 ] || \
     [ $((0$(stat -c '%%a' "$config_dir") & 022)) -ne 0 ] || \
     [ -L "$marker" ] || { [ -e "$marker" ] && \
       { [ ! -f "$marker" ] || [ "$(stat -c '%%u:%%h' "$marker")" != 0:1 ]; }; }; then
    echo "Unsafe upgrade marker or configuration directory: $marker" >&2
    exit 1
  fi

  active=false
  for unit in heimdall-server.service heimdall-caddy.service heimdall-postgresql.service heimdall-nginx.service; do
    if unit_running "$unit"; then active=true; fi
  done
  if [ "$active" = true ] && [ -s "$config_dir/backend.env" ]; then
    echo "Creating pre-upgrade backup..."
    # The incoming binary is installed after this scriptlet runs.
    backup_command=%{_bindir}/heimdall-ctl
    if [ ! -e "$backup_command" ]; then backup_command=%{_bindir}/heimdall-cli; fi
    if ! "$backup_command" backup -o /var/backups/%{name}; then
      if [ "$skip_backup" != true ]; then
        echo "Backup failed; upgrade aborted. After verifying a separate backup, set SKIP_PREUPGRADE_BACKUP=true in $sysconfig to override." >&2
        exit 1
      fi
      echo "WARNING: backup failed; continuing with explicit SKIP_PREUPGRADE_BACKUP=true override." >&2
    fi
  fi
  (umask 077; touch "$marker") && chown root:root "$marker" && chmod 0600 "$marker" || exit 1
  for unit in heimdall-server.service heimdall-caddy.service heimdall-postgresql.service heimdall-nginx.service; do
    if unit_running "$unit"; then
      systemctl stop "$unit" || exit 1
    fi
  done
fi

getent group heimdall >/dev/null || groupadd -r heimdall
getent passwd heimdall >/dev/null || \
  useradd -r -g heimdall -d %{_datadir}/%{name} -s /sbin/nologin \
  -c "Heimdall service user" heimdall
getent group heimdall-postgres >/dev/null || groupadd -r heimdall-postgres
getent passwd heimdall-postgres >/dev/null || \
  useradd -r -g heimdall-postgres -d /var/lib/heimdall-postgresql -s /sbin/nologin \
  -c "Heimdall PostgreSQL" heimdall-postgres
getent group heimdall-caddy >/dev/null || groupadd -r heimdall-caddy
getent passwd heimdall-caddy >/dev/null || \
  useradd -r -g heimdall-caddy -d /var/lib/heimdall-caddy -s /sbin/nologin \
  -c "Heimdall HTTPS proxy" heimdall-caddy
getent group heimdall-nginx >/dev/null || groupadd -r heimdall-nginx
getent passwd heimdall-nginx >/dev/null || \
  useradd -r -g heimdall-nginx -d /var/lib/heimdall-nginx -s /sbin/nologin \
  -c "Heimdall Nginx HTTPS proxy" heimdall-nginx

%post
# Setup alone enables the selected private services; presets must not start them.
systemctl daemon-reload >/dev/null 2>&1 || :
systemd-tmpfiles --create %{_tmpfilesdir}/%{name}.conf >/dev/null 2>&1 || :

# Load SELinux policy module
semodule -n -i %{_datadir}/selinux/packages/%{name}.pp || \
  echo "WARNING: Heimdall SELinux policy registration failed; resolve before setup." >&2
if /usr/sbin/selinuxenabled 2>/dev/null; then
  /usr/sbin/load_policy || echo "WARNING: SELinux policy reload failed." >&2
  for path in %{_bindir}/%{name} %{_datadir}/%{name} %{_libexecdir}/%{name}/runtime \
              %{_sysconfdir}/%{name} /var/lib/%{name} /var/backups/%{name} /var/log/%{name}-journal \
              /var/lib/heimdall-postgresql /var/lib/heimdall-caddy /var/lib/heimdall-nginx \
              /run/%{name} /run/heimdall-postgresql /run/heimdall-caddy /run/heimdall-nginx \
              %{_unitdir}/%{name}.service %{_unitdir}/heimdall-postgresql.service \
              %{_unitdir}/heimdall-caddy.service %{_unitdir}/heimdall-nginx.service; do
    if [ -L "$path" ]; then
      echo "WARNING: refusing to relabel symbolic link $path." >&2
      continue
    fi
    [ -e "$path" ] || continue
    restorecon -R "$path" || echo "WARNING: could not relabel $path." >&2
  done

  # Preserve existing app-controlled log descendants; only their parent needs labeling.
  legacy_logs=/var/log/%{name}
  if [ -L "$legacy_logs" ]; then
    echo "WARNING: refusing to relabel symbolic link $legacy_logs." >&2
  elif [ -d "$legacy_logs" ]; then
    restorecon "$legacy_logs" || echo "WARNING: could not relabel $legacy_logs." >&2
  fi

  # Setup validates and registers only the selected ports after configuration.
fi

# Register bundled binaries with the fapolicyd trust database.
# heimdall-ctl is a no-op when fapolicyd-cli is not installed, so the
# command is safe to call unconditionally.
heimdall-ctl fapolicyd add || echo "WARNING: fapolicyd trust refresh failed; resolve before setup." >&2

if [ $1 -eq 1 ]; then
  echo ""
  echo "=========================================="
  echo " Heimdall Server installed successfully."
  echo ""
  echo " 1. Configure and start the app:"
  echo "   sudo heimdall-ctl setup --interactive"
  echo ""
  echo " 2. After setup succeeds, generate your web login password:"
  echo "   sudo heimdall-ctl reset-password admin@heimdall.local"
  echo "   Use your chosen email if different; save the displayed password."
  echo ""
  echo " 3. Verify the app:"
  echo "   sudo heimdall-ctl validate && sudo heimdall-ctl status"
  echo "   Sign in at the URL shown by setup."
  echo ""
  echo " View configured variables: %{_sysconfdir}/%{name}/backend.env"
  echo " Defaults, HTTPS trust and troubleshooting: %{_docdir}/%{name}/INSTALL.md"
  echo "=========================================="
  echo ""
elif [ $1 -eq 2 ]; then
  echo ""
  echo "=========================================="
  echo " Heimdall Server upgraded."
  echo ""
  echo " Backups: /var/backups/%{name}/"
  echo ""
  echo " Apply migrations and start the selected services:"
  echo "   sudo heimdall-ctl setup --non-interactive"
  echo ""
  echo " Services remain stopped until setup succeeds."
  echo "=========================================="
  echo ""
fi

%posttrans
# Rsyslog must reopen its configuration after the transaction, not just its logs.
if command -v rsyslogd >/dev/null 2>&1; then
  if rsyslogd -N1 >/dev/null 2>&1; then
    if systemctl is-active --quiet rsyslog.service; then
      systemctl restart rsyslog.service || echo "WARNING: rsyslog restart failed; file logging may be unavailable." >&2
    fi
  else
    echo "WARNING: rsyslog configuration validation failed; run rsyslogd -N1 before restarting for file logging." >&2
  fi
fi

%preun
if [ $1 -eq 0 ]; then
  for unit in heimdall-server.service heimdall-caddy.service heimdall-postgresql.service heimdall-nginx.service; do
    systemctl stop "$unit" || exit 1
    systemctl disable "$unit" || exit 1
  done
  # Remove only our generated dependency; retain operator replacements.
  dropin=%{_sysconfdir}/systemd/system/%{name}.service.d/database.conf
  if [ ! -L "%{_sysconfdir}/systemd/system/%{name}.service.d" ] && \
     [ ! -L "$dropin" ] && [ -f "$dropin" ] && \
     printf '[Unit]\nRequires=heimdall-postgresql.service\nAfter=heimdall-postgresql.service\n' | cmp -s - "$dropin"; then
    rm "$dropin" || exit 1
  fi
  # Remove trust while the CLI/payload exist; retain all data/config/accounts.
  heimdall-ctl fapolicyd remove || echo "WARNING: fapolicyd trust cleanup failed." >&2
fi

%postun
systemctl daemon-reload >/dev/null 2>&1 || :

# No application restart or migration here, including during an upgrade.
if [ $1 -eq 0 ]; then
  # Drop the removed route from an already-running daemon after final erase.
  if command -v rsyslogd >/dev/null 2>&1; then
    if rsyslogd -N1 >/dev/null 2>&1; then
      if systemctl is-active --quiet rsyslog.service; then
        systemctl restart rsyslog.service || echo "WARNING: rsyslog restart failed; removed Heimdall log routing may remain active." >&2
      fi
    else
      echo "WARNING: rsyslog configuration validation failed; run rsyslogd -N1 before restarting to remove Heimdall log routing." >&2
    fi
  fi
  config_dir=%{_sysconfdir}/%{name}
  for ledger in "$config_dir/selinux-ports" "$config_dir/selinux-ports.pending"; do
    if [ ! -L "$config_dir" ] && [ -d "$config_dir" ] && \
       [ "$(stat -c '%%u' "$config_dir")" = 0 ] && \
       [ $((0$(stat -c '%%a' "$config_dir") & 022)) -eq 0 ] && \
       [ ! -L "$ledger" ] && [ -f "$ledger" ] && \
       [ "$(stat -c '%%u:%%g:%%a:%%h' "$ledger")" = 0:0:600:1 ]; then
      if mappings=$(LC_ALL=C semanage port -l -C); then
        remaining=$(mktemp "$config_dir/.selinux-ports.XXXXXX") || exit 1
        while read -r type protocol port extra; do
          case "$type" in heimdall_server_port_t|postgresql_port_t|http_port_t) ;; *) continue ;; esac
          [ "$protocol" = tcp ] && [ -z "$extra" ] || continue
          case "$port" in ''|*[!0-9]*) continue ;; esac
          [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || continue
          # Only exact local entries are ours; a later range belongs to its editor.
          if printf '%%s\n' "$mappings" | awk -v type="$type" -v port="$port" '
            $1 == type && $2 == "tcp" {
              for (i = 3; i <= NF; i++) { gsub(/,/, "", $i); if ($i == port) found = 1 }
            } END { exit !found }
          '; then
            semanage port -d -p tcp "$port" || {
              echo "WARNING: retaining failed SELinux port cleanup for $port." >&2
              printf '%%s tcp %%s\n' "$type" "$port" >> "$remaining" || {
                rm -f "$remaining"
                echo "WARNING: ownership ledger retained because cleanup results could not be saved." >&2
                exit 1
              }
            }
          fi
        done < "$ledger"
        if [ -s "$remaining" ]; then
          if ! chown root:root "$remaining" || ! chmod 0600 "$remaining"; then
            rm -f "$remaining"
            echo "WARNING: ownership ledger retained because replacement metadata could not be set." >&2
            exit 1
          fi
          mv -f "$remaining" "$ledger" || exit 1
        else
          rm -f "$remaining" "$ledger" || exit 1
        fi
      else
        echo "WARNING: cannot inspect SELinux ports; ownership ledger retained." >&2
      fi
    elif [ -e "$ledger" ] || [ -L "$ledger" ]; then
      echo "WARNING: unsafe SELinux port ledger retained without changes." >&2
    fi
  done
  semodule -n -r heimdall_server || echo "WARNING: SELinux module retained; inspect remaining port mappings." >&2
  if /usr/sbin/selinuxenabled 2>/dev/null; then
    /usr/sbin/load_policy || echo "WARNING: SELinux policy reload failed." >&2
  fi
fi

%files
%license LICENSE.md
%license %{_licensedir}/%{name}/node
%license %{_licensedir}/%{name}/postgresql
%license %{_licensedir}/%{name}/caddy
%license %{_licensedir}/%{name}/nginx
%license %{_licensedir}/%{name}/icu
%doc README.md CHANGELOG INSTALL.md
%{_unitdir}/%{name}.service
%{_unitdir}/heimdall-postgresql.service
%{_unitdir}/heimdall-caddy.service
%{_unitdir}/heimdall-nginx.service
%{_tmpfilesdir}/%{name}.conf
%{_bindir}/%{name}
%{_bindir}/%{name}-db-setup
%{_bindir}/%{name}-setup
%attr(0755,root,root) %dir %{_libexecdir}/%{name}
%attr(0755,root,root) %{_libexecdir}/%{name}/configure.sh
%attr(0755,root,root) %{_libexecdir}/%{name}/postgres-setup.sh
%{_libexecdir}/%{name}/runtime
%attr(0751,root,heimdall) %dir %{_sysconfdir}/%{name}
%attr(0750,root,heimdall-caddy) %dir %{_sysconfdir}/%{name}/caddy
%attr(0640,root,heimdall-caddy) %ghost %config(noreplace) %{_sysconfdir}/%{name}/caddy/Caddyfile
%attr(0750,root,heimdall-nginx) %dir %{_sysconfdir}/%{name}/nginx
%attr(0750,root,heimdall-nginx) %dir %{_sysconfdir}/%{name}/nginx/certs
%attr(0640,root,heimdall-nginx) %ghost %config(noreplace) %{_sysconfdir}/%{name}/nginx/nginx.conf
%attr(0640,root,heimdall-nginx) %ghost %config(noreplace) %{_sysconfdir}/%{name}/nginx/certs/server.crt
%attr(0640,root,heimdall-nginx) %ghost %config(noreplace) %{_sysconfdir}/%{name}/nginx/certs/server.key
%attr(0640,root,heimdall) %config(noreplace) %{_sysconfdir}/%{name}/backend.env
%attr(0755,root,root) %dir %{_datadir}/%{name}
%attr(0750,heimdall,heimdall) %dir /var/lib/%{name}
%attr(0700,root,root) %dir /var/backups/%{name}
%attr(0750,heimdall,heimdall) %dir /var/log/%{name}
%attr(0750,root,heimdall) %dir /var/log/%{name}-journal
%attr(0700,heimdall-postgres,heimdall-postgres) %dir /var/lib/heimdall-postgresql
%attr(0700,heimdall-postgres,heimdall-postgres) %dir /var/lib/heimdall-postgresql/18
%attr(0700,heimdall-caddy,heimdall-caddy) %dir /var/lib/heimdall-caddy
%attr(0700,heimdall-nginx,heimdall-nginx) %dir /var/lib/heimdall-nginx
%{_datadir}/%{name}/runtime-manifest.json
%{_datadir}/%{name}/icu-manifest.json
%{_datadir}/%{name}/apps
%{_datadir}/%{name}/dist
%{_datadir}/%{name}/libs
%{_datadir}/selinux/packages/%{name}.pp
%config(noreplace) %{_libexecdir}/%{name}/heimdall-Caddyfile
%config(noreplace) %{_prefix}/lib/firewalld/services/%{name}.xml
%config(noreplace) %{_sysconfdir}/yum.repos.d/%{name}.repo
%config(noreplace) %{_sysconfdir}/sysconfig/%{name}
%config %{_sysconfdir}/rsyslog.d/30-%{name}.conf
%config %{_sysconfdir}/logrotate.d/%{name}
%{_datadir}/%{name}/security
%{_bindir}/heimdall-ctl
%{_mandir}/man1/heimdall-ctl*.1*

%changelog
* Thu Apr 16 2026 alippold - 2.13.1-1
- Update to 2.13.1

* Fri Feb 27 2026 Heimdall Maintainers <saf@mitre.org> - 2.12.6-10
- Replace Python CLI with Go static binary (heimdall-cli).
  Single binary, no Python/vendor dependencies.
  14 commands: setup, status, config (list/get/set), backup, restore,
  reset-password, start, stop, restart, logs, diag, set-port, add-cert,
  validate.

* Fri Feb 27 2026 Heimdall Maintainers <saf@mitre.org> - 2.12.6-9
- Fix Caddy TLS for private hostnames: add "tls internal" explicitly.
  Caddy does NOT auto-detect private hostnames (.internal, .local, .lan,
  .corp, .localdomain, .home.arpa, .private, .test, single-label) — it
  tries Let's Encrypt ACME and fails. Setup script now detects these
  patterns and configures Caddy's internal CA automatically.
- Add --external-url, --tls-cert, --tls-key, --skip-tls flags to setup
  script for enterprise deployments (load balancer, corporate PKI, existing
  reverse proxy).
- Fix code review findings: remove local keyword outside functions, fix
  duplicate EXTERNAL_URL appends, add semanage -m fallback for reruns,
  skip --tls-cert validation when --skip-tls is set.

* Fri Feb 27 2026 Heimdall Maintainers <saf@mitre.org> - 2.12.6-8
- Add Caddy TLS reverse proxy support (Recommends: caddy, Caddyfile template).
- Setup script adds TLS/proxy step: Caddy config, EXTERNAL_URL, internal CA.
- Add cloud environment detection (EC2/Azure/GCP) with firewall hints.
- SELinux: enable httpd_can_network_connect for reverse proxy.
- Firewalld: open HTTPS (443) instead of app port (3000).
- Ship COPR repo file (enabled=0) instead of non-existent saf.mitre.org.

* Thu Feb 26 2026 Heimdall Maintainers <saf@mitre.org> - 2.12.6-7
- Fix heimdall-cli reset_password: hash via app bcryptjs, validate complexity,
  update DB directly. Passwords verified via API login.
- Add configurable password rules via env vars (PASSWORD_MIN_LENGTH,
  PASSWORD_REQUIRE_CLASSES, PASSWORD_MAX_CONSECUTIVE) with current defaults.
- Move packaging to saf-packaging mono-repo.
- Bundle heimdall-cli files into single Source15 tarball (replaces 6 flat Sources).
- Standalone build: fetch source from GitHub releases instead of requiring
  local heimdall2 git checkout.

* Thu Feb 26 2026 Heimdall Maintainers <saf@mitre.org> - 2.12.6-5
- Add heimdall-cli admin tool (status, config, backup/restore, diagnostics).
- Add config schema data file for CLI validation and tab completion.
- Add yum repo file for saf.mitre.org/rpms/.
- Add upgrade message in %%post for $1 -eq 2.
- Add ENVIRONMENT_VARIABLES.md as authoritative config reference.
- Update .env-example with 14 previously undocumented variables.

* Thu Feb 26 2026 Heimdall Maintainers <saf@mitre.org> - 2.12.6-4
- Add SELinux policy module with custom heimdall_server_t domain.
- Add fapolicyd rules for bundled Node.js binary execution.
- Add firewalld service definition for port 3000.
- SELinux policy auto-loaded on install, removed on uninstall.

* Thu Feb 26 2026 Heimdall Maintainers <saf@mitre.org> - 2.12.6-3
- Remove all automation from %%post per Fedora packaging guidelines.
- Move PostgreSQL to Recommends for flexible local/remote deployments.
- Add systemd hardening (ProtectSystem=strict, RestrictAddressFamilies, etc).
- Add tmpfiles.d for /run/heimdall-server.
- Support PostgreSQL 13-18 auto-detection in setup scripts.

* Thu Feb 26 2026 Heimdall Maintainers <saf@mitre.org> - 2.12.6-2
- Run post-install setup in auto mode (interactive when TTY is available).
- Avoid RPM post scriptlet hard-fail for recoverable setup/startup issues.
- Treat existing database as idempotent during db:create.
- Validate DATABASE_PASSWORD at service startup with clear remediation guidance.

* Wed Feb 25 2026 Heimdall Maintainers <saf@mitre.org> - 2.12.6-1
- Initial Oracle/RHEL style RPM packaging scaffold with interactive install
