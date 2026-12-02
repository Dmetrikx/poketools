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

	// DevUser is the email of the account every visitor is logged in as.
	// Only `make dev` sets it. Load clears it outside development, but ENV
	// defaults to development, so never give it a default value.
	DevUser string
}

func Load() *Config {
	cfg := &Config{
		Port:         getEnv("PORT", "8080"),
		DatabasePath: getEnv("DATABASE_PATH", "poketools.db"),
		Env:          getEnv("ENV", "development"),
		AllowSignup:  getEnv("ALLOW_SIGNUP", "true") != "false",
		DevUser:      getEnv("DEV_USER", ""),
	}
	if !cfg.IsDevelopment() {
		cfg.DevUser = ""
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
