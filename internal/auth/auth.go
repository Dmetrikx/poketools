// Package auth implements multi-user accounts: sign-in with Google, and opaque
// server-side session tokens. Only a hash of each token is stored, so the
// database alone can't be used to impersonate anyone.
package auth

import (
	"context"
	"errors"
	"time"
)

// SessionTTL is how long a session stays valid after login.
const SessionTTL = 30 * 24 * time.Hour

var (
	ErrInvalidEmail = errors.New("invalid email address")
	// ErrEmailTaken: the email belongs to an account linked to another
	// Google account.
	ErrEmailTaken = errors.New("an account with that email already exists")
	// ErrEmailUnverified: Google hasn't verified the address, so it can
	// neither open an existing account nor start a new one.
	ErrEmailUnverified = errors.New("google hasn't verified that email address")
	// ErrSignupClosed: a sign-in that would create an account while
	// signups are closed.
	ErrSignupClosed = errors.New("signups are closed")

	// ErrNotFound is returned by a Repository when a user or live session
	// doesn't exist.
	ErrNotFound = errors.New("not found")
)

type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	// GoogleSub is Google's stable id for the account that signs in as this
	// user; empty until the first Google sign-in (the dev user never has one).
	GoogleSub string    `json:"-"`
	CreatedAt time.Time `json:"createdAt"`
}

// GoogleIdentity is who Google says signed in.
type GoogleIdentity struct {
	Sub           string
	Email         string
	EmailVerified bool
}

type Session struct {
	ID        string // sha256(token), hex-encoded
	UserID    string
	CreatedAt time.Time
	ExpiresAt time.Time
}

type ctxKey struct{}

// WithUser returns a copy of ctx carrying the authenticated user.
func WithUser(ctx context.Context, u *User) context.Context {
	return context.WithValue(ctx, ctxKey{}, u)
}

// UserFrom returns the authenticated user stored by WithUser, if any.
func UserFrom(ctx context.Context) (*User, bool) {
	u, ok := ctx.Value(ctxKey{}).(*User)
	return u, ok && u != nil
}
