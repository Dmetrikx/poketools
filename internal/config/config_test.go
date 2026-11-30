package config

import "testing"

func TestLoad_DevSettings(t *testing.T) {
	const user, catalog = "dev@poketools.local", "web/src/game/catalog"
	tests := []struct {
		name, env, user, catalog string
		wantUser, wantCatalog    string
	}{
		{"off by default", "", "", "", "", ""},
		{"default env", "", user, catalog, user, catalog},
		{"development", "development", user, catalog, user, catalog},
		{"production", "production", user, catalog, "", ""},
		{"other env", "staging", user, catalog, "", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("ENV", tt.env)
			t.Setenv("DEV_USER", tt.user)
			t.Setenv("DEV_CATALOG", tt.catalog)
			cfg := Load()
			if cfg.DevUser != tt.wantUser || cfg.DevCatalog != tt.wantCatalog {
				t.Errorf("DevUser = %q, DevCatalog = %q, want %q, %q",
					cfg.DevUser, cfg.DevCatalog, tt.wantUser, tt.wantCatalog)
			}
		})
	}
}
