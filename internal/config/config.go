package config

import (
	"os"
)

type Config struct {
	Port         string
	DatabasePath string
	Env          string
	// AllowSignup lets a Google sign-in create an account. Set
	// ALLOW_SIGNUP=false to close registration without a code change;
	// existing accounts can still sign in.
	AllowSignup bool

	// PublicURL is where the site is served; Google sends the browser back
	// to {PublicURL}/api/auth/google/callback.
	PublicURL string
	// The Google OAuth client. Required outside development (main refuses
	// to start without them); set them with `fly secrets set`.
	GoogleClientID     string
	GoogleClientSecret string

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

		PublicURL:          getEnv("PUBLIC_URL", "http://localhost:5173"),
		GoogleClientID:     getEnv("GOOGLE_CLIENT_ID", ""),
		GoogleClientSecret: getEnv("GOOGLE_CLIENT_SECRET", ""),
	}
	if !cfg.IsDevelopment() {
		cfg.DevUser = ""
	}
	return cfg
}

func (c *Config) IsDevelopment() bool {
	return c.Env == "development"
}

// GoogleConfigured reports whether Google sign-in can be offered.
func (c *Config) GoogleConfigured() bool {
	return c.GoogleClientID != "" && c.GoogleClientSecret != ""
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
