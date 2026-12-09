package main

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/mitre/heimdall2/apps/heimdall-ctl/internal/cmd"
	"github.com/spf13/cobra/doc"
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

// cobraPageNames lists the pages Cobra itself generates for the command tree, so
// the test below compares against the real set and not a number.
func cobraPageNames(t *testing.T) []string {
	t.Helper()
	dir := t.TempDir()
	root := cmd.NewRootCmd()
	root.DisableAutoGenTag = true
	if err := doc.GenManTree(root, &doc.GenManHeader{Section: "1"}, dir); err != nil {
		t.Fatal(err)
	}
	return filesUnder(t, dir)
}

// emptyTemp points the temporary directory at a fresh, empty one and returns a
// check that it is empty again: whatever generate stages must be cleaned up.
func emptyTemp(t *testing.T) func(when string) {
	t.Helper()
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	return func(when string) {
		t.Helper()
		entries, err := os.ReadDir(tmp)
		if err != nil {
			t.Fatal(err)
		}
		if len(entries) != 0 {
			t.Errorf("%s: %d entries left in the temporary directory, first %s", when, len(entries), entries[0].Name())
		}
	}
}

// Every section 1 page carries the same date, in the same YYYY-MM-DD form, as the
// section 5 and 8 pages. Cobra can only write "Sep 2026", which mandoc cannot parse.
func TestGenerateCommandPagesUseTheSharedDate(t *testing.T) {
	tempIsEmpty := emptyTemp(t)
	dir := t.TempDir()
	const other = ".TH \"OTHER\" \"1\" \"Sep 2026\" \"x\" \"y\"\n"
	write(t, dir, "other.1", other)
	if err := generate(dir); err != nil {
		t.Fatal(err)
	}
	tempIsEmpty("after a successful run")

	// A file this run did not generate is still there, exactly as it was.
	data, err := os.ReadFile(filepath.Join(dir, "other.1"))
	if err != nil || string(data) != other {
		t.Errorf("other.1 was removed or changed: %q, %v", data, err)
	}

	// Exactly Cobra's pages, plus that file, and nothing else.
	want := append(cobraPageNames(t), "other.1")
	sort.Strings(want)
	got := filesUnder(t, dir)
	if strings.Join(got, " ") != strings.Join(want, " ") {
		t.Fatalf("files in the target directory:\n got %v\nwant %v", got, want)
	}
	if len(got) < 10 {
		t.Fatalf("only %d pages; the command tree should give many more", len(got))
	}
	for _, name := range got {
		if name == "other.1" {
			continue
		}
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		title := strings.ToUpper(strings.TrimSuffix(name, ".1"))
		want := ".nh\n.TH \"" + title + "\" \"1\" \"2026-09-22\" \"Heimdall\" \"Heimdall administration\""
		// Cobra writes the hyphens between command words as "\-".
		header := firstLines(string(data), 2)
		if got := strings.ReplaceAll(header, `\-`, "-"); got != want {
			t.Errorf("%s: starts %q, want %q", name, got, want)
		}
		// The date itself, checked on the line as written: its hyphens are not escaped.
		if !strings.HasSuffix(header, ` "1" "2026-09-22" "Heimdall" "Heimdall administration"`) {
			t.Errorf("%s: the date field is not written verbatim: %q", name, header)
		}
	}
}

// A failed write reports the error, still cleans up what was staged, and has
// written the pages in name order: everything before the one that failed is
// there, nothing after it is.
func TestGenerateWritesInNameOrderAndCleansUpWhenAWriteFails(t *testing.T) {
	tempIsEmpty := emptyTemp(t)
	names := cobraPageNames(t)
	if len(names) < 5 {
		t.Fatalf("only %d pages; the test needs pages on both sides of the blocked one", len(names))
	}
	blocked := names[len(names)/2]
	dir := t.TempDir()
	// A directory where a page must go: the write to that name cannot succeed.
	if err := os.Mkdir(filepath.Join(dir, blocked), 0755); err != nil {
		t.Fatal(err)
	}
	err := generate(dir)
	if err == nil || !strings.Contains(err.Error(), blocked) {
		t.Errorf("want an error naming %s, got %v", blocked, err)
	}
	tempIsEmpty("after a failed write")
	for _, name := range names {
		info, err := os.Stat(filepath.Join(dir, name))
		switch {
		case name < blocked && (err != nil || !info.Mode().IsRegular()):
			t.Errorf("%s sorts before %s and should have been written: %v", name, blocked, err)
		case name > blocked && !errors.Is(err, os.ErrNotExist):
			t.Errorf("%s sorts after %s and should not have been written: %v", name, blocked, err)
		}
	}
}

