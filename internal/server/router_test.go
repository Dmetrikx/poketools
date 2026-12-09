package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"

	"github.com/dariomendez/poketools/internal/api"
	"github.com/dariomendez/poketools/internal/auth"
	"github.com/dariomendez/poketools/internal/card"
	"github.com/dariomendez/poketools/internal/deck"
	"github.com/dariomendez/poketools/internal/repository"
	sqlitedb "github.com/dariomendez/poketools/internal/repository/sqlite"
	"github.com/dariomendez/poketools/internal/sampledecks"
	"github.com/dariomendez/poketools/pkg/tcgdex"
)

// fakeTCGdex is an offline TCGdex: only "Arven SVI 166" (sv01-166) exists.
type fakeTCGdex struct{}

func (fakeTCGdex) SetIDByCode(_ context.Context, code string) (string, error) {
	if code == "SVI" {
		return "sv01", nil
	}
	return "", nil
}

func (fakeTCGdex) GetCard(_ context.Context, id string) (*tcgdex.Card, error) {
	if id == "sv01-166" {
		return &tcgdex.Card{ID: id, Name: "Arven", LocalID: "166", Category: "Trainer"}, nil
	}
	return nil, tcgdex.ErrNotFound
}

func (fakeTCGdex) SearchCards(context.Context, string, string) ([]tcgdex.CardBrief, error) {
	return nil, nil
}

func (fakeTCGdex) SeriesSetIDs(context.Context, string) ([]string, error) {
	return nil, nil
}

// fakeGoogle stands in for Google: its "consent page" is never visited, and
// the code a test sends to the callback names who signed in: an email, with an
// "unverified:" prefix when Google hasn't verified it. The sub is derived from
// the email, so the same email is the same Google account.
type fakeGoogle struct{}

func (fakeGoogle) AuthCodeURL(state, verifier string) string {
	return "https://accounts.google.test/auth?" + url.Values{"state": {state}, "challenge": {verifier}}.Encode()
}

func (fakeGoogle) Exchange(_ context.Context, code, verifier string) (auth.GoogleIdentity, error) {
	if verifier == "" {
		return auth.GoogleIdentity{}, errors.New("no verifier")
	}
	email, unverified := strings.CutPrefix(code, "unverified:")
	return auth.GoogleIdentity{Sub: "sub-" + email, Email: email, EmailVerified: !unverified}, nil
}

// newTestServer wires the real router over a fresh SQLite database, with an
// offline TCGdex and a fake Google so tests never touch the network. Each
// setup func runs before the server starts.
func newTestServer(
	t *testing.T, allowSignup bool, setup ...func(*auth.Service, *api.AuthHandler, *deck.Service),
) *httptest.Server {
	t.Helper()
	return newTestServerWith(t, fakeGoogle{}, allowSignup, setup...)
}

// newTestServerWith is newTestServer with a given Google (nil: not configured).
func newTestServerWith(
	t *testing.T, google api.GoogleOAuth, allowSignup bool, setup ...func(*auth.Service, *api.AuthHandler, *deck.Service),
) *httptest.Server {
	t.Helper()
	db, err := repository.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	if err := repository.Migrate(db, nil); err != nil {
		t.Fatalf("Migrate: %v", err)
	}

	authSvc := auth.NewService(sqlitedb.NewUserRepository(db))
	cardSvc := card.NewService(fakeTCGdex{})
	authHandler := api.NewAuthHandler(authSvc, google, allowSignup, true)
	deckSvc := deck.NewService(sqlitedb.NewDeckRepository(db), cardSvc)
	for _, f := range setup {
		f(authSvc, authHandler, deckSvc)
	}
	router := NewRouter(
		authSvc,
		authHandler,
		api.NewDeckHandler(deckSvc),
		api.NewCardHandler(cardSvc),
	)
	srv := httptest.NewServer(router)
	t.Cleanup(srv.Close)
	return srv
}

// client is a browser-like HTTP client with its own cookie jar.
type client struct {
	t   *testing.T
	srv *httptest.Server
	c   *http.Client
}

