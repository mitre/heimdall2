# DRAFT. Not yet parsed by rpmspec and not yet built; the package build still
# uses ../heimdall-server.spec.
#
# Standards-based rework of the July 2026 spec (commit 35d47dee3), following the
# Fedora Packaging Guidelines and the Fedora Node.js guideline, with Fedora's
# grafana package as the model: Node.js, PostgreSQL and the proxy come from the
# distribution, nothing is bundled or compiled except the application and its
# CLI, and the build is offline. Open points are marked REVIEW.
#
# Read these before changing this file:
#   Fedora Packaging Guidelines   https://docs.fedoraproject.org/en-US/packaging-guidelines/
#   Scriptlets                    https://docs.fedoraproject.org/en-US/packaging-guidelines/Scriptlets/
#   Users and Groups              https://docs.fedoraproject.org/en-US/packaging-guidelines/UsersAndGroups/
#   Node.js guideline             https://docs.fedoraproject.org/en-US/packaging-guidelines/Node.js/
#   EPEL packaging                https://docs.fedoraproject.org/en-US/epel/epel-packaging/
#   SELinux Independent Policy    https://fedoraproject.org/wiki/SELinux/IndependentPolicy
#   Fedora grafana.spec (model)   https://src.fedoraproject.org/rpms/grafana/raw/rawhide/f/grafana.spec
#   RHEL Application Streams      https://access.redhat.com/support/policy/updates/rhel-app-streams-life-cycle

Name:           heimdall-server
# The packaging Makefile substitutes the root VERSION file here, so the app,
# the CLI and the package always carry one version.
Version:        @HEIMDALL_VERSION@
%{!?heimdall_release:%global heimdall_release 1}
Release:        %{heimdall_release}%{?dist}
Summary:        Heimdall server for security result persistence and review

# REVIEW (owner decision): unchanged from the July spec. The Fedora Node.js
# guideline asks for the licenses of bundled node modules on this line and in
# a bundled-licenses file.
License:        Apache-2.0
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
Source16:       heimdall-Caddyfile
Source17:       heimdall-sysconfig
Source18:       heimdall-rsyslog.conf
Source19:       heimdall-logrotate.conf
Source20:       40-heimdall.rules
Source21:       SECURITY.md
# Offline build inputs: the yarn offline mirror for the workspace and the Go
# module vendor tree for apps/heimdall-ctl. Created ahead of the build by
# packaging/rpm/scripts/create-vendor-bundle.sh (to be written), the way
# Fedora's grafana package creates its vendor tarball. Nothing is downloaded
# during rpmbuild.
Source22:       heimdall2-%{version}-vendor.tar.xz
Source23:       heimdall-server.sysusers

%global selinuxtype targeted
%global modulename  heimdall_server

# JS application with native addons: disable debug/debuginfo subpackages.
%global debug_package %{nil}
%global _debugsource_packages 0

ExclusiveArch:  aarch64 x86_64

# The one definition of the Node.js interpreter the unit, the launcher and
# db-setup run. EL10's nodejs24 installs /usr/bin/node-24 only (/usr/bin/node
# belongs to its Node.js 22 package); EL8 and EL9 install /usr/bin/node from
# the nodejs:24 module stream. %%install fills it in as @HEIMDALL_NODE@.
%if 0%{?rhel} >= 10
%global heimdall_node /usr/bin/node-24
%else
%global heimdall_node /usr/bin/node
%endif

# Vendored node_modules are shipped with the application and must not drive
# automatic RPM dependency/provide generation.
%global __requires_exclude_from ^%{_datadir}/%{name}/(apps/backend/node_modules|libs)/.*$
%global __provides_exclude_from ^%{_datadir}/%{name}/(apps/backend/node_modules|libs)/.*$

