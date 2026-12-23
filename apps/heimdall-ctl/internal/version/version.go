package version

// The Makefile sets these from the root VERSION and source revision with -ldflags.
// Plain go build and go run use the development defaults.
var (
	Version = "dev"
	Commit  = "none"
	Date    = "unknown"
)
