// Command check-release validates the tagged source before publishing CLI archives.
package main

import (
	"bytes"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

const (
	versionNumber = `(?:0|[1-9][0-9]*)`
	identifiers   = `[0-9A-Za-z-]+(?:[.][0-9A-Za-z-]+)*`
)

var versionLine = regexp.MustCompile(`^v?(` + versionNumber + `(?:[.]` + versionNumber + `){2}` +
	`(?:-` + identifiers + `)?(?:[+]` + identifiers + `)?)\r?\n$`)

func checkRelease(root, tag string) error {
	data, err := os.ReadFile(filepath.Join(root, "VERSION"))
	if err != nil {
		return err
	}
	match := versionLine.FindSubmatch(data)
	if match == nil || tag != "v"+string(match[1]) {
		return fmt.Errorf("release tag %q must match the root VERSION", tag)
	}
	git := func(args ...string) ([]byte, error) {
		command := exec.Command("git", args...)
		command.Dir = root
		out, err := command.Output()
		if err != nil {
			return nil, fmt.Errorf("git %s: %w", strings.Join(args, " "), err)
		}
		return out, nil
	}
	head, err := git("rev-parse", "HEAD")
	if err != nil {
		return err
	}
	tagged, err := git("rev-parse", "--verify", "refs/tags/"+tag+"^{commit}")
	if err != nil {
		return err
	}
	if !bytes.Equal(tagged, head) {
		return fmt.Errorf("release tag %s does not point to HEAD", tag)
	}
	status, err := git("status", "--porcelain", "--untracked-files=all", "--", "VERSION", "apps/heimdall-ctl")
	if err != nil {
		return err
	}
	if len(status) != 0 {
		return fmt.Errorf("CLI release source has uncommitted changes")
	}
	return nil
}

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "Usage: go run ./cmd/check-release vX.Y.Z (from the CLI module)")
		os.Exit(2)
	}
	if err := checkRelease("../..", os.Args[1]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