BuildRequires:  gcc-c++
BuildRequires:  make
# The interpreter and its headers come from the distribution (Fedora Node.js
# guideline: BuildRequires nodejs-devel, Requires nodejs). RHEL ships Node.js 24
# in 8.10, 9.7 and 10.1.
# Checked 2026-12-02 against Rocky Linux AppStream: 8 and 9 carry nodejs,
# nodejs-devel and npm at 24.22.1 and 24.22.3 (module stream 24); 10 carries
# nodejs24, nodejs24-devel and nodejs24-npm at the same versions. That meets
# package.json's >= 24.22.1.
# On EL10 both nodejs-devel (Node 22) and nodejs24-devel provide the name
# nodejs-devel (checked in the Rocky 10 AppStream metadata), so the version
# on this line is what selects the Node 24 headers.
# EL10's nodejs24 installs /usr/bin/node-24 only; /usr/bin/node belongs to
# the Node 22 package. The unit, the launcher and db-setup take the
# interpreter from heimdall_node (above); the build commands are lmnv.64's.
# On EL8 and EL9 the packages are plain nodejs, nodejs-devel and npm and they
# install /usr/bin/node, but they come from the nodejs:24 module stream. EL8's
# default stream is 10 and EL9 has no default, so the host (and the build
# root) must run "dnf module enable nodejs:24" before these can resolve.
BuildRequires:  nodejs(engine) >= 24.22.1
BuildRequires:  nodejs-devel >= 24.22.1
BuildRequires:  python3
BuildRequires:  /usr/bin/yarn
# The administration CLI is compiled here from apps/heimdall-ctl.
# go.mod asks for go 1.26.11. Checked 2026-12-02 against Rocky Linux AppStream:
# golang is 1.26.11 on EL8 and 1.27.4 on EL9 and EL10.
BuildRequires:  golang >= 1.26.11
BuildRequires:  bzip2
BuildRequires:  systemd-rpm-macros

%{?systemd_requires}

Requires:       nodejs(engine) >= 24.22.1
Requires:       openssl
Requires:       util-linux
%if 0%{?rhel} && 0%{?rhel} < 9
Requires(pre):  shadow-utils
%else
%{?sysusers_requires_compat}
%endif
# This ensures that the *-selinux package and all its dependencies are not pulled
# into containers and other systems that do not use SELinux
# (SELinux Independent Policy guide, "Adding dependency").
Requires:       (%{name}-selinux if selinux-policy-%{selinuxtype})

# PostgreSQL is needed for local deployments but users may provide a remote
# database.  Recommends pulls it in by default while allowing opt-out.
Recommends:     postgresql-server >= 13
Recommends:     postgresql >= 13
Recommends:     caddy
Recommends:     firewalld-filesystem

%description
Heimdall Server provides data persistence, authentication, RBAC, and API
access for Heimdall evaluations.

After installation, run:
  sudo heimdall-ctl setup

%package selinux
Summary:        SELinux policy module for Heimdall Server
BuildArch:      noarch
Requires:       selinux-policy-%{selinuxtype}
Requires(post): selinux-policy-%{selinuxtype}
BuildRequires:  selinux-policy-devel
# selinux_requires, not selinux_requires_min: the scriptlets label a port, and
# the guide requires this form so semanage is available during installation.
%{?selinux_requires}

%description selinux
SELinux policy module confining Heimdall Server in its own domain.

%prep
%autosetup -n heimdall2-%{version} -a 22

%build
export NODE_ENV=production

# Install JavaScript dependencies from the vendored offline mirror only.
echo 'yarn-offline-mirror "./vendor/yarn-offline-mirror"' >> .yarnrc
export YARN_CACHE_FOLDER="$PWD/.yarn-cache"
# Native addons compile against the distribution's Node headers, not a download.
export npm_config_nodedir=%{_prefix}
yarn install --offline --frozen-lockfile --production
yarn frontend build
yarn backend build

# Administration CLI and its man pages, from the in-tree source and vendored modules.
%{!?heimdall_commit:%global heimdall_commit unknown}
%{!?heimdall_date:%global heimdall_date unknown}
pushd apps/heimdall-ctl
ctl_module=github.com/mitre/heimdall2/apps/heimdall-ctl
CGO_ENABLED=0 go build -mod=vendor -trimpath -buildvcs=false \
  -ldflags "-X ${ctl_module}/internal/version.Version=%{version} -X ${ctl_module}/internal/version.Commit=%{heimdall_commit} -X ${ctl_module}/internal/version.Date=%{heimdall_date}" \
  -o heimdall-ctl ./cmd/heimdall-ctl
mkdir -p man/man1
# Section 1 from the command tree; sections 5 and 8 from the markdown sources.
go run -mod=vendor ./cmd/gen-manpages man/man1 ../../packaging/rpm/man man
popd

# Build SELinux policy module
mkdir -p selinux
cp %{SOURCE9} %{SOURCE10} %{SOURCE11} selinux/
make -f /usr/share/selinux/devel/Makefile -C selinux %{modulename}.pp
bzip2 -9 selinux/%{modulename}.pp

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

