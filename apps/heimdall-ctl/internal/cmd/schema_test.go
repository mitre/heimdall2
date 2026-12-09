package cmd

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestValidateValue_BoolInvalid(t *testing.T) {
	err := ValidateValue("LDAP_ENABLED", "maybe")
	assert.Error(t, err)
	assert.Contains(t, err.Error(), "true")
}

func TestValidateValue_UnknownKey(t *testing.T) {
	err := ValidateValue("TOTALLY_UNKNOWN_KEY", "value")
	assert.NoError(t, err)
}

// The backend does not start with a SESSION_SECRET shorter than 32 bytes, so
// the tool does not write one. An empty value is permitted: the backend then
// makes a key for each process and writes a warning.
func TestValidateValue_SessionSecret(t *testing.T) {
	for _, tc := range []struct {
		name, value string
		valid       bool
	}{
		{"32 bytes", "0123456789abcdef0123456789abcdef", true},
		{"64 random bytes in hex", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", true},
		{"empty", "", true},
		{"only spaces", "      ", true},
		{"31 bytes", "0123456789abcdef0123456789abcde", false},
		{"one byte", "x", false},
		{"31 bytes between spaces", "  0123456789abcdef0123456789abcde  ", false},
		{"16 characters of two bytes each", "éééééééééééééééé", true},
		{"15 characters of two bytes each", "ééééééééééééééé", false},
		// The backend takes the spaces at the ends away as JavaScript does: a
		// byte order mark is a space there, and the next-line character is not.
		{"29 bytes and a byte order mark at the end", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaa\uFEFF", false},
		{"a byte order mark and 32 bytes", "\uFEFF0123456789abcdef0123456789abcdef", true},
		{"31 bytes and a next-line character at the end", "0123456789abcdef0123456789abcde\u0085", true},
		{"30 bytes between two no-break spaces", "\u00a00123456789abcdef0123456789abcd\u00a0", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateValue("SESSION_SECRET", tc.value)
			if tc.valid {
				assert.NoError(t, err)
				return
			}
			assert.EqualError(t, err, "SESSION_SECRET must be at least 32 bytes long (64 random bytes in hex are 128 characters)")
		})
	}
}
