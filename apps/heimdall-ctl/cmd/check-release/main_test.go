package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestCheckRelease(t *testing.T) {
	root := t.TempDir()
	git := func(args ...string) {
		t.Helper()
		c := exec.Command("git", args...)
		c.Dir = root
		if out, err := c.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v: %s", args, err, out)
		}
	}
	write := func(path, contents string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(root, path), []byte(contents), 0600); err != nil {
			t.Fatal(err)
		}
	}
	check := func(tag string, valid bool) {
		t.Helper()
		if err := checkRelease(root, tag); (err == nil) != valid {
			t.Fatalf("checkRelease(%q) = %v, want valid=%t", tag, err, valid)
		}
	}
	git("init", "-q")
	write("VERSION", "v2.14.0\n")
	git("add", "VERSION")
	commit := func() {
		git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "fixture")
	}
	commit()
	check("v2.14.0", false)
	git("tag", "v2.14.0")
	check("v2.14.0", true)
	check("v2.14.1", false)
	write("VERSION", "v2.14.0\njunk")
	check("v2.14.0", false)
	write("VERSION", "v2.14.0\n")
	if err := os.MkdirAll(filepath.Join(root, "apps/heimdall-ctl"), 0700); err != nil {
		t.Fatal(err)
	}
	write("apps/heimdall-ctl/dirty.go", "package main\n")
	check("v2.14.0", false)
	git("add", ".")
	commit()
	check("v2.14.0", false)

	for _, version := range []string{"2.16.0-rc1", "2.16.0-rc.1+build.2"} {
		tag := "v" + version
		write("VERSION", tag+"\n")
		git("add", "VERSION")
		commit()
		git("tag", tag)
		check(tag, true)
	}
}
