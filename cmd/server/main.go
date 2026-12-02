package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/dariomendez/poketools/internal/api"
	"github.com/dariomendez/poketools/internal/auth"
	"github.com/dariomendez/poketools/internal/card"
	"github.com/dariomendez/poketools/internal/config"
	"github.com/dariomendez/poketools/internal/deck"
	"github.com/dariomendez/poketools/internal/repository"
	sqlitedb "github.com/dariomendez/poketools/internal/repository/sqlite"
	"github.com/dariomendez/poketools/internal/sampledecks"
	"github.com/dariomendez/poketools/internal/server"
	"github.com/dariomendez/poketools/internal/version"
	"github.com/dariomendez/poketools/pkg/tcgdex"
)

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
		Level: slog.LevelDebug,
	}))
	slog.SetDefault(logger)

	cfg := config.Load()

	// `poketools wipe-users` deletes every account and exits (see wipe.go).
	// It runs before the Google check, which would refuse in production.
	if len(os.Args) > 1 && os.Args[1] == "wipe-users" {
		if err := runWipeUsers(cfg.DatabasePath); err != nil {
			slog.Error("wipe users", "err", err)
			os.Exit(1)
		}
		return
	}

	slog.Info("starting poketools", "version", version.String(), "env", cfg.Env)

	// ── Database ─────────────────────────────────────────────────────────────
	db, err := repository.Open(cfg.DatabasePath)
	if err != nil {
		slog.Error("failed to open database", "err", err)
		os.Exit(1)
	}
	defer db.Close()

	if err := repository.Migrate(db, logger); err != nil {
		slog.Error("failed to run migrations", "err", err)
		os.Exit(1)
	}

	// ── Repositories & Services ───────────────────────────────────────────────
	authSvc := auth.NewService(sqlitedb.NewUserRepository(db))
	// Google is the only way to sign in, so outside development it must be
	// configured: without it the server refuses to start, and a deploy
	// missing the secrets fails its health check instead of going live with
	// nobody able to log in.
	var google api.GoogleOAuth
	switch {
	case cfg.GoogleConfigured():
		google = auth.NewGoogle(cfg.GoogleClientID, cfg.GoogleClientSecret, cfg.PublicURL)
		slog.Info("google sign-in", "callback", cfg.PublicURL+auth.GoogleCallbackPath)
	case cfg.IsDevelopment():
		slog.Warn("google sign-in is off: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are unset")
	default:
		slog.Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required outside development")
		os.Exit(1)
	}
	authHandler := api.NewAuthHandler(authSvc, google, cfg.AllowSignup, cfg.IsDevelopment())

	tcgdexClient := tcgdex.New()
	cardSvc := card.NewService(tcgdexClient)
	cardHandler := api.NewCardHandler(cardSvc)

	// Imports resolve each entry's TCGdex card through the card service.
	deckRepo := sqlitedb.NewDeckRepository(db)
	deckSvc := deck.NewService(deckRepo, cardSvc)
	deckHandler := api.NewDeckHandler(deckSvc)

	// Every new account starts with the sample decks.
	authHandler.OnSignup(func(ctx context.Context, u *auth.User) {
		seedSamples(ctx, deckSvc, u)
	})

	// ── Development auto-login ────────────────────────────────────────────────
	// DevUser is always empty outside development (config.Load).
	if cfg.DevUser != "" {
		devUser, err := authSvc.EnsureUser(context.Background(), cfg.DevUser)
		if err != nil {
			slog.Error("failed to set up dev user", "email", cfg.DevUser, "err", err)
			os.Exit(1)
		}
		authHandler.SetDevUser(devUser)
		slog.Warn("auto-login is on: visitors are logged in as the dev user", "email", devUser.Email)
		// The dev user is never signed up, so it gets them here: on any start
		// where it has no decks.
		seedSamples(context.Background(), deckSvc, devUser)
	}

	// ── HTTP Server ───────────────────────────────────────────────────────────
	router := server.NewRouter(authSvc, authHandler, deckHandler, cardHandler)
	srv := server.New(":"+cfg.Port, router)

	// ── Background jobs ───────────────────────────────────────────────────────
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go cleanupSessions(ctx, authSvc)

	// Graceful shutdown on SIGINT / SIGTERM
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)

	go func() {
		if err := srv.Start(); err != nil {
			slog.Error("server error", "err", err)
			os.Exit(1)
		}
	}()

	<-quit
	cancel()
	if err := srv.Shutdown(context.Background()); err != nil {
		slog.Error("shutdown error", "err", err)
	}
}

// seedSamples gives the user the sample decks if they have none. A failure is
// only logged: the account works without them.
func seedSamples(ctx context.Context, svc *deck.Service, u *auth.User) {
	n, err := sampledecks.Seed(ctx, svc, u.ID)
	if err != nil {
		slog.Error("failed to add sample decks", "user", u.ID, "added", n, "err", err)
	} else if n > 0 {
		slog.Info("added sample decks", "user", u.ID, "count", n)
	}
}

// cleanupSessions deletes expired sessions at startup and then hourly.
// Authenticate already rejects them; this only stops the table growing.
func cleanupSessions(ctx context.Context, svc *auth.Service) {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		if n, err := svc.DeleteExpiredSessions(ctx); err != nil {
			slog.Error("delete expired sessions", "err", err)
		} else if n > 0 {
			slog.Info("deleted expired sessions", "count", n)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
