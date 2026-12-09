package cmd

// Package cmd provides the heimdall-ctl commands.

import (
	"errors"
	"strings"
)

// IsUserAbort returns true if the error represents user cancellation (Esc/Ctrl+C).
func IsUserAbort(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	return strings.Contains(msg, "user aborted") ||
		strings.Contains(msg, "interrupted") ||
		strings.Contains(msg, "canceled")
}

// CLIError is a structured error with actionable guidance for the user.
// Pattern from gh CLI: Summary tells WHAT failed, Detail tells WHY,
// Suggestion tells HOW TO FIX.
type CLIError struct {
	Summary    string // what failed (shown after "Error:")
	Detail     string // why it failed (shown indented)
	Suggestion string // how to fix it (shown after "Fix:")
	Err        error  // wrapped underlying error
}

func (e *CLIError) Error() string {
	if e.Err != nil {
		return e.Summary + ": " + e.Err.Error()
	}
	return e.Summary
}

func (e *CLIError) Unwrap() error {
	return e.Err
}

// WrapError creates a CLIError wrapping an existing error with a summary
// and optional suggestion. Use empty suggestion when no fix is known.
func WrapError(err error, summary, suggestion string) error {
	return &CLIError{
		Summary:    summary,
		Detail:     err.Error(),
		Suggestion: suggestion,
		Err:        err,
	}
}

// FormatCLIError formats any error for display on stderr.
// CLIErrors get structured output with Summary/Detail/Suggestion.
// Regular errors get a simple "Error: message" line.
// When color is true, ANSI codes are applied directly (bypassing UseColor check).
func FormatCLIError(err error, color bool) string {
	// Setup joins the error of a failed step with the result of its
	// roll-back: the structured error is then inside the joined one.
	var cliErr *CLIError
	if !errors.As(err, &cliErr) {
		if color {
			return ansiDirect("31", "Error:") + " " + err.Error() + "\n"
		}
		return "Error: " + err.Error() + "\n"
	}

	var s string
	if color {
		s = ansiDirect("31", "Error:") + " " + cliErr.Summary + "\n"
	} else {
		s = "Error: " + cliErr.Summary + "\n"
	}

	if cliErr.Detail != "" {
		if color {
			s += "  " + ansiDirect("2", cliErr.Detail) + "\n"
		} else {
			s += "  " + cliErr.Detail + "\n"
		}
	}

	// The other errors of a joined error, each on its own line.
	// The text of one of them can have more than one line (a wrapped join):
	// every line is indented.
	for _, other := range errorsJoinedWith(err, cliErr) {
		for _, line := range strings.Split(other.Error(), "\n") {
			if color {
				s += "  " + ansiDirect("2", line) + "\n"
			} else {
				s += "  " + line + "\n"
			}
		}
	}

	if cliErr.Suggestion != "" {
		if color {
			s += ansiDirect("33", "Fix:") + " " + cliErr.Suggestion + "\n"
		} else {
			s += "Fix: " + cliErr.Suggestion + "\n"
		}
	}

	return s
}

// errorsJoinedWith gives every error that is beside the structured error in
// err: the other parts of each errors.Join on the way to it, at any depth,
// also when a join is inside a wrapped error, and each part of a part that
// is a join itself. For an error that is not joined it gives nothing.
func errorsJoinedWith(err error, shown *CLIError) []error {
	if err == nil || err == error(shown) {
		return nil
	}
	if joined, ok := err.(interface{ Unwrap() []error }); ok {
		var others []error
		for _, part := range joined.Unwrap() {
			others = append(others, errorsJoinedWith(part, shown)...)
		}
		return others
	}
	// A wrapped error with the structured error inside it is on the way to
	// it: its own text is the text of what it wraps.
	var inside *CLIError
	if wrapped, ok := err.(interface{ Unwrap() error }); ok && errors.As(err, &inside) && inside == shown {
		return errorsJoinedWith(wrapped.Unwrap(), shown)
	}
	return []error{err}
}

// ansiDirect applies ANSI codes without checking UseColor().
// Used by FormatCLIError which has its own color flag.
func ansiDirect(code, text string) string {
	return "\033[" + code + "m" + text + "\033[0m"
}
