// Package devseed gives the development auto-login user sample decks: the
// matchup simulator's fixture decklists. Nothing is embedded; the files are
// read from the repo, so production never carries them.
package devseed

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"

	"github.com/dariomendez/poketools/internal/deck"
)

type fixtureDeck struct {
	Archetype string `json:"archetype"`
	Cards     []struct {
		Count  int          `json:"count"`
		Name   string       `json:"name"`
		Set    string       `json:"set"`
		Number string       `json:"number"`
		Kind   deck.Section `json:"kind"`
	} `json:"cards"`
}

type catalogCard struct {
	ID       string   `json:"id"`
	HP       int      `json:"hp"`
	TCGdexID string   `json:"tcgdexId"`
	Prints   []string `json:"prints"`
}

// Seed saves every fixture deck in catalogDir for the user, with covers, and
// reports how many it added. It does nothing if the user already has a deck.
// It never touches the network.
func Seed(ctx context.Context, svc *deck.Service, userID, catalogDir string) (int, error) {
	existing, err := svc.List(ctx, userID)
	if err != nil {
		return 0, fmt.Errorf("list decks: %w", err)
	}
	if len(existing) > 0 {
		return 0, nil
	}

	// Everything is read and checked before the first deck is saved, so bad
	// input can't leave a partial set that the check above would then keep.
	var fixtures []fixtureDeck
	if err := readJSON(filepath.Join(catalogDir, "fixtures", "decks.json"), &fixtures); err != nil {
		return 0, err
	}
	var cards []catalogCard
	if err := readJSON(filepath.Join(catalogDir, "cards.json"), &cards); err != nil {
		return 0, err
	}
	byPrint := make(map[string]catalogCard)
	for _, c := range cards {
		for _, p := range c.Prints {
			byPrint[p] = c
		}
	}
	decks := make([]*deck.Deck, 0, len(fixtures))
	for _, f := range fixtures {
		d, err := buildDeck(f, byPrint)
		if err != nil {
			return 0, err
		}
		decks = append(decks, d)
	}

	for i, d := range decks {
		saved, err := svc.Import(ctx, userID, d)
		if err != nil {
			return i, fmt.Errorf("save %s: %w", d.Name, err)
		}
		// Without covers, the home page looks up every Pokémon in every deck
		// on TCGdex to pick them.
		if err := svc.SetCovers(ctx, userID, saved.ID, pickCovers(saved.Entries, byPrint)); err != nil {
			return i + 1, fmt.Errorf("set covers for %s: %w", d.Name, err)
		}
	}
	return len(decks), nil
}

func buildDeck(f fixtureDeck, byPrint map[string]catalogCard) (*deck.Deck, error) {
	if f.Archetype == "" || len(f.Cards) == 0 {
		return nil, fmt.Errorf("fixture deck %q has no name or no cards", f.Archetype)
	}
	d := &deck.Deck{Name: f.Archetype, Format: "standard"}
	for _, c := range f.Cards {
		if !c.Kind.Valid() {
			return nil, fmt.Errorf("%s: %s has invalid kind %q", f.Archetype, c.Name, c.Kind)
		}
		e := deck.CardEntry{
			Name:    c.Name,
			SetCode: c.Set,
			Number:  c.Number,
			Count:   c.Count,
			Section: c.Kind,
		}
		// tcgdexId names the card's own print. For any other print, leave the
		// ID empty: the frontend resolves it from set code and number.
		if card := byPrint[printKey(e)]; card.ID == printKey(e) {
			e.CardID = card.TCGdexID
		}
		d.Entries = append(d.Entries, e)
	}
	return d, nil
}

// pickCovers returns the entry IDs of the highest-HP Pokémon, following the
// frontend's default pick (fillCovers in web/src/deck/covers.ts): ties go by
// count, then deck position, and each print is used once.
func pickCovers(entries []deck.CardEntry, byPrint map[string]catalogCard) []string {
	var pokemon []deck.CardEntry
	for _, e := range entries {
		if e.Section == deck.SectionPokemon {
			pokemon = append(pokemon, e)
		}
	}
	sort.SliceStable(pokemon, func(i, j int) bool {
		a, b := pokemon[i], pokemon[j]
		if ahp, bhp := byPrint[printKey(a)].HP, byPrint[printKey(b)].HP; ahp != bhp {
			return ahp > bhp
		}
		return a.Count > b.Count
	})

	var ids []string
	taken := make(map[string]bool)
	for _, e := range pokemon {
		if len(ids) == deck.MaxCovers {
			break
		}
		if key := printKey(e); !taken[key] {
			taken[key] = true
			ids = append(ids, e.ID)
		}
	}
	return ids
}

// printKey is the catalog's key for an entry's print, e.g. "TWM-130".
func printKey(e deck.CardEntry) string {
	return e.SetCode + "-" + e.Number
}

func readJSON(path string, out any) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(b, out); err != nil {
		return fmt.Errorf("parse %s: %w", path, err)
	}
	return nil
}
