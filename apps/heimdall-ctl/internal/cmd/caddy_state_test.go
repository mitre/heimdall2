package cmd

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Each of these directories belongs to the service account named beside it, so
// that account can replace any descendant with a symlink between a check and
// the privileged call that follows it. Root therefore never creates, writes or
// changes metadata beneath them; that work runs as the service user. The
// directories themselves sit directly under root-owned /var/lib, where no
// service account can replace them, so root may prepare those.
var serviceOwnedStateDirs = map[string]string{
	"/var/lib/heimdall-caddy":      bundledCaddyService,
	"/var/lib/heimdall-nginx":      bundledNginxService,
	"/var/lib/heimdall-postgresql": "heimdall-postgres",
}

// recordingFS notes every path the setup code asks the filesystem to change.
type recordingFS struct {
	FileSystem
	changes []string
}

func (f *recordingFS) MkdirAll(path string, perm os.FileMode) error {
	f.changes = append(f.changes, "MkdirAll "+path)
	return f.FileSystem.MkdirAll(path, perm)
}

func (f *recordingFS) WriteFile(path string, data []byte, perm os.FileMode) error {
	f.changes = append(f.changes, "WriteFile "+path)
	return f.FileSystem.WriteFile(path, data, perm)
}

func (f *recordingFS) CopyFile(src, dst string) error {
	f.changes = append(f.changes, "CopyFile "+dst)
	return f.FileSystem.CopyFile(src, dst)
}

func (f *recordingFS) Rename(old, renamed string) error {
	f.changes = append(f.changes, "Rename "+old, "Rename "+renamed)
	return f.FileSystem.Rename(old, renamed)
}

func (f *recordingFS) RemoveAll(path string) error {
	f.changes = append(f.changes, "RemoveAll "+path)
	return f.FileSystem.RemoveAll(path)
}

// namesServiceOwnedDescendant reports whether text names a path strictly
// beneath a service-owned directory, alone or inside an option such as
// --config=/path or NAME=/path.
func namesServiceOwnedDescendant(text string) bool {
	for dir := range serviceOwnedStateDirs {
		for rest := text; ; {
			_, after, found := strings.Cut(rest, dir)
			if !found {
				break
			}
			// The remainder of this argument decides: "" and "/" name the
			// directory itself, anything longer names a descendant.
			if tail, _, _ := strings.Cut(after, " "); strings.HasPrefix(tail, "/") && filepath.Clean(tail) != "/" {
				return true
			}
			rest = after
		}
	}
	return false
}

// runsAsServiceUser reports whether a recorded command drops to one of the
// service accounts before doing anything.
func runsAsServiceUser(call FakeExecCall) bool {
	if call.Name != "runuser" || len(call.Args) < 2 || call.Args[0] != "-u" {
		return false
	}
	for _, account := range serviceOwnedStateDirs {
		if call.Args[1] == account {
			return true
		}
	}
	return false
}

// caddyValidationCommand is the exact command setup runs to validate a staged
// Caddyfile. Tests that make validation fail key on all of it, because the
// state directories are prepared by an earlier command that also starts with
// "runuser -u heimdall-caddy".
func caddyValidationCommand(paths Paths) string {
	return "runuser -u heimdall-caddy -- env XDG_DATA_HOME=/var/lib/heimdall-caddy/data XDG_CONFIG_HOME=/var/lib/heimdall-caddy/config " +
		paths.RuntimePath("caddy", "caddy") + " validate --config " + paths.ConfigDir + "/caddy/Caddyfile.pending --adapter caddyfile"
}

func commandLine(call FakeExecCall) string {
	return strings.Join(append([]string{call.Name}, call.Args...), " ")
}

// rootOperationsBeneathServiceState lists every command root ran, and every
// filesystem change root made, that names a path a service account could have
// redirected.
func rootOperationsBeneathServiceState(calls []FakeExecCall, changes []string) []string {
	var found []string
	for _, call := range calls {
		if !runsAsServiceUser(call) && namesServiceOwnedDescendant(commandLine(call)) {
			found = append(found, commandLine(call))
		}
	}
	for _, change := range changes {
		if namesServiceOwnedDescendant(change) {
			found = append(found, change)
		}
	}
	return found
}

