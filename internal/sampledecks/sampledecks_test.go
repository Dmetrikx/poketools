package sampledecks

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dariomendez/poketools/internal/auth"
	"github.com/dariomendez/poketools/internal/deck"
	"github.com/dariomendez/poketools/internal/repository"
	sqlitedb "github.com/dariomendez/poketools/internal/repository/sqlite"
)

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

	want := Count()
	if want < 70 {
		t.Fatalf("Count = %d, want the LAIC and Stuttgart decks", want)
	}
	start := time.Now()
	if n, err := Seed(ctx, svc, userID); err != nil || n != want {
		t.Fatalf("Seed = %d, %v, want %d decks", n, err, want)
	}
	t.Logf("seeded %d decks in %v", want, time.Since(start))
	decks, err := svc.List(ctx, userID)
	if err != nil || len(decks) != want {
		t.Fatalf("List = %d decks, %v, want %d", len(decks), err, want)
	}
	events := map[string]int{}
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
		if i := strings.LastIndex(d.Name, " ("); i > 0 {
			events[d.Name[i:]]++
		}
	}
	if events[" (LAIC)"] != 36 || events[" (Stuttgart)"] == 0 {
		t.Errorf("decks by event = %v, want 36 from LAIC and some from Stuttgart", events)
	}

	// Seeding again adds nothing, even after some decks were deleted.
	if err := svc.Delete(ctx, userID, decks[0].ID); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if n, err := Seed(ctx, svc, userID); err != nil || n != 0 {
		t.Errorf("second Seed = %d, %v, want 0", n, err)
	}
	if decks, _ := svc.List(ctx, userID); len(decks) != want-1 {
		t.Errorf("%d decks after the second Seed, want %d", len(decks), want-1)
	}
}

func TestParse_RejectsBadInput(t *testing.T) {
	const entry = `{"name":"Abra","setCode":"MEG","number":"54","count":4,"section":"pokemon"}`
	good := `{"name":"A","covers":[0],"entries":[` + entry + `]}`
	if _, err := parse([]byte("[" + good + "]")); err != nil {
		t.Fatalf("parse(good) = %v", err)
	}
	tests := []struct{ name, decks string }{
		{"broken json", "["},
		{"no name", `[{"entries":[` + entry + `]}]`},
		{"no cards", `[{"name":"A"}]`},
		{"invalid section in a later deck", "[" + good + `,{"name":"B","entries":[{"name":"X","count":1,"section":"item"}]}]`},
		{"zero count", `[{"name":"A","entries":[{"name":"X","count":0,"section":"trainer"}]}]`},
		{"cover out of range", `[{"name":"A","covers":[1],"entries":[` + entry + `]}]`},
		{"too many covers", `[{"name":"A","covers":[0,0,0],"entries":[` + entry + `]}]`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if _, err := parse([]byte(tt.decks)); err == nil {
				t.Error("parse succeeded, want an error")
			}
		})
	}
}