cp -a apps/backend/package.json %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/node_modules %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/.sequelizerc %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/db %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/config %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/migrations %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/seeders %{buildroot}%{_datadir}/%{name}/apps/backend/
cp -a apps/backend/dist %{buildroot}%{_datadir}/%{name}/apps/backend/

# Strip executable bits from JS files that lack shebangs.
find %{buildroot}%{_datadir}/%{name}/apps/backend/node_modules \
  -type f \( -name '*.js' -o -name '*.cjs' -o -name '*.mjs' \) -perm /111 | \
while IFS= read -r file; do
  case "$(LC_ALL=C sed -n '1p' "${file}" 2>/dev/null || true)" in
    '#!'*) ;;
    *) chmod a-x "${file}" ;;
  esac
done

cp -a libs/common %{buildroot}%{_datadir}/%{name}/libs/
cp -a libs/password-complexity %{buildroot}%{_datadir}/%{name}/libs/
cp -a dist %{buildroot}%{_datadir}/%{name}/

sed -e "s|@HEIMDALL_NODE@|%{heimdall_node}|g" %{SOURCE1} > %{name}.service
sed -e "s|@HEIMDALL_NODE@|%{heimdall_node}|g" %{SOURCE3} > %{name}.sh
sed -e "s|@HEIMDALL_NODE@|%{heimdall_node}|g" %{SOURCE4} > %{name}-db-setup.sh
if grep -l '@HEIMDALL_NODE@' %{name}.service %{name}.sh %{name}-db-setup.sh; then
  echo "@HEIMDALL_NODE@ was not filled in" >&2
  exit 1
fi
install -m 0644 %{name}.service %{buildroot}%{_unitdir}/%{name}.service
install -m 0640 %{SOURCE2} %{buildroot}%{_sysconfdir}/%{name}/backend.env
install -m 0644 %{SOURCE8} %{buildroot}%{_tmpfilesdir}/%{name}.conf
install -m 0755 %{name}.sh %{buildroot}%{_bindir}/%{name}
install -m 0755 %{name}-db-setup.sh %{buildroot}%{_bindir}/%{name}-db-setup
install -m 0755 %{SOURCE7} %{buildroot}%{_bindir}/%{name}-setup
install -m 0755 %{SOURCE5} %{buildroot}%{_libexecdir}/%{name}/configure.sh
install -m 0755 %{SOURCE6} %{buildroot}%{_libexecdir}/%{name}/postgres-setup.sh

# SELinux policy module (shipped by the -selinux subpackage)
install -D -m 0644 selinux/%{modulename}.pp.bz2 \
  %{buildroot}%{_datadir}/selinux/packages/%{selinuxtype}/%{modulename}.pp.bz2
install -D -p -m 0644 selinux/%{modulename}.if \
  %{buildroot}%{_datadir}/selinux/devel/include/distributed/%{modulename}.if

# fapolicyd trust entries are managed by `heimdall-ctl fapolicyd add|remove`,
# invoked from the post and preun scriptlets (no shell helper to install).
# REVIEW: fapolicyd trusts RPM-installed files by itself, except that its
# filter skips most of /usr/share. Only the native .node addons under
# %{_datadir}/%{name} need this. Installing the app's arch-specific files
# outside /usr/share would remove the need for any fapolicyd handling.

# firewalld service definition
install -d %{buildroot}%{_prefix}/lib/firewalld/services
install -m 0644 %{SOURCE13} %{buildroot}%{_prefix}/lib/firewalld/services/%{name}.xml

# Yum/DNF repo file
install -d %{buildroot}%{_sysconfdir}/yum.repos.d
install -m 0644 %{SOURCE14} %{buildroot}%{_sysconfdir}/yum.repos.d/%{name}.repo

# Caddy reverse proxy template
install -m 0644 %{SOURCE16} %{buildroot}%{_libexecdir}/%{name}/heimdall-Caddyfile

# heimdall-ctl admin tool (compiled in %%build)
install -m 0755 apps/heimdall-ctl/heimdall-ctl %{buildroot}%{_bindir}/heimdall-ctl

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

