package main

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	"github.com/dariomendez/poketools/internal/repository"
)

func TestWipeUsers_DeletesEverythingTheyOwn(t *testing.T) {
	path := filepath.Join(t.TempDir(), "wipe.db")
	db, err := repository.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := repository.Migrate(db, slog.New(slog.NewTextHandler(io.Discard, nil))); err != nil {
		t.Fatal(err)
	}

	for _, u := range []string{"a", "b"} {
		for _, q := range []string{
			`INSERT INTO users (id, email, created_at) VALUES ('` + u + `', '` + u + `@x.test', 0)`,
			`INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES ('s` + u + `', '` + u + `', 0, 1)`,
			`INSERT INTO decks (id, user_id, name, created_at, updated_at) VALUES ('d` + u + `', '` + u + `', 'Deck', 0, 0)`,
			`INSERT INTO deck_entries (id, deck_id, card_id, name, set_code, number, section)
			 VALUES ('e` + u + `', 'd` + u + `', '', 'Pikachu', 'SVI', '1', 'pokemon')`,
			`INSERT INTO deck_covers (deck_id, slot, entry_id) VALUES ('d` + u + `', 0, 'e` + u + `')`,
		} {
			if _, err := db.Exec(q); err != nil {
				t.Fatalf("%s: %v", q, err)
			}
		}
	}

	n, err := wipeUsers(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Errorf("deleted %d users, want 2", n)
	}
	for _, table := range []string{"users", "sessions", "decks", "deck_entries", "deck_covers"} {
		var count int
		if err := db.QueryRow(`SELECT COUNT(*) FROM ` + table).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 0 {
			t.Errorf("%s has %d rows after the wipe, want 0", table, count)
		}
	}
}

func TestRunWipeUsers_MissingDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "missing.db")
	if err := runWipeUsers(path); err == nil {
		t.Fatal("want an error for a missing database")
	}
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the wipe created %s (stat: %v)", path, err)
	}
}
