package main

import (
	"context"
	"database/sql"
	"fmt"
	"os"

	"github.com/dariomendez/poketools/internal/repository"
	sqlitedb "github.com/dariomendez/poketools/internal/repository/sqlite"
)

// runWipeUsers is `poketools wipe-users`: it deletes every account in the
// database at path, and with them (ON DELETE CASCADE) every session, deck,
// entry and cover. `make wipe-prod-users` runs it on the Fly machine after
// asking for confirmation. Anyone who signs in afterwards gets a new account
// with the sample decks.
func runWipeUsers(path string) error {
	// Opening a missing file would create an empty database; a wrong path
	// should fail instead.
	if _, err := os.Stat(path); err != nil {
		return fmt.Errorf("database %s: %w", path, err)
	}
	// repository.Open turns foreign keys on, which the cascade needs.
	db, err := repository.Open(path)
	if err != nil {
		return err
	}
	defer db.Close()

	n, err := wipeUsers(context.Background(), db)
	if err != nil {
		return err
	}
	fmt.Printf("deleted %d users (and their sessions and decks) from %s\n", n, path)
	return nil
}

func wipeUsers(ctx context.Context, db *sql.DB) (int64, error) {
	n, err := sqlitedb.New(db).DeleteAllUsers(ctx)
	if err != nil {
		return 0, fmt.Errorf("delete users: %w", err)
	}
	return n, nil
}
