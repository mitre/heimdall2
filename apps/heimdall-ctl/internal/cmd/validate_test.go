package cmd

import (
	"bytes"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newTestValidateRunner() *ValidateRunner {
	return &ValidateRunner{
		Env: &FakeEnvManager{
			Env: map[string]string{
				"DATABASE_PASSWORD": "secret123",
				"JWT_SECRET":        "jwt-secret-value",
				"DATABASE_HOST":     "localhost",
				"DATABASE_PORT":     "5432",
				"DATABASE_USERNAME": "postgres",
				"DATABASE_NAME":     "heimdall-server-production",
				"PORT":              "3000",
			},
		},
		FS: NewFakeFileSystem(),
		DB: &FakeDBConnector{},
	}
}

func runValidate(r *ValidateRunner, args ...string) (string, error) {
	buf := new(bytes.Buffer)
	r.Out = buf
	cmd := NewValidateCmd(r)
	cmd.SetOut(buf)
	cmd.SetArgs(args)
	err := cmd.Execute()
	return buf.String(), err
}

func TestValidate_AllGood(t *testing.T) {
	r := newTestValidateRunner()
	out, err := runValidate(r)
	assert.NoError(t, err)
	assert.Contains(t, out, "Configuration valid")
}

func TestValidate_MissingDatabasePassword(t *testing.T) {
	r := newTestValidateRunner()
	delete(r.Env.(*FakeEnvManager).Env, "DATABASE_PASSWORD")
	_, err := runValidate(r)
	assert.Error(t, err)
	assert.Contains(t, err.Error(), "DATABASE_PASSWORD")
}

func TestValidate_MissingJWTSecret(t *testing.T) {
	r := newTestValidateRunner()
	delete(r.Env.(*FakeEnvManager).Env, "JWT_SECRET")
	_, err := runValidate(r)
	assert.Error(t, err)
	assert.Contains(t, err.Error(), "JWT_SECRET")
}

func TestValidate_EmptyRequiredVar(t *testing.T) {
	r := newTestValidateRunner()
	r.Env.(*FakeEnvManager).Env["DATABASE_PASSWORD"] = ""
	_, err := runValidate(r)
	assert.Error(t, err)
	assert.Contains(t, err.Error(), "DATABASE_PASSWORD")
}

func TestValidate_DBUnreachable(t *testing.T) {
	r := newTestValidateRunner()
	r.DB.(*FakeDBConnector).ConnErr = assert.AnError
	_, err := runValidate(r)
	assert.Error(t, err)
	assert.Contains(t, err.Error(), "database")
}

func TestValidate_SkipDB(t *testing.T) {
	r := newTestValidateRunner()
	r.DB.(*FakeDBConnector).ConnErr = assert.AnError
	out, err := runValidate(r, "--skip-db")
	assert.NoError(t, err)
	assert.Contains(t, out, "Configuration valid")
}

// The check before a start of the service: a SESSION_SECRET that the backend
// refuses is found here, with a message that has no part of the value.
func TestValidate_ShortSessionSecret(t *testing.T) {
	r := newTestValidateRunner()
	r.Env.(*FakeEnvManager).Env["SESSION_SECRET"] = "a-short-secret"

	_, err := runValidate(r)

	require.Error(t, err)
	assert.Contains(t, err.Error(), "SESSION_SECRET must be at least 32 bytes long")
	assert.NotContains(t, err.Error(), "a-short-secret")
	// Setup keeps a value that is there, so the way out is another command.
	var cliErr *CLIError
	require.ErrorAs(t, err, &cliErr)
	assert.Equal(t, sessionSecretFix, cliErr.Suggestion)
	// A command with the new secret as its argument would put the secret in
	// the process list and in the history of the shell.
	assert.NotContains(t, sessionSecretFix, "config set")
	assert.Contains(t, sessionSecretFix, "openssl rand -hex 64")
}

func TestValidate_NoSessionSecretIsValid(t *testing.T) {
	r := newTestValidateRunner()
	delete(r.Env.(*FakeEnvManager).Env, "SESSION_SECRET")

	out, err := runValidate(r)

	assert.NoError(t, err)
	assert.Contains(t, out, "Configuration valid")
}