func TestNamesServiceOwnedDescendant(t *testing.T) {
	for text, want := range map[string]bool{
		"chown heimdall-caddy:heimdall-caddy /var/lib/heimdall-caddy/data": true,
		"MkdirAll /var/lib/heimdall-caddy/config":                          true,
		"env XDG_DATA_HOME=/var/lib/heimdall-caddy/data":                   true,
		"chmod 0700 /var/lib/heimdall-postgresql/18/data":                  true,
		"chown heimdall-nginx:heimdall-nginx /var/lib/heimdall-nginx":      false,
		"restorecon -R /var/lib/heimdall-caddy":                            false,
		"restorecon -R /var/lib/heimdall-caddy/":                           false,
		"restorecon -R /var/lib/heimdall-caddy/ /etc/heimdall-server":      false,
		"restorecon -R /etc/heimdall-server /var/lib/heimdall-caddy/data":  true,
		"chown root:root /var/lib/heimdall-caddy-other/data":               false,
		"chown root:heimdall-caddy /etc/heimdall-server/caddy/certs":       false,
		"MkdirAll /var/lib/heimdall-server/backups":                        false,
	} {
		require.Equal(t, want, namesServiceOwnedDescendant(text), text)
	}
}

func TestBundledSetupNeverUsesRootBeneathServiceOwnedState(t *testing.T) {
	for _, tc := range []struct {
		proxy    string
		prepare  func(r *SetupRunner, fs *FakeFileSystem)
		expected []string
	}{
		{
			proxy:   "bundled",
			prepare: func(*SetupRunner, *FakeFileSystem) {},
			expected: []string{
				"runuser -u heimdall-caddy -- mkdir -p -m 0700 /var/lib/heimdall-caddy/data /var/lib/heimdall-caddy/config",
				// Written out in full on purpose: it also pins the helper the
				// validation-failure fixtures key on.
				"runuser -u heimdall-caddy -- env XDG_DATA_HOME=/var/lib/heimdall-caddy/data XDG_CONFIG_HOME=/var/lib/heimdall-caddy/config /usr/libexec/heimdall-server/runtime/caddy/caddy validate --config /etc/heimdall-server/caddy/Caddyfile.pending --adapter caddyfile",
			},
		},
		{
			proxy: "nginx",
			prepare: func(r *SetupRunner, fs *FakeFileSystem) {
				env := r.Env.(*FakeEnvManager).Env
				env["HEIMDALL_PROXY_MODE"] = "nginx"
				env["HEIMDALL_TLS_MODE"] = "self-signed"
				fs.Files[r.Paths.RuntimePath("nginx", "sbin", "nginx")] = nil
			},
			expected: []string{
				"runuser -u heimdall-nginx -- mkdir -p /var/lib/heimdall-nginx/client_body /var/lib/heimdall-nginx/proxy",
			},
		},
	} {
		t.Run(tc.proxy, func(t *testing.T) {
			r := bundledSetupFixture(t)
			fake := r.FS.(*FakeFileSystem)
			tc.prepare(r, fake)
			recorder := &recordingFS{FileSystem: fake}
			r.FS = recorder

			require.NoError(t, r.Run())

			calls := r.Exec.(*FakeExecRunner).Calls
			var lines []string
			for _, call := range calls {
				lines = append(lines, commandLine(call))
			}
			// An early return would satisfy the absence check below, so first
			// prove the state directories were prepared and used, and that the
			// bundled database was bootstrapped in the same run.
			// These report without stopping, so one run shows both what is
			// missing and what root still does.
			for _, expected := range tc.expected {
				assert.Contains(t, lines, expected)
			}
			assert.True(t, strings.Contains(strings.Join(lines, "\n"), "runuser -u heimdall-postgres"),
				"the bundled PostgreSQL bootstrap must run so its directory is covered")
			assert.Empty(t, rootOperationsBeneathServiceState(calls, recorder.changes),
				"root must not run a command or change the filesystem beneath a service-owned directory")
		})
	}
}