func newClient(t *testing.T, srv *httptest.Server) *client {
	jar, _ := cookiejar.New(nil)
	return &client{t: t, srv: srv, c: &http.Client{Jar: jar}}
}

func (c *client) do(method, path string, body any, out any) int {
	c.t.Helper()
	var buf bytes.Buffer
	if body != nil {
		json.NewEncoder(&buf).Encode(body) //nolint:errcheck
	}
	req, _ := http.NewRequest(method, c.srv.URL+path, &buf)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.c.Do(req)
	if err != nil {
		c.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	if out != nil {
		json.NewDecoder(resp.Body).Decode(out) //nolint:errcheck
	}
	return resp.StatusCode
}

// googleSignIn goes through "Continue with Google" with the fake Google: the
// login redirect, then the callback with code (see fakeGoogle) and the state
// Google would echo back. It returns where the callback sends the browser.
func (c *client) googleSignIn(code, next string) string {
	c.t.Helper()
	noFollow := &http.Client{Jar: c.c.Jar, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	get := func(path string) string {
		c.t.Helper()
		resp, err := noFollow.Get(c.srv.URL + path)
		if err != nil {
			c.t.Fatalf("GET %s: %v", path, err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusFound {
			c.t.Fatalf("GET %s: status %d, want 302", path, resp.StatusCode)
		}
		return resp.Header.Get("Location")
	}

	toGoogle, err := url.Parse(get("/api/auth/google/login?next=" + url.QueryEscape(next)))
	if err != nil || toGoogle.Host != "accounts.google.test" {
		c.t.Fatalf("login redirect = %v, %v; want the fake Google", toGoogle, err)
	}
	return get("/api/auth/google/callback?" + url.Values{
		"code": {code}, "state": {toGoogle.Query().Get("state")},
	}.Encode())
}

// login signs in with Google as email, failing the test unless it works.
func (c *client) login(email string) {
	c.t.Helper()
	if to := c.googleSignIn(email, "/"); to != "/" {
		c.t.Fatalf("sign in as %s: redirected to %q, want /", email, to)
	}
}

func TestAPI_RequiresSession(t *testing.T) {
	srv := newTestServer(t, true)
	anon := newClient(t, srv)

	for _, path := range []string{"/api/decks", "/api/cards/search?q=pikachu"} {
		if code := anon.do("GET", path, nil, nil); code != http.StatusUnauthorized {
			t.Errorf("GET %s without session: status %d, want 401", path, code)
		}
	}

	var me struct {
		User        *auth.User `json:"user"`
		Google      bool       `json:"google"`
		AllowSignup bool       `json:"allowSignup"`
	}
	if code := anon.do("GET", "/api/auth/me", nil, &me); code != http.StatusOK {
		t.Fatalf("GET /api/auth/me: status %d", code)
	}
	if me.User != nil || !me.Google || !me.AllowSignup {
		t.Errorf("me = %+v, want no user, google and allowSignup", me)
	}
	if code := anon.do("GET", "/health", nil, nil); code != http.StatusOK {
		t.Errorf("GET /health: status %d", code)
	}
}

func TestAPI_SessionLifecycle(t *testing.T) {
	srv := newTestServer(t, true)
	ash := newClient(t, srv)
	ash.login("ash@example.com")

	if code := ash.do("GET", "/api/decks", nil, nil); code != http.StatusOK {
		t.Fatalf("GET /api/decks after signup: status %d", code)
	}

	if code := ash.do("POST", "/api/auth/logout", nil, nil); code != http.StatusNoContent {
		t.Fatalf("logout: status %d", code)
	}
	if code := ash.do("GET", "/api/decks", nil, nil); code != http.StatusUnauthorized {
		t.Errorf("GET /api/decks after logout: status %d, want 401", code)
	}

	ash.login("ash@example.com")
	if code := ash.do("GET", "/api/decks", nil, nil); code != http.StatusOK {
		t.Errorf("GET /api/decks after login: status %d", code)
	}
}

func TestAPI_DevAutoLogin(t *testing.T) {
	const devEmail = "dev@poketools.local"
	srv := newTestServer(t, true, func(svc *auth.Service, h *api.AuthHandler, _ *deck.Service) {
		u, err := svc.EnsureUser(context.Background(), devEmail)
		if err != nil {
			t.Fatalf("EnsureUser: %v", err)
		}
		h.SetDevUser(u)
	})
	// Logs in through /me, then checks the session works on a protected route.
	expectUser := func(c *client, want string) {
		t.Helper()
		var me struct {
			User *auth.User `json:"user"`
		}
		if code := c.do("GET", "/api/auth/me", nil, &me); code != http.StatusOK {
			t.Fatalf("GET /api/auth/me: status %d", code)
		}
		if me.User == nil || me.User.Email != want {
			t.Fatalf("me = %+v, want %s", me.User, want)
		}
		if code := c.do("GET", "/api/decks", nil, nil); code != http.StatusOK {
			t.Errorf("GET /api/decks as %s: status %d", want, code)
		}
	}

	dev := newClient(t, srv)
	if code := dev.do("GET", "/api/decks", nil, nil); code != http.StatusUnauthorized {
		t.Errorf("GET /api/decks before /me: status %d, want 401", code)
	}
	expectUser(dev, devEmail)

	if code := dev.do("POST", "/api/auth/logout", nil, nil); code != http.StatusNoContent {
		t.Fatalf("logout: status %d", code)
	}
	expectUser(dev, devEmail)

	stale := newClient(t, srv)
	u, _ := url.Parse(srv.URL)
	stale.c.Jar.SetCookies(u, []*http.Cookie{{Name: "poketools_session", Value: "stale", Path: "/"}})
	expectUser(stale, devEmail)

	ash := newClient(t, srv)
	ash.login("ash@example.com")
	expectUser(ash, "ash@example.com")
}

// New accounts start with the sample decks, wired as in main; logging in
// again adds none, and other accounts don't see them.
func TestAPI_SignupGetsSampleDecks(t *testing.T) {
	srv := newTestServer(t, true, func(_ *auth.Service, h *api.AuthHandler, decks *deck.Service) {
		h.OnSignup(func(ctx context.Context, u *auth.User) {
			if _, err := sampledecks.Seed(ctx, decks, u.ID); err != nil {
				t.Errorf("Seed: %v", err)
			}
		})
	})
	want := sampledecks.Count()
	listDecks := func(c *client) []deck.Deck {
		t.Helper()
		var decks []deck.Deck
		if code := c.do("GET", "/api/decks", nil, &decks); code != http.StatusOK {
			t.Fatalf("GET /api/decks: status %d", code)
		}
		return decks
	}

	ash := newClient(t, srv)
	ash.login("ash@example.com")
	decks := listDecks(ash)
	if len(decks) != want {
		t.Fatalf("ash has %d decks after signup, want %d", len(decks), want)
	}
	if code := ash.do("DELETE", "/api/decks/"+decks[0].ID, nil, nil); code != http.StatusNoContent {
		t.Fatalf("DELETE deck: status %d", code)
	}
	ash.do("POST", "/api/auth/logout", nil, nil)
	ash.login("ash@example.com")
	if n := len(listDecks(ash)); n != want-1 {
		t.Errorf("ash has %d decks after logging in again, want %d", n, want-1)
	}

	misty := newClient(t, srv)
	misty.login("misty@example.com")
	if n := len(listDecks(misty)); n != want {
		t.Errorf("misty has %d decks after signup, want %d", n, want)
	}
}

// With signups closed, Google sign-in still reaches existing accounts,
// including ones from before Google sign-in (linked by email), but makes none.
func TestAPI_SignupClosed(t *testing.T) {
	srv := newTestServer(t, false, func(svc *auth.Service, _ *api.AuthHandler, _ *deck.Service) {
		if _, err := svc.EnsureUser(context.Background(), "ash@example.com"); err != nil {
			t.Fatalf("EnsureUser: %v", err)
		}
	})
	misty := newClient(t, srv)
	if to := misty.googleSignIn("misty@example.com", "/"); to != "/?login=closed" {
		t.Errorf("new account with ALLOW_SIGNUP=false: redirected to %q, want /?login=closed", to)
	}
	if code := misty.do("GET", "/api/decks", nil, nil); code != http.StatusUnauthorized {
		t.Errorf("GET /api/decks: status %d, want 401", code)
	}

	ash := newClient(t, srv)
	ash.login("ash@example.com")
	if code := ash.do("GET", "/api/decks", nil, nil); code != http.StatusOK {
		t.Errorf("GET /api/decks as the existing account: status %d", code)
	}
}

func TestAPI_GoogleSignIn(t *testing.T) {
	srv := newTestServer(t, true)
	loggedIn := func(c *client) bool {
		t.Helper()
		return c.do("GET", "/api/decks", nil, nil) == http.StatusOK
	}

	t.Run("returns to next", func(t *testing.T) {
		c := newClient(t, srv)
		if to := c.googleSignIn("ash@example.com", "/play?a=1&b=2"); to != "/play?a=1&b=2" {
			t.Errorf("redirected to %q, want /play?a=1&b=2", to)
		}
		if !loggedIn(c) {
			t.Error("not logged in")
		}
	})
	t.Run("never leaves the site", func(t *testing.T) {
		for _, next := range []string{"//evil.example", "/\\evil.example", "https://evil.example/", "evil", ""} {
			if to := newClient(t, srv).googleSignIn("ash@example.com", next); to != "/" {
				t.Errorf("next=%q: redirected to %q, want /", next, to)
			}
		}
	})
	t.Run("unverified email", func(t *testing.T) {
		c := newClient(t, srv)
		if to := c.googleSignIn("unverified:brock@example.com", "/"); to != "/?login=unverified" {
			t.Errorf("redirected to %q, want /?login=unverified", to)
		}
		if loggedIn(c) {
			t.Error("logged in")
		}
	})

	// The callback without the cookie GoogleLogin sets, or with another
	// sign-in's state: a forged or replayed callback.
	callback := func(c *client, query string) string {
		t.Helper()
		noFollow := &http.Client{Jar: c.c.Jar, CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}}
		resp, err := noFollow.Get(srv.URL + "/api/auth/google/callback?" + query)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.Header.Get("Location")
	}
	t.Run("forged callback", func(t *testing.T) {
		c := newClient(t, srv)
		if to := callback(c, "code=ash@example.com&state=guess"); to != "/?login=expired" {
			t.Errorf("no sign-in started: redirected to %q, want /?login=expired", to)
		}
		c.googleSignIn("misty@example.com", "/") // sets and clears the cookie
		c.do("POST", "/api/auth/logout", nil, nil)
		if to := callback(c, "code=ash@example.com&state=guess"); to != "/?login=expired" {
			t.Errorf("after a sign-in: redirected to %q, want /?login=expired", to)
		}
		if loggedIn(c) {
			t.Error("logged in")
		}
	})
	t.Run("cancelled", func(t *testing.T) {
		c := newClient(t, srv)
		noFollow := &http.Client{Jar: c.c.Jar, CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}}
		resp, err := noFollow.Get(srv.URL + "/api/auth/google/login")
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		toGoogle, _ := url.Parse(resp.Header.Get("Location"))
		if to := callback(c, "error=access_denied&state="+toGoogle.Query().Get("state")); to != "/?login=cancelled" {
			t.Errorf("redirected to %q, want /?login=cancelled", to)
		}
	})
}

func TestAPI_GoogleNotConfigured(t *testing.T) {
	srv := newTestServerWith(t, nil, true)
	c := newClient(t, srv)
	var me struct {
		Google bool `json:"google"`
	}
	if c.do("GET", "/api/auth/me", nil, &me); me.Google {
		t.Error("me.google = true without a Google client")
	}
	for _, path := range []string{"/api/auth/google/login", "/api/auth/google/callback"} {
		if code := c.do("GET", path, nil, nil); code != http.StatusNotFound {
			t.Errorf("GET %s: status %d, want 404", path, code)
		}
	}
}

func TestAPI_DecksAreIsolatedPerUser(t *testing.T) {
	srv := newTestServer(t, true)
	ash, misty := newClient(t, srv), newClient(t, srv)
	ash.login("ash@example.com")
	misty.login("misty@example.com")

	var ashDeck deck.Deck
	if code := ash.do("POST", "/api/decks", map[string]string{"name": "Pikachu ex"}, &ashDeck); code != http.StatusCreated {
		t.Fatalf("create deck: status %d", code)
	}
	var entry deck.CardEntry
	if code := ash.do("POST", "/api/decks/"+ashDeck.ID+"/entries", deck.CardEntry{
		CardID: "sv1-1", Name: "Pikachu", SetCode: "SVI", Number: "1", Count: 4, Section: deck.SectionPokemon,
	}, &entry); code != http.StatusCreated {
		t.Fatalf("add entry: status %d", code)
	}

	var mistyDeck deck.Deck
	if code := misty.do("POST", "/api/decks", map[string]string{"name": "Starmie"}, &mistyDeck); code != http.StatusCreated {
		t.Fatalf("create misty deck: status %d", code)
	}

	var list []deck.Deck
	misty.do("GET", "/api/decks", nil, &list)
	if len(list) != 1 || list[0].ID != mistyDeck.ID {
		t.Errorf("misty's deck list = %+v, want only her own deck", list)
	}

	deckPath := "/api/decks/" + ashDeck.ID
	entryPath := deckPath + "/entries/" + entry.ID
	for _, tc := range []struct {
		method, path string
		body         any
	}{
		{"GET", deckPath, nil},
		{"PUT", deckPath, map[string]string{"name": "stolen"}},
		{"POST", deckPath + "/entries", deck.CardEntry{CardID: "x", Section: deck.SectionTrainer, Count: 1}},
		{"PUT", entryPath, map[string]int{"count": 1}},
		{"PUT", entryPath + "/art", map[string]string{"imageUrl": "x"}},
		{"PUT", entryPath + "/section", map[string]string{"section": "energy"}},
		{"PUT", deckPath + "/covers", map[string][]string{"entryIds": {entry.ID}}},
		{"DELETE", entryPath, nil},
		// Misty's own deck ID with Ash's entry ID must not reach the entry.
		{"PUT", "/api/decks/" + mistyDeck.ID + "/entries/" + entry.ID, map[string]int{"count": 1}},
		{"PUT", "/api/decks/" + mistyDeck.ID + "/entries/" + entry.ID + "/section", map[string]string{"section": "energy"}},
		{"DELETE", "/api/decks/" + mistyDeck.ID + "/entries/" + entry.ID, nil},
		{"DELETE", deckPath, nil},
	} {
		if code := misty.do(tc.method, tc.path, tc.body, nil); code != http.StatusNotFound {
			t.Errorf("misty %s %s: status %d, want 404", tc.method, tc.path, code)
		}
	}

	var got deck.Deck
	if code := ash.do("GET", deckPath, nil, &got); code != http.StatusOK {
		t.Fatalf("ash GET own deck: status %d", code)
	}
	if got.Name != "Pikachu ex" || len(got.Entries) != 1 || got.Entries[0].Count != 4 || got.Entries[0].ImageURL != "" || got.Entries[0].Section != deck.SectionPokemon {
		t.Errorf("ash's deck was modified by another user: %+v", got)
	}
}

// An entry the deck editor filed under the wrong section can be moved.
func TestAPI_EntrySection(t *testing.T) {
	srv := newTestServer(t, true)
	ash := newClient(t, srv)
	ash.login("ash@example.com")

	var d deck.Deck
	if code := ash.do("POST", "/api/decks", map[string]string{"name": "Darkrai"}, &d); code != http.StatusCreated {
		t.Fatalf("create deck: status %d", code)
	}
	var e deck.CardEntry
	if code := ash.do("POST", "/api/decks/"+d.ID+"/entries", deck.CardEntry{
		CardID: "sm1-170", Name: "Darkness Energy", Count: 1, Section: deck.SectionPokemon,
	}, &e); code != http.StatusCreated {
		t.Fatalf("add entry: status %d", code)
	}
	path := "/api/decks/" + d.ID + "/entries/" + e.ID + "/section"
	if code := ash.do("PUT", path, map[string]string{"section": "bogus"}, nil); code != http.StatusBadRequest {
		t.Errorf("invalid section: status %d, want 400", code)
	}
	if code := ash.do("PUT", path, map[string]string{"section": "energy"}, nil); code != http.StatusNoContent {
		t.Fatalf("set section: status %d", code)
	}
	if code := ash.do("PUT", "/api/decks/"+d.ID+"/entries/nope/section", map[string]string{"section": "energy"}, nil); code != http.StatusNotFound {
		t.Errorf("unknown entry: status %d, want 404", code)
	}
	var got deck.Deck
	ash.do("GET", "/api/decks/"+d.ID, nil, &got)
	if len(got.Entries) != 1 || got.Entries[0].Section != deck.SectionEnergy {
		t.Errorf("entries = %+v, want one energy entry", got.Entries)
	}

	// The card detail carries the category the editor files new cards by.
	var c struct{ Category string }
	if code := ash.do("GET", "/api/cards/sv01-166", nil, &c); code != http.StatusOK || c.Category != "Trainer" {
		t.Errorf("GET card: status %d, category %q, want 200 Trainer", code, c.Category)
	}
}

// Nested client-side routes must serve the SPA, not redirect-loop.
func TestAPI_DeckCovers(t *testing.T) {
	srv := newTestServer(t, true)
	ash := newClient(t, srv)
	ash.login("ash@example.com")

	newDeck := func(name string) deck.Deck {
		var d deck.Deck
		if code := ash.do("POST", "/api/decks", map[string]string{"name": name}, &d); code != http.StatusCreated {
			t.Fatalf("create deck %s: status %d", name, code)
		}
		return d
	}
	addEntry := func(deckID, name string, section deck.Section) deck.CardEntry {
		var e deck.CardEntry
		if code := ash.do("POST", "/api/decks/"+deckID+"/entries", deck.CardEntry{
			Name: name, Count: 1, Section: section,
		}, &e); code != http.StatusCreated {
			t.Fatalf("add entry %s: status %d", name, code)
		}
		return e
	}
	setCovers := func(deckID string, ids ...string) int {
		return ash.do("PUT", "/api/decks/"+deckID+"/covers", map[string][]string{"entryIds": ids}, nil)
	}
	coverIDs := func(covers []deck.CardEntry) []string {
		ids := []string{}
		for _, c := range covers {
			ids = append(ids, c.ID)
		}
		return ids
	}

	d := newDeck("Charizard ex")
	charizard := addEntry(d.ID, "Charizard ex", deck.SectionPokemon)
	arven := addEntry(d.ID, "Arven", deck.SectionTrainer)
	other := addEntry(newDeck("Other").ID, "Pidgeot ex", deck.SectionPokemon)

	// Slot order is the order given.
	if code := setCovers(d.ID, arven.ID, charizard.ID); code != http.StatusNoContent {
		t.Fatalf("set covers: status %d", code)
	}
	var got deck.Deck
	ash.do("GET", "/api/decks/"+d.ID, nil, &got)
	if ids := coverIDs(got.Covers); len(ids) != 2 || ids[0] != arven.ID || ids[1] != charizard.ID {
		t.Errorf("GET deck covers = %v, want [arven charizard]", ids)
	}
	var list []deck.Deck
	ash.do("GET", "/api/decks", nil, &list)
	for _, l := range list {
		if l.ID == d.ID && len(l.Covers) != 2 {
			t.Errorf("list covers = %v, want 2", coverIDs(l.Covers))
		}
	}

	for _, ids := range [][]string{
		{other.ID},                             // another deck's entry
		{charizard.ID, charizard.ID},           // duplicate
		{charizard.ID, arven.ID, charizard.ID}, // too many
	} {
		if code := setCovers(d.ID, ids...); code != http.StatusBadRequest {
			t.Errorf("set covers %v: status %d, want 400", ids, code)
		}
	}

	// Deleting a cover's entry frees its slot.
	if code := ash.do("DELETE", "/api/decks/"+d.ID+"/entries/"+arven.ID, nil, nil); code != http.StatusNoContent {
		t.Fatalf("delete entry: status %d", code)
	}
	got = deck.Deck{}
	ash.do("GET", "/api/decks/"+d.ID, nil, &got)
	if ids := coverIDs(got.Covers); len(ids) != 1 || ids[0] != charizard.ID {
		t.Errorf("covers after deleting arven = %v, want [charizard]", ids)
	}
}

func TestAPI_ImportWithArt(t *testing.T) {
	srv := newTestServer(t, true)
	ash := newClient(t, srv)
	ash.login("ash@example.com")

	const list = "Pokémon: 4\n4 Charizard ex OBF 125\n\nTrainer: 4\n4 Arven SVI 166\n"
	importDeck := func(imageURLs []string, out any) int {
		return ash.do("POST", "/api/decks/import?format=ptcglive", map[string]any{
			"text": list, "name": "Zard", "save": true, "imageUrls": imageURLs,
		}, out)
	}

	// The preview's entry order is what imageUrls lines up with.
	var preview deck.Deck
	if code := ash.do("POST", "/api/decks/import?format=ptcglive", map[string]any{"text": list}, &preview); code != http.StatusOK {
		t.Fatalf("preview: status %d", code)
	}
	if len(preview.Entries) != 2 || preview.Entries[1].Name != "Arven" {
		t.Fatalf("preview entries = %+v", preview.Entries)
	}

	const art = "https://assets.tcgdex.net/en/sv/sv01/166"
	var saved deck.Deck
	if code := importDeck([]string{"", art}, &saved); code != http.StatusCreated {
		t.Fatalf("import: status %d", code)
	}
	var got deck.Deck
	ash.do("GET", "/api/decks/"+saved.ID, nil, &got)
	urls, cardIDs := map[string]string{}, map[string]string{}
	for _, e := range got.Entries {
		urls[e.Name] = e.ImageURL
		cardIDs[e.Name] = e.CardID
	}
	if urls["Arven"] != art || urls["Charizard ex"] != "" {
		t.Errorf("saved art = %v, want Arven=%s and Charizard ex unset", urls, art)
	}

	// Card IDs are resolved from set code + number, in the preview and the
	// saved deck; an unknown set code (OBF here) is left empty.
	if preview.Entries[1].CardID != "sv01-166" || preview.Entries[0].CardID != "" {
		t.Errorf("preview card IDs = [%q %q], want [\"\" sv01-166]", preview.Entries[0].CardID, preview.Entries[1].CardID)
	}
	if cardIDs["Arven"] != "sv01-166" || cardIDs["Charizard ex"] != "" {
		t.Errorf("saved card IDs = %v, want Arven=sv01-166 and Charizard ex unset", cardIDs)
	}

	if code := importDeck([]string{"", "", art}, nil); code != http.StatusBadRequest {
		t.Errorf("import with too many imageUrls: status %d, want 400", code)
	}
}

func TestAPI_ResolveCard(t *testing.T) {
	srv := newTestServer(t, true)
	ash := newClient(t, srv)
	ash.login("ash@example.com")

	var got struct{ ID string }
	if code := ash.do("GET", "/api/cards/resolve?set=SVI&number=166&name=Arven", nil, &got); code != http.StatusOK || got.ID != "sv01-166" {
		t.Errorf("resolve SVI 166: status %d, id %q; want 200 sv01-166", code, got.ID)
	}
	if code := ash.do("GET", "/api/cards/resolve?set=OBF&number=125&name=Charizard+ex", nil, nil); code != http.StatusNotFound {
		t.Errorf("resolve unknown set: status %d, want 404", code)
	}
}

func TestSPAFallback_NestedRoute(t *testing.T) {
	srv := newTestServer(t, true)
	resp, err := http.Get(srv.URL + "/decks/abc/practice")
	if err != nil {
		t.Fatalf("GET nested route: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Errorf("GET /decks/abc/practice: status %d, want 200", resp.StatusCode)
	}
}
