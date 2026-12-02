package config

import (
	"errors"
	"io/fs"
	"log/slog"
	"os"

	"github.com/joho/godotenv"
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

// Load reads the configuration from the environment, after filling in unset
// variables from a git-ignored .env file in the working directory, if there
// is one (see loadDotEnv).
func Load() *Config {
	loadDotEnv(".env")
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

// loadDotEnv sets each variable in the file at path that isn't already in the
// environment, so the shell, make, Fly and tests always win, even with an
// empty value (`DEV_USER= make dev`). It's for local development: the Docker
// image never contains a .env. A missing file is fine; an unreadable one is
// ignored with a warning.
//
// DEV_USER is never read from the file: only `make dev-backend` may set it,
// or a plain ./bin/poketools would log every visitor in.
func loadDotEnv(path string) {
	vars, err := godotenv.Read(path)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err != nil {
		slog.Warn("ignoring "+path, "err", err)
		return
	}
	for k, v := range vars {
		if k == "DEV_USER" {
			continue
		}
		if _, set := os.LookupEnv(k); !set {
			_ = os.Setenv(k, v)
		}
	}
}
