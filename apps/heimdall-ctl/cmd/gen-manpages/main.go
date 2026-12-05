package main

import (
	"bytes"
	"errors"
	"fmt"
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

func generate(dir string) error {
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	root := cmd.NewRootCmd()
	root.DisableAutoGenTag = true
	return doc.GenManTree(root, &doc.GenManHeader{
		Section: "1", Date: &pageDate,
		Source: "Heimdall", Manual: "Heimdall administration",
	}, dir)
}

// sectionSource matches a manual page source named NAME.SECTION.md: a lower-case
// page name that starts with a letter or digit, and a section from 1 to 9.
var sectionSource = regexp.MustCompile(`^([a-z0-9][a-z0-9._-]*)\.([1-9])\.md$`)

// sectionTitle matches a source's title line: the page name in upper case, the
// section, then the source and manual names. It carries no date; the generator
// supplies pageDate so every page agrees.
var sectionTitle = regexp.MustCompile(`^# (\S+) ([1-9]) ("[^"\s][^"]*" "[^"\s][^"]*")$`)

// sectionPage is one converted manual page and where it goes.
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
		dated := fmt.Sprintf("# %s %s %q %s\n", fields[1], fields[2], pageDate.Format("2006-01-02"), fields[3])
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

// writeSectionPages writes pages that prepareSectionPages has checked.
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

// errUsage reports a wrong number of arguments.
var errUsage = errors.New(usage)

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
		fmt.Fprintln(os.Stderr, err)
		if errors.Is(err, errUsage) {
			os.Exit(64)
		}
		os.Exit(1)
	}
}
