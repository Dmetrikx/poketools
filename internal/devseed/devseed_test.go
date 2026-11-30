package devseed

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/dariomendez/poketools/internal/auth"
	"github.com/dariomendez/poketools/internal/deck"
	"github.com/dariomendez/poketools/internal/repository"
	sqlitedb "github.com/dariomendez/poketools/internal/repository/sqlite"
)

const catalogDir = "../../web/src/game/catalog"

// offlineResolver fails the test if seeding looks a card up.
type offlineResolver struct{ t *testing.T }

func (r offlineResolver) Resolve(_ context.Context, setCode, number, _ string) (string, error) {
	r.t.Errorf("unexpected lookup of %s %s", setCode, number)
	return "", nil
}

// newTestService returns a deck service over a fresh database, and a user ID.
func newTestService(t *testing.T) (*deck.Service, string) {
	t.Helper()
	db, err := repository.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	if err := repository.Migrate(db, nil); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	u, err := auth.NewService(sqlitedb.NewUserRepository(db)).
		EnsureUser(context.Background(), "dev@poketools.local")
	if err != nil {
		t.Fatalf("EnsureUser: %v", err)
	}
	return deck.NewService(sqlitedb.NewDeckRepository(db), offlineResolver{t}), u.ID
}

func TestSeed(t *testing.T) {
	svc, userID := newTestService(t)
	ctx := context.Background()

	if n, err := Seed(ctx, svc, userID, catalogDir); err != nil || n != 36 {
		t.Fatalf("Seed = %d, %v, want 36 decks", n, err)
	}
	decks, err := svc.List(ctx, userID)
	if err != nil || len(decks) != 36 {
		t.Fatalf("List = %d decks, %v, want 36", len(decks), err)
	}
	for _, listed := range decks {
		d, err := svc.Get(ctx, userID, listed.ID)
		if err != nil {
			t.Fatalf("Get %s: %v", listed.Name, err)
		}
		if n := d.TotalCards(); n != 60 {
			t.Errorf("%s has %d cards, want 60", d.Name, n)
		}
		if len(d.Covers) != deck.MaxCovers {
			t.Errorf("%s has %d covers, want %d", d.Name, len(d.Covers), deck.MaxCovers)
		}
		for _, c := range d.Covers {
			if c.Section != deck.SectionPokemon {
				t.Errorf("%s: cover %s is not a Pokémon", d.Name, c.Name)
			}
		}
	}

	// Restarting adds nothing, even after some decks were deleted.
	if err := svc.Delete(ctx, userID, decks[0].ID); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if n, err := Seed(ctx, svc, userID, catalogDir); err != nil || n != 0 {
		t.Errorf("second Seed = %d, %v, want 0", n, err)
	}
	if decks, _ := svc.List(ctx, userID); len(decks) != 35 {
		t.Errorf("%d decks after the second Seed, want 35", len(decks))
	}
}

func TestSeed_BadInputSavesNothing(t *testing.T) {
	const good = `{"archetype":"A","cards":[{"count":4,"name":"Abra","set":"MEG","number":"54","kind":"pokemon"}]}`
	tests := []struct{ name, decks, cards string }{
		{"missing catalog", "[" + good + "]", ""},
		{"broken catalog", "[" + good + "]", "{"},
		{"broken decks", "[", "[]"},
		{"invalid kind in a later deck", "[" + good + `,{"archetype":"B","cards":[{"kind":"item"}]}]`, "[]"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc, userID := newTestService(t)
			dir := t.TempDir()
			if err := os.Mkdir(filepath.Join(dir, "fixtures"), 0o755); err != nil {
				t.Fatal(err)
			}
			files := map[string]string{"fixtures/decks.json": tt.decks, "cards.json": tt.cards}
			for name, content := range files {
				if content == "" {
					continue
				}
				if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
					t.Fatal(err)
				}
			}

			if _, err := Seed(context.Background(), svc, userID, dir); err == nil {
				t.Error("Seed succeeded, want an error")
			}
			if decks, _ := svc.List(context.Background(), userID); len(decks) != 0 {
				t.Errorf("%d decks saved, want 0", len(decks))
			}
		})
	}
}