// When staging cannot even start, generate reports it and creates nothing.
func TestGenerateReportsAStagingFailure(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "out")
	t.Setenv("TMPDIR", filepath.Join(t.TempDir(), "missing"))
	// The error is the missing temporary directory itself, not some other failure.
	if err := generate(dir); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("want the missing-temporary-directory error, got %v", err)
	}
	if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("generate created the target directory although staging failed: %v", err)
	}
}

// A temporary directory that cannot be removed is an error, joined with whatever
// else went wrong, and no pages are returned.
func TestStageCommandPagesReportsCleanupFailure(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can always remove the directory; the failure cannot be provoked")
	}
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	info, err := os.Stat(tmp)
	if err != nil {
		t.Fatal(err)
	}
	original := info.Mode().Perm()
	lock := func() {
		if err := os.Chmod(tmp, 0555); err != nil {
			t.Fatal(err)
		}
	}
	// Put back exactly the permissions the directory had.
	unlock := func() {
		if err := os.Chmod(tmp, original); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(unlock)
	page := ".nh\n.TH \"A\" \"1\" \"Sep 2026\" \"s\" \"m\"\n.SH NAME\n"

	// Everything else succeeds, the removal fails.
	pages, err := stageCommandPages(func(dir string) error {
		write(t, dir, "a.1", page)
		lock()
		return nil
	})
	unlock()
	if pages != nil || !errors.Is(err, fs.ErrPermission) {
		t.Errorf("cleanup failure alone: pages %v, err %v", pages, err)
	}

	// The generator fails and so does the removal: both errors are reported.
	failed := errors.New("generator failed")
	pages, err = stageCommandPages(func(dir string) error {
		lock()
		return failed
	})
	unlock()
	if pages != nil || !errors.Is(err, failed) || !errors.Is(err, fs.ErrPermission) {
		t.Errorf("generator and cleanup failure: pages %v, err %v", pages, err)
	}
}

