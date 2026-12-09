package main

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/cpuguy83/go-md2man/v2/md2man"
	"github.com/mitre/heimdall2/apps/heimdall-ctl/internal/cmd"
	"github.com/spf13/cobra/doc"
)

// pageDate is the one date printed on every manual page, in every section.
var pageDate = time.Date(2026, 9, 22, 0, 0, 0, 0, time.UTC)

// isoDate is pageDate in the form man-pages(7) asks for; mandoc warns on any other.
func isoDate() string { return pageDate.Format("2006-01-02") }

// titleLine matches the .TH line Cobra writes: the page title, the section and
// the date, each in double quotes, then either the end of the line or a space and
// the remaining fields. Nothing may be attached to the date's closing quote.
var titleLine = regexp.MustCompile(`^(\.TH "[^"]*" "[^"]*" )("[^"]*")((?: .*)?)$`)

// setTitleDate returns a copy of page with the date in its .TH title line changed
// from Cobra's form ("Sep 2026") to isoDate. Nothing else is changed. It is an
// error if the page has no line starting with .TH, if that line is not in the form
// Cobra writes, or if its third field is not Cobra's date: each means Cobra's
// output is no longer what this rewrite was written for, and guessing would print
// a wrong header.
func setTitleDate(name string, page []byte) ([]byte, error) {
	start := 0
	if !bytes.HasPrefix(page, []byte(".TH ")) {
		at := bytes.Index(page, []byte("\n.TH "))
		if at < 0 {
			return nil, fmt.Errorf("%s: generated page has no .TH title line", name)
		}
		start = at + 1
	}
	end := len(page)
	if newline := bytes.IndexByte(page[start:], '\n'); newline >= 0 {
		end = start + newline
	}
	fields := titleLine.FindSubmatch(page[start:end])
	if fields == nil {
		return nil, fmt.Errorf("%s: the title line is not in the expected form `.TH \"TITLE\" \"SECTION\" \"DATE\" ...`: %q",
			name, page[start:end])
	}
	cobraDate := `"` + pageDate.Format("Jan 2006") + `"`
	if string(fields[2]) != cobraDate {
		return nil, fmt.Errorf("%s: the title line's date field is %s, expected %s", name, fields[2], cobraDate)
	}
	out := make([]byte, 0, len(page)+len(isoDate()))
	out = append(out, page[:start]...)
	out = append(out, fields[1]...)
	out = append(out, `"`+isoDate()+`"`...)
	out = append(out, fields[3]...)
	return append(out, page[end:]...), nil
}

// manPage is one generated page: its file name and its roff text.
type manPage struct {
	name string
	roff []byte
}

// stageCommandPages runs build in a private temporary directory and returns the
// pages it wrote, sorted by name, each with its title date set by setTitleDate.
// The temporary directory is removed before returning, whatever happens, and a
// failure to remove it is reported. No page is returned unless every page is good.
func stageCommandPages(build func(dir string) error) (pages []manPage, err error) {
	staging, err := os.MkdirTemp("", "gen-manpages-")
	if err != nil {
		return nil, err
	}
	defer func() {
		if cleanup := os.RemoveAll(staging); cleanup != nil {
			pages, err = nil, errors.Join(err, cleanup)
		}
	}()
	if err := build(staging); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(staging) // sorted by name
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		roff, err := os.ReadFile(filepath.Join(staging, entry.Name()))
		if err != nil {
			return nil, err
		}
		if roff, err = setTitleDate(entry.Name(), roff); err != nil {
			return nil, err
		}
		pages = append(pages, manPage{name: entry.Name(), roff: roff})
	}
	if len(pages) == 0 {
		return nil, errors.New("no section 1 pages were generated")
	}
	return pages, nil
}

// generate writes the heimdall-ctl section 1 pages to dir.
//
// Cobra can only write the date as "Sep 2026". The pages are therefore generated
// into a temporary directory and given the same YYYY-MM-DD date as the section 5
// and 8 pages; only when every page is ready are they written to dir, in name
// order. Files already in dir that this run did not generate are never touched.
func generate(dir string) error {
	staged, err := stageCommandPages(func(staging string) error {
		root := cmd.NewRootCmd()
		root.DisableAutoGenTag = true
		return doc.GenManTree(root, &doc.GenManHeader{
			Section: "1", Date: &pageDate,
			Source: "Heimdall", Manual: "Heimdall administration",
		}, staging)
	})
	if err != nil {
		return err
	}
	pages := make([]sectionPage, 0, len(staged))
	for _, page := range staged {
		pages = append(pages, sectionPage{dir: dir, path: filepath.Join(dir, page.name), roff: page.roff})
	}
	return writeSectionPages(pages)
}

// sectionSource matches a manual page source named NAME.SECTION.md: a lower-case
// page name that starts with a letter or digit, and a section from 1 to 9.
var sectionSource = regexp.MustCompile(`^([a-z0-9][a-z0-9._-]*)\.([1-9])\.md$`)

// sectionTitle matches a source's title line: the page name in upper case, the
// section, then the source and manual names. It carries no date; the generator
// supplies pageDate so every page agrees.
var sectionTitle = regexp.MustCompile(`^# (\S+) ([1-9]) ("[^"\s][^"]*" "[^"\s][^"]*")$`)

