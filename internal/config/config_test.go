package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoad_DevUser(t *testing.T) {
	const user = "dev@poketools.local"
	tests := []struct{ name, env, user, want string }{
		{"off by default", "", "", ""},
		{"default env", "", user, user},
		{"development", "development", user, user},
		{"production", "production", user, ""},
		{"other env", "staging", user, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("ENV", tt.env)
			t.Setenv("DEV_USER", tt.user)
			if got := Load().DevUser; got != tt.want {
				t.Errorf("DevUser = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestLoad_Google(t *testing.T) {
	t.Setenv("GOOGLE_CLIENT_ID", "id")
	t.Setenv("GOOGLE_CLIENT_SECRET", "")
	if Load().GoogleConfigured() {
		t.Error("configured without a secret")
	}
	t.Setenv("GOOGLE_CLIENT_SECRET", "secret")
	cfg := Load()
	if !cfg.GoogleConfigured() || cfg.PublicURL != "http://localhost:5173" {
		t.Errorf("config = %+v, want Google configured and the Vite URL", cfg)
	}
}

// inDir runs the test in a fresh directory holding a .env with the given
// contents (none if empty), with each key unset; t.Setenv restores them after.
func inDir(t *testing.T, dotenv string, keys ...string) {
	t.Helper()
	dir := t.TempDir()
	if dotenv != "" {
		if err := os.WriteFile(filepath.Join(dir, ".env"), []byte(dotenv), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	t.Chdir(dir)
	for _, k := range keys {
		t.Setenv(k, "")
		if err := os.Unsetenv(k); err != nil {
			t.Fatal(err)
		}
	}
}

func TestLoad_DotEnv(t *testing.T) {
	inDir(t, "# Google\nGOOGLE_CLIENT_ID=id\nGOOGLE_CLIENT_SECRET=\"a secret\"\n\nALLOW_SIGNUP=false\n",
		"GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "ALLOW_SIGNUP")
	cfg := Load()
	if cfg.GoogleClientID != "id" || cfg.GoogleClientSecret != "a secret" || cfg.AllowSignup {
		t.Errorf("config = %+v, want the .env's Google client and closed signups", cfg)
	}
}

func TestLoad_DotEnvLosesToTheEnvironment(t *testing.T) {
	inDir(t, "GOOGLE_CLIENT_ID=from-file\nGOOGLE_CLIENT_SECRET=from-file\n",
		"GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET")
	t.Setenv("GOOGLE_CLIENT_ID", "from-env")
	t.Setenv("GOOGLE_CLIENT_SECRET", "") // set but empty still wins
	cfg := Load()
	if cfg.GoogleClientID != "from-env" || cfg.GoogleClientSecret != "" {
		t.Errorf("client = %q / %q, want from-env and empty", cfg.GoogleClientID, cfg.GoogleClientSecret)
	}
}

func TestLoad_DotEnvNeverSetsDevUser(t *testing.T) {
	inDir(t, "DEV_USER=dev@poketools.local\n", "DEV_USER", "ENV")
	if got := Load().DevUser; got != "" {
		t.Errorf("DevUser = %q, want it ignored in .env", got)
	}
	if _, set := os.LookupEnv("DEV_USER"); set {
		t.Error("DEV_USER was set from .env")
	}
}

func TestLoad_DotEnvMissingOrBroken(t *testing.T) {
	for name, dotenv := range map[string]string{"missing": "", "broken": "GOOGLE_CLIENT_ID='unterminated\n"} {
		t.Run(name, func(t *testing.T) {
			inDir(t, dotenv, "GOOGLE_CLIENT_ID", "PORT")
			cfg := Load()
			if cfg.GoogleClientID != "" || cfg.Port != "8080" {
				t.Errorf("config = %+v, want the defaults", cfg)
			}
		})
	}
}
