package auth

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

// fakeGoogle serves the token and userinfo endpoints for one code.
func fakeGoogle(t *testing.T, userinfo string) (*Google, *httptest.Server) {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("POST /token", func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm() //nolint:errcheck
		f := r.PostForm
		if f.Get("code") != "the-code" || f.Get("code_verifier") != "the-verifier" ||
			f.Get("client_id") != "id" || f.Get("client_secret") != "secret" ||
			f.Get("redirect_uri") != "https://poketools.test/api/auth/google/callback" {
			http.Error(w, `{"error":"invalid_grant"}`, http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"access_token": "tok", "token_type": "Bearer", "expires_in": 3600}) //nolint:errcheck
	})
	mux.HandleFunc("GET /userinfo", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Write([]byte(userinfo)) //nolint:errcheck
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	g := NewGoogle("id", "secret", "https://poketools.test/")
	g.config.Endpoint.TokenURL = srv.URL + "/token"
	g.userinfoURL = srv.URL + "/userinfo"
	return g, srv
}

func TestGoogle_AuthCodeURL(t *testing.T) {
	g := NewGoogle("id", "secret", "https://poketools.test")
	u, err := url.Parse(g.AuthCodeURL("the-state", "the-verifier"))
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	if u.Host != "accounts.google.com" || q.Get("state") != "the-state" || q.Get("client_id") != "id" ||
		q.Get("redirect_uri") != "https://poketools.test/api/auth/google/callback" ||
		q.Get("scope") != "openid email" || q.Get("code_challenge_method") != "S256" ||
		q.Get("code_challenge") == "" || q.Get("code_challenge") == "the-verifier" {
		t.Errorf("AuthCodeURL = %s", u)
	}
}

func TestGoogle_Exchange(t *testing.T) {
	g, _ := fakeGoogle(t, `{"sub":"123","email":"ash@example.com","email_verified":true}`)
	ctx := context.Background()

	id, err := g.Exchange(ctx, "the-code", "the-verifier")
	if err != nil {
		t.Fatalf("Exchange: %v", err)
	}
	if want := (GoogleIdentity{Sub: "123", Email: "ash@example.com", EmailVerified: true}); id != want {
		t.Errorf("identity = %+v, want %+v", id, want)
	}

	if _, err := g.Exchange(ctx, "the-code", "wrong-verifier"); err == nil {
		t.Error("wrong verifier: want an error")
	}
}

func TestGoogle_ExchangeNoSub(t *testing.T) {
	g, _ := fakeGoogle(t, `{"email":"ash@example.com","email_verified":true}`)
	if _, err := g.Exchange(context.Background(), "the-code", "the-verifier"); err == nil {
		t.Error("userinfo without sub: want an error")
	}
}
