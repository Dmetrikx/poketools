package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"golang.org/x/oauth2"

	"github.com/dariomendez/poketools/internal/auth"
)

const (
	sessionCookieName = "poketools_session"

	// oauthCookieName holds a sign-in's state, PKCE verifier and return path
	// between the redirect to Google and the callback.
	oauthCookieName = "poketools_oauth"
	oauthCookiePath = "/api/auth/google"
	oauthTTL        = 10 * time.Minute
)

// GoogleOAuth is Google's side of sign-in: *auth.Google in production, a fake
// in tests.
type GoogleOAuth interface {
	AuthCodeURL(state, verifier string) string
	Exchange(ctx context.Context, code, verifier string) (auth.GoogleIdentity, error)
}

// AuthHandler holds HTTP handlers for Google sign-in, logout and the session
// check.
type AuthHandler struct {
	svc         *auth.Service
	google      GoogleOAuth // nil when not configured (development only)
	allowSignup bool
	isDev       bool
	devUser     *auth.User                        // see SetDevUser
	onSignup    func(context.Context, *auth.User) // see OnSignup
}

// NewAuthHandler builds the handler. google may be nil, which turns sign-in
// off; main allows that only in development.
func NewAuthHandler(svc *auth.Service, google GoogleOAuth, allowSignup, isDev bool) *AuthHandler {
	return &AuthHandler{svc: svc, google: google, allowSignup: allowSignup, isDev: isDev}
}

// SetDevUser turns on auto-login: Me logs any visitor without a live session
// in as u. Development only (config.DevUser); call it before serving.
func (h *AuthHandler) SetDevUser(u *auth.User) {
	h.devUser = u
}

// OnSignup runs f for every new account, after it's created and before the
// response is sent; main uses it to give the account sample decks. f handles
// its own errors: signup succeeds either way. Its context outlives a client
// that disconnects, so f always runs to the end. Call it before serving.
func (h *AuthHandler) OnSignup(f func(context.Context, *auth.User)) {
	h.onSignup = f
}

type oauthState struct {
	State    string `json:"s"`
	Verifier string `json:"v"`
	Next     string `json:"n"`
}

// GoogleLogin handles GET /api/auth/google/login?next=: it sends the browser
// to Google, which comes back to GoogleCallback.
func (h *AuthHandler) GoogleLogin(w http.ResponseWriter, r *http.Request) {
	if h.google == nil {
		http.NotFound(w, r)
		return
	}
	st := oauthState{
		State:    oauth2.GenerateVerifier(),
		Verifier: oauth2.GenerateVerifier(),
		Next:     safeNext(r.URL.Query().Get("next")),
	}
	b, _ := json.Marshal(st)
	h.setCookie(w, oauthCookieName, base64.RawURLEncoding.EncodeToString(b), oauthCookiePath, int(oauthTTL.Seconds()))
	http.Redirect(w, r, h.google.AuthCodeURL(st.State, st.Verifier), http.StatusFound)
}

// GoogleCallback handles GET /api/auth/google/callback: it logs in whoever
// signed in with Google and sends them back where they started. Failures go
// to /?login={reason}, which the login page explains.
func (h *AuthHandler) GoogleCallback(w http.ResponseWriter, r *http.Request) {
	if h.google == nil {
		http.NotFound(w, r)
		return
	}
	var st oauthState
	c, err := r.Cookie(oauthCookieName)
	if err == nil {
		var b []byte
		if b, err = base64.RawURLEncoding.DecodeString(c.Value); err == nil {
			err = json.Unmarshal(b, &st)
		}
	}
	h.setCookie(w, oauthCookieName, "", oauthCookiePath, -1)
	q := r.URL.Query()
	if err != nil || st.State == "" || q.Get("state") != st.State {
		loginFailed(w, r, "expired")
		return
	}
	if q.Get("error") != "" || q.Get("code") == "" {
		loginFailed(w, r, "cancelled")
		return
	}

	id, err := h.google.Exchange(r.Context(), q.Get("code"), st.Verifier)
	if err != nil {
		slog.Warn("google sign-in", "err", err)
		loginFailed(w, r, "failed")
		return
	}
	u, token, created, err := h.svc.LoginWithGoogle(r.Context(), id, h.allowSignup)
	switch {
	case errors.Is(err, auth.ErrSignupClosed):
		loginFailed(w, r, "closed")
		return
	case errors.Is(err, auth.ErrEmailUnverified), errors.Is(err, auth.ErrInvalidEmail):
		loginFailed(w, r, "unverified")
		return
	case errors.Is(err, auth.ErrEmailTaken):
		loginFailed(w, r, "taken")
		return
	case err != nil:
		slog.Error("google sign-in", "err", err)
		loginFailed(w, r, "failed")
		return
	}

	if created && h.onSignup != nil {
		h.onSignup(context.WithoutCancel(r.Context()), u)
	}
	h.setCookie(w, sessionCookieName, token, "/", int(auth.SessionTTL.Seconds()))
	http.Redirect(w, r, safeNext(st.Next), http.StatusFound)
}

func loginFailed(w http.ResponseWriter, r *http.Request, reason string) {
	http.Redirect(w, r, "/?login="+reason, http.StatusFound)
}

// Logout handles POST /api/auth/logout
func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookieName); err == nil {
		_ = h.svc.Logout(r.Context(), c.Value)
	}
	h.setCookie(w, sessionCookieName, "", "/", -1)
	w.WriteHeader(http.StatusNoContent)
}

// Me handles GET /api/auth/me. It is public and always 200, so the frontend
// can learn whether it is logged in, whether Google sign-in is available and
// whether it may create accounts, without provoking a 401. With a dev user
// set, it also logs in visitors who have no live session; a live session for
// any account is left alone.
func (h *AuthHandler) Me(w http.ResponseWriter, r *http.Request) {
	var user *auth.User
	c, err := r.Cookie(sessionCookieName)
	if err == nil {
		user, err = h.svc.Authenticate(r.Context(), c.Value)
	}
	// Not on other errors: a failed lookup mustn't replace a live session.
	noSession := errors.Is(err, http.ErrNoCookie) || errors.Is(err, auth.ErrNotFound)
	if h.devUser != nil && noSession {
		token, err := h.svc.StartSession(r.Context(), h.devUser.ID)
		if err != nil {
			slog.Error("dev auto-login", "err", err)
		} else {
			user = h.devUser
			h.setCookie(w, sessionCookieName, token, "/", int(auth.SessionTTL.Seconds()))
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"user":        user,
		"google":      h.google != nil,
		"allowSignup": h.allowSignup,
	})
}

func (h *AuthHandler) setCookie(w http.ResponseWriter, name, value, path string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name:     name,
		Value:    value,
		Path:     path,
		HttpOnly: true,
		Secure:   !h.isDev,
		// Lax, not Strict: the callback is a top-level navigation from
		// Google, and Strict would leave the OAuth cookie behind.
		SameSite: http.SameSiteLaxMode,
		MaxAge:   maxAge,
	})
}

// safeNext keeps the post-login redirect on this site: a path ("/play?a=…"),
// never "//host" or "/\host", which browsers read as another site.
func safeNext(next string) string {
	if !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") || strings.HasPrefix(next, "/\\") {
		return "/"
	}
	u, err := url.Parse(next)
	if err != nil || u.Scheme != "" || u.Host != "" || strings.ContainsAny(next, "\r\n\t") {
		return "/"
	}
	return next
}