# Man pages (generated in %%build: section 1 from the CLI command tree,
# sections 5 and 8 from packaging/rpm/man)
install -d %{buildroot}%{_mandir}/man1 %{buildroot}%{_mandir}/man5 %{buildroot}%{_mandir}/man8
install -p -m 0644 apps/heimdall-ctl/man/man1/*.1 %{buildroot}%{_mandir}/man1/
install -p -m 0644 apps/heimdall-ctl/man/man5/%{name}-backend.env.5 %{buildroot}%{_mandir}/man5/
install -p -m 0644 apps/heimdall-ctl/man/man5/%{name}-sysconfig.5 %{buildroot}%{_mandir}/man5/
install -p -m 0644 apps/heimdall-ctl/man/man8/%{name}.8 %{buildroot}%{_mandir}/man8/

# Service account definition
install -D -p -m 0644 %{SOURCE23} %{buildroot}%{_sysusersdir}/%{name}.conf

# Runtime directories (owned by service user)
install -d -m 0750 %{buildroot}/var/lib/%{name}
install -d -m 0700 %{buildroot}/var/lib/%{name}/backups
install -d -m 0750 %{buildroot}/var/log/%{name}

# Relative symlink: avoids rpmbuild's "absolute-symlink" warning AND
# lets rpmbuild's file-recognition step resolve the target inside
# BUILDROOT instead of looking on the real filesystem (which would
# fail at build time with "broken symbolic link"). Per Fedora
# packaging guidelines on symlinks.
ln -sr %{buildroot}%{_sysconfdir}/%{name}/backend.env \
       %{buildroot}%{_datadir}/%{name}/apps/backend/.env

%check
# The build must have produced the application and a runnable CLI.
test -s apps/backend/dist/src/main.js
test -s apps/backend/dist/db/database.js
test -s dist/frontend/index.html
test -x apps/backend/node_modules/.bin/sequelize
%{buildroot}%{_bindir}/heimdall-ctl --version

%pre
%if 0%{?rhel} && 0%{?rhel} < 9
# The sysusers macros exist for EL8 in epel-rpm-macros (macros.sysusers, epel8
# branch). REVIEW: use them with BuildRequires: epel-rpm-macros, or keep this
# hand-written form; decide together with whether EL8 stays supported.
getent group heimdall >/dev/null || groupadd -r heimdall
getent passwd heimdall >/dev/null || \
  useradd -r -g heimdall -d %{_datadir}/%{name} -s /sbin/nologin \
  -c "Heimdall service user" heimdall
%else
%sysusers_create_compat %{SOURCE23}
%endif

# On upgrade ($1 -eq 2): attempt automatic backup before replacing files.
# Non-fatal — upgrade proceeds even if backup fails (e.g., DB unreachable).
# The incoming binary is not installed yet, so use whichever name the
# installed package provides.
if [ $1 -eq 2 ]; then
  for backup_command in heimdall-ctl heimdall-cli; do
    if command -v "$backup_command" >/dev/null 2>&1; then
      echo "Creating pre-upgrade backup..."
      "$backup_command" backup \
        -o /var/lib/%{name}/backups \
        2>/dev/null || echo "  Pre-upgrade backup skipped (non-fatal)"
      break
    fi
  done
fi

%post
%systemd_post %{name}.service

# Register the application's native addons with the fapolicyd trust database.
# heimdall-ctl is a no-op when fapolicyd-cli is not installed, so the
# command is safe to call unconditionally.
heimdall-ctl fapolicyd add 2>/dev/null || :

if [ $1 -eq 1 ]; then
  echo ""
  echo "=========================================="
  echo " Heimdall Server installed successfully."
  echo ""
  echo " Complete setup by running:"
  echo "   sudo heimdall-ctl setup"
  echo "=========================================="
  echo ""
elif [ $1 -eq 2 ]; then
  echo ""
  echo "=========================================="
  echo " Heimdall Server upgraded."
  echo ""
  echo " A backup was attempted before upgrade."
  echo " Backups: /var/lib/%{name}/backups/"
  echo ""
  echo " Run database migrations:"
  echo "   sudo heimdall-ctl setup --skip-tls"
  echo ""
  echo " The service will restart automatically."
  echo "=========================================="
  echo ""
fi

%preun
%systemd_preun %{name}.service
# Remove fapolicyd trust entries while the CLI is still installed
# (no-op if fapolicyd-cli is absent).
if [ $1 -eq 0 ]; then
  heimdall-ctl fapolicyd remove 2>/dev/null || :
fi

%postun
# On upgrade ($1 -ge 1): check RESTART_ON_UPGRADE in sysconfig before restarting.
# Follows the Grafana pattern — gives admins control over restart timing.
if [ $1 -ge 1 ]; then
  RESTART_ON_UPGRADE=true
  if [ -f %{_sysconfdir}/sysconfig/%{name} ]; then
    . %{_sysconfdir}/sysconfig/%{name}
  fi
  if [ "${RESTART_ON_UPGRADE}" = "true" ]; then
    systemctl try-restart %{name}.service >/dev/null 2>&1 || true
  fi
else
  systemctl daemon-reload >/dev/null 2>&1 || true
fi

# The scriptlets below are the SELinux Independent Policy guide's version for
# daemons/services: relabelling happens in %%post and %%postun so the labels
# are in place before the service starts.

# SELinux contexts are saved so that only affected files can be
# relabeled after the policy module installation
%pre selinux
%selinux_relabel_pre -s %{selinuxtype}

%post selinux
%selinux_modules_install -s %{selinuxtype} %{_datadir}/selinux/packages/%{selinuxtype}/%{modulename}.pp.bz2
%selinux_relabel_post -s %{selinuxtype}
# first install: label the default application port (guide, "Port Labeling")
if [ $1 -eq 1 ]; then
    %{_sbindir}/semanage port -a -t heimdall_server_port_t -p tcp 3000 || true
fi
if [ "$1" -le "1" ]; then # First install
   # The daemon needs to be restarted for the custom label to be applied.
   # This will fail in case "post selinux" is executed before the service file is installed,
   # but then it is safe to ignore since the service will first start with the proper label
   %systemd_postun_with_restart %{name}.service &> /dev/null || true;
fi

%postun selinux
if [ $1 -eq 0 ]; then
    # Delete port labeling when the package is removed
    %{_sbindir}/semanage port -d -t heimdall_server_port_t -p tcp 3000 || true
    %selinux_modules_uninstall -s %{selinuxtype} %{modulename}
    %selinux_relabel_post -s %{selinuxtype}
fi

%files
%license LICENSE.md
%doc README.md CHANGELOG
%{_unitdir}/%{name}.service
%{_tmpfilesdir}/%{name}.conf
%{_bindir}/%{name}
%{_bindir}/%{name}-db-setup
%{_bindir}/%{name}-setup
%attr(0755,root,root) %dir %{_libexecdir}/%{name}
%attr(0755,root,root) %{_libexecdir}/%{name}/configure.sh
%attr(0755,root,root) %{_libexecdir}/%{name}/postgres-setup.sh
%attr(0750,root,heimdall) %dir %{_sysconfdir}/%{name}
%attr(0640,root,heimdall) %config(noreplace) %{_sysconfdir}/%{name}/backend.env
%attr(0755,root,root) %dir %{_datadir}/%{name}
%attr(0750,heimdall,heimdall) %dir /var/lib/%{name}
%attr(0700,heimdall,heimdall) %dir /var/lib/%{name}/backups
%attr(0750,heimdall,heimdall) %dir /var/log/%{name}
%{_datadir}/%{name}/apps
%{_datadir}/%{name}/dist
%{_datadir}/%{name}/libs
%{_libexecdir}/%{name}/heimdall-Caddyfile
%{_prefix}/lib/firewalld/services/%{name}.xml
%config(noreplace) %{_sysconfdir}/yum.repos.d/%{name}.repo
%config(noreplace) %{_sysconfdir}/sysconfig/%{name}
%config(noreplace) %{_sysconfdir}/rsyslog.d/30-%{name}.conf
%config(noreplace) %{_sysconfdir}/logrotate.d/%{name}
%{_datadir}/%{name}/security
%{_bindir}/heimdall-ctl
%{_mandir}/man1/heimdall-ctl*.1*
%{_mandir}/man5/%{name}-backend.env.5*
%{_mandir}/man5/%{name}-sysconfig.5*
%{_mandir}/man8/%{name}.8*
%{_sysusersdir}/%{name}.conf

%files selinux
%{_datadir}/selinux/packages/%{selinuxtype}/%{modulename}.pp.*
%{_datadir}/selinux/devel/include/distributed/%{modulename}.if
%ghost %verify(not md5 size mode mtime) %{_sharedstatedir}/selinux/%{selinuxtype}/active/modules/200/%{modulename}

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
