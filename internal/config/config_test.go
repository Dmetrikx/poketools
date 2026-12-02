package config

import "testing"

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