func TestStageCommandPages(t *testing.T) {
	page := func(name string) string {
		return ".nh\n.TH \"" + name + "\" \"1\" \"Sep 2026\" \"s\" \"m\"\n.SH NAME\n"
	}
	tempIsEmpty := emptyTemp(t)

	// Pages come back sorted by name, each with its date rewritten.
	pages, err := stageCommandPages(func(dir string) error {
		write(t, dir, "b.1", page("B"))
		write(t, dir, "a.1", page("A"))
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(pages) != 2 || pages[0].name != "a.1" || pages[1].name != "b.1" {
		t.Fatalf("pages: %+v", pages)
	}
	if want := ".nh\n.TH \"A\" \"1\" \"2026-09-22\" \"s\" \"m\"\n.SH NAME\n"; string(pages[0].roff) != want {
		t.Errorf("a.1: got %q, want %q", pages[0].roff, want)
	}
	tempIsEmpty("after staging")

	// One page Cobra's rewrite does not fit: an error naming it, and no pages.
	pages, err = stageCommandPages(func(dir string) error {
		write(t, dir, "a.1", page("A"))
		write(t, dir, "bad.1", ".nh\n.SH NAME\n")
		return nil
	})
	if err == nil || !strings.Contains(err.Error(), "bad.1") || pages != nil {
		t.Errorf("bad page: pages %v, err %v", pages, err)
	}
	tempIsEmpty("after a page that cannot be rewritten")

	// A staged entry that cannot be read as a page (here a directory): an error
	// naming it, and no pages. A page must never be skipped silently.
	pages, err = stageCommandPages(func(dir string) error {
		write(t, dir, "a.1", page("A"))
		return os.Mkdir(filepath.Join(dir, "b.1"), 0755)
	})
	if err == nil || !strings.Contains(err.Error(), "b.1") || pages != nil {
		t.Errorf("unreadable page: pages %v, err %v", pages, err)
	}
	tempIsEmpty("after a page that cannot be read")

	// The generator itself failing: its error, and no pages.
	failed := errors.New("generator failed")
	pages, err = stageCommandPages(func(dir string) error {
		write(t, dir, "a.1", page("A"))
		return failed
	})
	if !errors.Is(err, failed) || pages != nil {
		t.Errorf("failing generator: pages %v, err %v", pages, err)
	}
	tempIsEmpty("after a failing generator")

	// No pages at all is an error, not an empty success.
	pages, err = stageCommandPages(func(string) error { return nil })
	if err == nil || !strings.Contains(err.Error(), "no section 1 pages") || pages != nil {
		t.Errorf("no pages: pages %v, err %v", pages, err)
	}
	tempIsEmpty("after a generator that wrote nothing")
}

func TestSetTitleDate(t *testing.T) {
	const title = `.TH "HEIMDALL-CTL" "1" "Sep 2026" "Heimdall" "Heimdall administration"`
	const dated = `.TH "HEIMDALL-CTL" "1" "2026-09-22" "Heimdall" "Heimdall administration"`
	good := []struct{ why, page, want string }{
		{"the same text in the body stays",
			".nh\n" + title + "\n.SH NAME\nreleased \"Sep 2026\"\n",
			".nh\n" + dated + "\n.SH NAME\nreleased \"Sep 2026\"\n"},
		{"a title line that ends the file", title, dated},
		{"a title line at the very start", title + "\n.SH NAME\n", dated + "\n.SH NAME\n"},
		{"a preamble longer than the title line",
			".\\\" " + strings.Repeat("x", 200) + "\n.nh\n.TH \"X\" \"1\" \"Sep 2026\"\n.SH NAME\n",
			".\\\" " + strings.Repeat("x", 200) + "\n.nh\n.TH \"X\" \"1\" \"2026-09-22\"\n.SH NAME\n"},
		{"the date as the last thing on the line",
			".nh\n.TH \"X\" \"1\" \"Sep 2026\"\nbody\n", ".nh\n.TH \"X\" \"1\" \"2026-09-22\"\nbody\n"},
		{"the same text again in a later field",
			".nh\n.TH \"X\" \"1\" \"Sep 2026\" \"Sep 2026\" \"m\"\n", ".nh\n.TH \"X\" \"1\" \"2026-09-22\" \"Sep 2026\" \"m\"\n"},
	}
	for _, c := range good {
		input := []byte(c.page)
		got, err := setTitleDate("page.1", input)
		if err != nil || string(got) != c.want {
			t.Errorf("%s: got %q, %v; want %q", c.why, got, err, c.want)
		}
		if string(input) != c.page {
			t.Errorf("%s: the input was modified", c.why)
		}
	}

	bad := []struct{ page, want string }{
		{".nh\n.SH NAME\n", "no .TH title line"},
		{"", "no .TH title line"},
		{".nh\nsee .TH \"X\" \"1\" \"Sep 2026\" \"a\" \"b\"\n", "no .TH title line"},
		{".nh\n.TH \"X\" \"1\" \"Oct 2026\" \"a\" \"b\"\n", "date field"},
		{".nh\n.TH \"X\" \"1\" \"Oct 2026\" \"Sep 2026\" \"b\"\n", "date field"},
		{".nh\n.TH \"X\" \"1\" \"a\" \"b\"\n.SH NAME\n\"Sep 2026\"\n", "date field"},
		{".nh\n.TH \"X\" \"1\" Sep 2026 \"a\" \"b\"\n", "not in the expected form"},
		{".nh\n.TH \"X\" \"1\" \"Sep 2026\"junk\n", "not in the expected form"},
		{".nh\n.TH \"X\" \"1\" \"Sep 2026\"\"a\"\n", "not in the expected form"},
		{".nh\n.TH \"X\" \"1\"\n", "not in the expected form"},
		{".nh\n.TH X 1 \"Sep 2026\"\n", "not in the expected form"},
	}
	for _, c := range bad {
		got, err := setTitleDate("page.1", []byte(c.page))
		if err == nil || got != nil || !strings.Contains(err.Error(), "page.1") || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%q: error should name the page and say %q: got %q, %v", c.page, c.want, got, err)
		}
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

// Checking the sources never writes, whatever order they are read in. This is what
// makes "nothing is written when any source is bad" hold for every file name,
// including one that sorts before every valid name.
func TestPrepareSectionPagesWritesNothing(t *testing.T) {
	// An output root that does not exist yet: checking must not create even that.
	out := filepath.Join(t.TempDir(), "out")
	pages, err := prepareSectionPages(sourceDir, out)
	if err != nil {
		t.Fatal(err)
	}
	if len(pages) != 3 {
		t.Errorf("prepared %d pages, want 3", len(pages))
	}
	if _, err := os.Stat(out); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("checking the sources created the output root: %v", err)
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
		// first. "0-good" sorts before every bad name here except ".hidden.5.md";
		// TestPrepareSectionPagesWritesNothing covers the rule for any order.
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
		if err := run(args); !errors.Is(err, errUsage) || err.Error() != "wrong number of arguments" {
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

// report writes an error for the person who ran the program, and gives the
// exit status: 64 (EX_USAGE) with the usage text for a wrong number of
// arguments, 1 for any other error.
func TestReport(t *testing.T) {
	var written bytes.Buffer
	if status := report(errUsage, &written); status != 64 {
		t.Errorf("report(errUsage): want status 64, got %d", status)
	}
	if want := "wrong number of arguments\n" + usage + "\n"; written.String() != want {
		t.Errorf("report(errUsage): want %q, got %q", want, written.String())
	}

	written.Reset()
	other := errors.New("a page cannot be read")
	if status := report(fmt.Errorf("staging: %w", other), &written); status != 1 {
		t.Errorf("report(other): want status 1, got %d", status)
	}
	if want := "staging: a page cannot be read\n"; written.String() != want {
		t.Errorf("report(other): want %q, got %q", want, written.String())
	}
}
