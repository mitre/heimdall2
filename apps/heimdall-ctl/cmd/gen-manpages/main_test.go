package main

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

func TestGenerateCommandPages(t *testing.T) {
	dir := t.TempDir()
	if err := generate(dir); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"heimdall-ctl.1", "heimdall-ctl-setup.1", "heimdall-ctl-backup.1"} {
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		if len(data) == 0 {
			t.Fatalf("empty page: %s", name)
		}
	}
	data, err := os.ReadFile(filepath.Join(dir, "heimdall-ctl-setup.1"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(strings.ReplaceAll(string(data), "\\-", "-"), "skip-tls") {
		t.Fatal("setup flags missing")
	}
}

// sourceDir is the repository's markdown sources for the section 5 and 8 pages.
const sourceDir = "../../../../packaging/rpm/man"

// filesUnder lists every file below root, relative to it and sorted.
func filesUnder(t *testing.T, root string) []string {
	t.Helper()
	var files []string
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !entry.IsDir() {
			rel, err := filepath.Rel(root, path)
			if err != nil {
				return err
			}
			files = append(files, filepath.ToSlash(rel))
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	sort.Strings(files)
	return files
}

func TestGenerateSectionPages(t *testing.T) {
	out := t.TempDir()
	if err := generateSectionPages(sourceDir, out); err != nil {
		t.Fatal(err)
	}
	pages := []struct{ page, source, title string }{
		{"man5/heimdall-server-backend.env.5", "heimdall-server-backend.env.5.md",
			`.TH HEIMDALL-SERVER-BACKEND.ENV 5 "2026-09-22" "Heimdall Server" "Heimdall Server Manual"`},
		{"man5/heimdall-server-sysconfig.5", "heimdall-server-sysconfig.5.md",
			`.TH HEIMDALL-SERVER-SYSCONFIG 5 "2026-09-22" "Heimdall Server" "Heimdall Server Manual"`},
		{"man8/heimdall-server.8", "heimdall-server.8.md",
			`.TH HEIMDALL-SERVER 8 "2026-09-22" "Heimdall Server" "Heimdall Server Manual"`},
	}

	// Exactly these pages, and nothing else, anywhere under the output root.
	var want []string
	for _, p := range pages {
		want = append(want, p.page)
	}
	if got := filesUnder(t, out); strings.Join(got, " ") != strings.Join(want, " ") {
		t.Fatalf("generated files: got %v, want %v", got, want)
	}

	rendered := map[string]string{}
	for _, p := range pages {
		data, err := os.ReadFile(filepath.Join(out, p.page))
		if err != nil {
			t.Fatal(err)
		}
		page := string(data)
		rendered[p.page] = page
		// The title is the page's first request, straight after the converter's preamble.
		if !strings.HasPrefix(page, ".nh\n"+p.title+"\n.SH NAME\n") {
			t.Errorf("%s: does not start with the title line and NAME section; starts %q", p.page, firstLines(page, 3))
		}
		// Every definition in the source is one tagged paragraph in the page.
		source, err := os.ReadFile(filepath.Join(sourceDir, p.source))
		if err != nil {
			t.Fatal(err)
		}
		definitions := strings.Count(string(source), "\n:   ")
		if definitions == 0 {
			t.Fatalf("%s has no definitions; the count check would prove nothing", p.source)
		}
		if tagged := strings.Count(page, "\n.TP\n"); tagged != definitions {
			t.Errorf("%s: %d tagged paragraphs, source has %d definitions", p.page, tagged, definitions)
		}
	}

	// Values keep their markup: the key bold, the value italic, underscores intact.
	backend := rendered["man5/heimdall-server-backend.env.5"]
	for _, entry := range []string{
		`\fBADMIN_EMAIL\fP=\fIadmin@heimdall.local\fP`,
		`\fBOKTA_ISSUER_URL\fP=\fI(auto-discovered from OKTA_DOMAIN)\fP`,
		`\fBOKTA_AUTHORIZATION_URL\fP=\fI(auto-discovered from OKTA_DOMAIN)\fP`,
		`\fBOKTA_TOKEN_URL\fP=\fI(auto-discovered from OKTA_DOMAIN)\fP`,
		`\fBOKTA_USER_INFO_URL\fP=\fI(auto-discovered from OKTA_DOMAIN)\fP`,
	} {
		if !strings.Contains(backend, entry) {
			t.Errorf("backend.env page: %q missing", entry)
		}
	}
}

func firstLines(text string, n int) string {
	lines := strings.SplitN(text, "\n", n+1)
	if len(lines) > n {
		lines = lines[:n]
	}
	return strings.Join(lines, "\n")
}

const goodBody = "\n## NAME\n\npage - an example\n"

func write(t *testing.T, dir, name, content string) {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0644); err != nil {
		t.Fatal(err)
	}
}

func TestGenerateSectionPagesConvertsOnlySources(t *testing.T) {
	src := t.TempDir()
	write(t, src, "page.5.md", "# PAGE 5 \"a\" \"b\"\n"+goodBody)
	write(t, src, "crlf.8.md", "# CRLF 8 \"a\" \"b\"\r\n\r\n## NAME\r\n\r\ncrlf - windows line endings\r\n")
	write(t, src, "notes.txt", "not a source\n")
	write(t, src, "sub/nested.5.md", "# NESTED 5 \"a\" \"b\"\n"+goodBody)
	out := t.TempDir()
	if err := generateSectionPages(src, out); err != nil {
		t.Fatal(err)
	}
	if got := filesUnder(t, out); strings.Join(got, " ") != "man5/page.5 man8/crlf.8" {
		t.Fatalf("generated files: got %v", got)
	}
	data, err := os.ReadFile(filepath.Join(out, "man8/crlf.8"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(string(data), ".nh\n.TH CRLF 8 \"2026-09-22\" \"a\" \"b\"\n") {
		t.Errorf("crlf.8: title line wrong; starts %q", firstLines(string(data), 2))
	}
}

func TestGenerateSectionPagesRejectsBadSources(t *testing.T) {
	good := "# PAGE 5 \"a\" \"b\"\n" + goodBody
	cases := []struct{ file, content, want string }{
		{"no-section.md", "# NO-SECTION 5 \"a\" \"b\"\n" + goodBody, "must be named"},
		{"page.0.md", "# PAGE 0 \"a\" \"b\"\n" + goodBody, "must be named"},
		{"page.10.md", "# PAGE 10 \"a\" \"b\"\n" + goodBody, "must be named"},
		{"page.x.md", "# PAGE x \"a\" \"b\"\n" + goodBody, "must be named"},
		{".hidden.5.md", "# .HIDDEN 5 \"a\" \"b\"\n" + goodBody, "must be named"},
		{"Page.5.md", good, "must be named"},
		{"pa ge.5.md", good, "must be named"},
		{"page.1.md", "# PAGE 1 \"a\" \"b\"\n" + goodBody, "section 1"},
		{"page.5.md", "# OTHER 5 \"a\" \"b\"\n" + goodBody, "the title line must be"},
		{"page.5.md", "# PAGE 8 \"a\" \"b\"\n" + goodBody, "the title line must be"},
		{"page.5.md", "# page 5 \"a\" \"b\"\n" + goodBody, "the title line must be"},
		{"page.5.md", "# PAGE \"a\" \"b\"\n" + goodBody, "the title line must be"},
		{"page.5.md", "# PAGE 5 \"Dec 2026\" \"a\" \"b\"\n" + goodBody, "the title line must be"},
		{"page.5.md", "# PAGE 5 \"a\"\n" + goodBody, "the title line must be"},
		{"page.5.md", "# PAGE 5 \" \" \"b\"\n" + goodBody, "the title line must be"},
		{"page.5.md", "## NAME\n\npage - x\n", "the title line must be"},
		{"page.5.md", "# PAGE 5 \"a\" \"b\"\n", "no content"},
		{"page.5.md", "# PAGE 5 \"a\" \"b\"\n\n  \n", "no content"},
		{"page.5.md", "", "the title line must be"},
	}
	for _, c := range cases {
		src := t.TempDir()
		// A valid source beside the bad one: nothing may be written, whichever is read
		// first. "0-good" sorts before every bad name here except ".hidden.5.md".
		write(t, src, "0-good.8.md", "# 0-GOOD 8 \"a\" \"b\"\n"+goodBody)
		write(t, src, c.file, c.content)
		out := t.TempDir()
		err := generateSectionPages(src, out)
		label := c.file + " with " + firstLines(c.content, 1)
		if err == nil {
			t.Errorf("%s: accepted", label)
			continue
		}
		if !strings.Contains(err.Error(), c.file) || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: error should name the file and say %q: %v", label, c.want, err)
		}
		if got := filesUnder(t, out); len(got) != 0 {
			t.Errorf("%s: wrote %v before failing", label, got)
		}
	}
}

func TestGenerateSectionPagesRejectsDirectoryWithoutSources(t *testing.T) {
	empty := t.TempDir()
	write(t, empty, "notes.txt", "not a source\n")
	if err := generateSectionPages(empty, t.TempDir()); err == nil || !strings.Contains(err.Error(), "no manual page sources") {
		t.Errorf("directory without sources: %v", err)
	}
	if err := generateSectionPages(filepath.Join(empty, "missing"), t.TempDir()); err == nil {
		t.Error("missing directory: accepted")
	}
}

func TestRun(t *testing.T) {
	// Paths inside a temporary directory: if the argument check ever stops working,
	// whatever gets written must not land in the source tree.
	scratch := t.TempDir()
	in := func(name string) string { return filepath.Join(scratch, name) }
	for _, args := range [][]string{{}, {in("a"), in("b")}, {in("a"), in("b"), in("c"), in("d")}} {
		if err := run(args); !errors.Is(err, errUsage) || !strings.Contains(err.Error(), "Usage: gen-manpages") {
			t.Errorf("run(%v): want the usage error, got %v", args, err)
		}
	}

	man1 := t.TempDir()
	if err := run([]string{man1}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(man1, "heimdall-ctl.1")); err != nil {
		t.Errorf("one argument: %v", err)
	}

	// A bad source must leave nothing behind, the section 1 pages included: the
	// packaging build calls this form, and a half-written tree would be installed.
	bad := t.TempDir()
	write(t, bad, "a-good.8.md", "# A-GOOD 8 \"a\" \"b\"\n"+goodBody)
	write(t, bad, "page.5.md", "# OTHER 5 \"a\" \"b\"\n"+goodBody)
	for _, src := range []string{bad, t.TempDir(), filepath.Join(bad, "missing")} {
		failed := t.TempDir()
		err := run([]string{filepath.Join(failed, "man1"), src, failed})
		if err == nil {
			t.Errorf("run with sources %s: accepted", src)
		}
		if got := filesUnder(t, failed); len(got) != 0 {
			t.Errorf("run with sources %s: wrote %d files before failing, first %s", src, len(got), got[0])
		}
	}

	root := t.TempDir()
	if err := run([]string{filepath.Join(root, "man1"), sourceDir, root}); err != nil {
		t.Fatal(err)
	}
	for _, page := range []string{"man1/heimdall-ctl.1", "man5/heimdall-server-backend.env.5", "man5/heimdall-server-sysconfig.5", "man8/heimdall-server.8"} {
		if _, err := os.Stat(filepath.Join(root, page)); err != nil {
			t.Errorf("three arguments: %v", err)
		}
	}
}
