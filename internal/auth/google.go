package auth

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"golang.org/x/oauth2"
)

// Google is the OAuth client for "Continue with Google": an authorization
// code flow with PKCE, then Google's OpenID Connect userinfo endpoint for who
// signed in. The token comes straight from Google over TLS, so the identity
// needs no signature check.
type Google struct {
	config      oauth2.Config
	userinfoURL string
}

// GoogleCallbackPath is where Google sends the browser back to, under the
// site's public URL. Register {PUBLIC_URL}/api/auth/google/callback as an
// authorized redirect URI on the OAuth client.
const GoogleCallbackPath = "/api/auth/google/callback"

func NewGoogle(clientID, clientSecret, publicURL string) *Google {
	return &Google{
		config: oauth2.Config{
			ClientID:     clientID,
			ClientSecret: clientSecret,
			Endpoint: oauth2.Endpoint{
				AuthURL:   "https://accounts.google.com/o/oauth2/v2/auth",
				TokenURL:  "https://oauth2.googleapis.com/token",
				AuthStyle: oauth2.AuthStyleInParams,
			},
			RedirectURL: strings.TrimRight(publicURL, "/") + GoogleCallbackPath,
			Scopes:      []string{"openid", "email"},
		},
		userinfoURL: "https://openidconnect.googleapis.com/v1/userinfo",
	}
}

// AuthCodeURL is Google's consent page for this sign-in. state comes back
// on the callback; verifier is the PKCE secret that Exchange needs.
func (g *Google) AuthCodeURL(state, verifier string) string {
	return g.config.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier),
		// Always let people choose which Google account to use.
		oauth2.SetAuthURLParam("prompt", "select_account"))
}

// Exchange trades the callback's code for a token and asks Google who it
// belongs to.
func (g *Google) Exchange(ctx context.Context, code, verifier string) (GoogleIdentity, error) {
	tok, err := g.config.Exchange(ctx, code, oauth2.VerifierOption(verifier))
	if err != nil {
		return GoogleIdentity{}, fmt.Errorf("exchange code: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.userinfoURL, nil)
	if err != nil {
		return GoogleIdentity{}, err
	}
	req.Header.Set("Accept", "application/json")
	res, err := g.config.Client(ctx, tok).Do(req)
	if err != nil {
		return GoogleIdentity{}, fmt.Errorf("userinfo: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return GoogleIdentity{}, fmt.Errorf("userinfo: %s", res.Status)
	}
	var body struct {
		Sub           string `json:"sub"`
		Email         string `json:"email"`
		EmailVerified bool   `json:"email_verified"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return GoogleIdentity{}, fmt.Errorf("userinfo: %w", err)
	}
	if body.Sub == "" {
		return GoogleIdentity{}, fmt.Errorf("userinfo: no sub")
	}
	return GoogleIdentity{Sub: body.Sub, Email: body.Email, EmailVerified: body.EmailVerified}, nil
}
