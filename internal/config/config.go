package config

import (
	"os"
)

type Config struct {
	Port         string
	DatabasePath string
	Env          string
	// AllowSignup gates POST /api/auth/signup. Set ALLOW_SIGNUP=false to
	// close registration without a code change.
	AllowSignup bool

	// DevUser is the email of the account every visitor is logged in as, and
	// DevCatalog the card catalog directory its sample decks are read from.
	// Only `make dev` sets them. Load clears both outside development, but
	// ENV defaults to development, so never give them a default value.
	DevUser    string
	DevCatalog string
}

func Load() *Config {
	cfg := &Config{
		Port:         getEnv("PORT", "8080"),
		DatabasePath: getEnv("DATABASE_PATH", "poketools.db"),
		Env:          getEnv("ENV", "development"),
		AllowSignup:  getEnv("ALLOW_SIGNUP", "true") != "false",
		DevUser:      getEnv("DEV_USER", ""),
		DevCatalog:   getEnv("DEV_CATALOG", ""),
	}
	if !cfg.IsDevelopment() {
		cfg.DevUser, cfg.DevCatalog = "", ""
	}
	return cfg
}

func (c *Config) IsDevelopment() bool {
	return c.Env == "development"
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