// sectionPage is one finished manual page, of any section, and where it goes.
type sectionPage struct {
	dir, path string
	roff      []byte
}

// generateSectionPages converts every NAME.SECTION.md file in srcDir (go-md2man
// format) to manRoot/manSECTION/NAME.SECTION. Subdirectories and files that are
// not markdown are left alone.
//
// Every source is checked before anything is written, so a bad source leaves no
// partial output. It is an error when: the directory holds no source; a markdown
// file is not named NAME.SECTION.md; the section is 1 (those pages are generated
// from the command tree and a source would overwrite one); the title line is not
// NAME in upper case, the same SECTION, and the source and manual names; or the
// page has no content. Each of these would install a page where man cannot find
// it, or with the wrong header.
func generateSectionPages(srcDir, manRoot string) error {
	pages, err := prepareSectionPages(srcDir, manRoot)
	if err != nil {
		return err
	}
	return writeSectionPages(pages)
}

// prepareSectionPages checks and converts every source without writing anything.
func prepareSectionPages(srcDir, manRoot string) ([]sectionPage, error) {
	entries, err := os.ReadDir(srcDir)
	if err != nil {
		return nil, err
	}
	var pages []sectionPage
	for _, entry := range entries {
		file := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(file, ".md") {
			continue
		}
		match := sectionSource.FindStringSubmatch(file)
		if match == nil {
			return nil, fmt.Errorf("%s: a manual page source must be named NAME.SECTION.md, NAME in lower case, SECTION 2 to 9", file)
		}
		name, section := match[1], match[2]
		if section == "1" {
			return nil, fmt.Errorf("%s: section 1 pages are generated from the command tree and cannot have a source here", file)
		}
		source, err := os.ReadFile(filepath.Join(srcDir, file))
		if err != nil {
			return nil, err
		}
		source = bytes.ReplaceAll(source, []byte("\r\n"), []byte("\n"))
		title, body, _ := bytes.Cut(source, []byte("\n"))
		fields := sectionTitle.FindStringSubmatch(string(title))
		if fields == nil || fields[1] != strings.ToUpper(name) || fields[2] != section {
			return nil, fmt.Errorf("%s: the title line must be `# %s %s \"SOURCE\" \"MANUAL\"`, found %q",
				file, strings.ToUpper(name), section, string(title))
		}
		if len(bytes.TrimSpace(body)) == 0 {
			return nil, fmt.Errorf("%s: the page has no content after its title line", file)
		}
		// man-pages(7) asks for the date as YYYY-MM-DD; mandoc warns on any other form.
		dated := fmt.Sprintf("# %s %s %q %s\n", fields[1], fields[2], isoDate(), fields[3])
		dir := filepath.Join(manRoot, "man"+section)
		pages = append(pages, sectionPage{
			dir:  dir,
			path: filepath.Join(dir, name+"."+section),
			roff: md2man.Render(append([]byte(dated), body...)),
		})
	}
	if len(pages) == 0 {
		return nil, fmt.Errorf("%s: no manual page sources (NAME.SECTION.md) found", srcDir)
	}
	return pages, nil
}

// writeSectionPages writes pages that are already checked and converted, in the
// order given. It is the only place this program writes a page, for every section.
func writeSectionPages(pages []sectionPage) error {
	for _, page := range pages {
		if err := os.MkdirAll(page.dir, 0755); err != nil {
			return err
		}
		if err := os.WriteFile(page.path, page.roff, 0644); err != nil {
			return err
		}
	}
	return nil
}

const usage = `Usage: gen-manpages MAN1_DIRECTORY [SOURCE_DIRECTORY MAN_ROOT]

Writes the heimdall-ctl section 1 pages to MAN1_DIRECTORY. With SOURCE_DIRECTORY
and MAN_ROOT, also converts each NAME.SECTION.md source to MAN_ROOT/manSECTION.`

// errUsage reports a wrong number of arguments. main writes the usage text
// after it.
var errUsage = errors.New("wrong number of arguments")

// run generates the pages for the given command-line arguments (without the program name).
func run(args []string) error {
	if len(args) != 1 && len(args) != 3 {
		return errUsage
	}
	// Check the section sources before writing anything at all: a bad source must not
	// leave section 1 pages behind for the packaging build to pick up.
	var sections []sectionPage
	if len(args) == 3 {
		var err error
		if sections, err = prepareSectionPages(args[1], args[2]); err != nil {
			return err
		}
	}
	if err := generate(args[0]); err != nil {
		return err
	}
	return writeSectionPages(sections)
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		os.Exit(report(err, os.Stderr))
	}
}

// report writes err for the person who ran the program and gives the exit
// status: 64 (EX_USAGE) with the usage text for a wrong number of arguments,
// 1 for any other error.
func report(err error, stderr io.Writer) int {
	_, _ = fmt.Fprintln(stderr, err)
	if errors.Is(err, errUsage) {
		_, _ = fmt.Fprintln(stderr, usage)
		return 64
	}
	return 1
}
