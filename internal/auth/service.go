package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"time"

	"github.com/google/uuid"
)

// Repository is the persistence interface the service depends on.
type Repository interface {
	// CreateUser returns ErrEmailTaken if the email (or Google account) is
	// already registered.
	CreateUser(ctx context.Context, u *User) error
	GetUserByEmail(ctx context.Context, email string) (*User, error)
	GetUserByGoogleSub(ctx context.Context, sub string) (*User, error)
	// LinkGoogleSub sets the user's Google sub if it has none, and returns
	// ErrNotFound otherwise.
	LinkGoogleSub(ctx context.Context, userID, sub string) error

	CreateSession(ctx context.Context, s *Session) error
	// GetSessionUser returns the owner of a session that expires after now.
	GetSessionUser(ctx context.Context, tokenHash string, now time.Time) (*User, error)
	DeleteSession(ctx context.Context, tokenHash string) error
	DeleteExpiredSessions(ctx context.Context, now time.Time) (int64, error)
}

// Service handles Google sign-in and the session lifecycle.
type Service struct {
	repo Repository
	now  func() time.Time
}

func NewService(repo Repository) *Service {
	return &Service{
		repo: repo,
		now:  func() time.Time { return time.Now().UTC() },
	}
}

// LoginWithGoogle logs in whoever Google says signed in, and returns the raw
// session token (only its hash is persisted). The account is, in order:
//   - the one already linked to their Google account;
//   - the unlinked one with their verified email, which it links: accounts
//     from before Google sign-in carry over this way;
//   - a new one, if allowSignup (created reports this).
func (s *Service) LoginWithGoogle(ctx context.Context, id GoogleIdentity, allowSignup bool) (u *User, token string, created bool, err error) {
	if id.Sub == "" {
		return nil, "", false, errors.New("google identity has no sub")
	}
	u, err = s.repo.GetUserByGoogleSub(ctx, id.Sub)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return nil, "", false, fmt.Errorf("get user by google sub: %w", err)
	}
	if u == nil {
		if u, created, err = s.linkOrCreate(ctx, id, allowSignup); err != nil {
			return nil, "", false, err
		}
	}
	token, err = s.createSession(ctx, u.ID)
	if err != nil {
		return nil, "", false, err
	}
	return u, token, created, nil
}

// linkOrCreate finds the account for a Google identity that isn't linked to
// any yet.
func (s *Service) linkOrCreate(ctx context.Context, id GoogleIdentity, allowSignup bool) (*User, bool, error) {
	if !id.EmailVerified {
		return nil, false, ErrEmailUnverified
	}
	email, err := normalizeEmail(id.Email)
	if err != nil {
		return nil, false, err
	}

	u, err := s.repo.GetUserByEmail(ctx, email)
	switch {
	case err == nil:
		if u.GoogleSub != "" {
			return nil, false, ErrEmailTaken
		}
		if err := s.repo.LinkGoogleSub(ctx, u.ID, id.Sub); errors.Is(err, ErrNotFound) {
			// Linked by a concurrent sign-in since the lookup.
			return nil, false, ErrEmailTaken
		} else if err != nil {
			return nil, false, fmt.Errorf("link google account: %w", err)
		}
		u.GoogleSub = id.Sub
		return u, false, nil
	case !errors.Is(err, ErrNotFound):
		return nil, false, fmt.Errorf("get user: %w", err)
	}

	if !allowSignup {
		return nil, false, ErrSignupClosed
	}
	u = &User{ID: uuid.NewString(), Email: email, GoogleSub: id.Sub, CreatedAt: s.now()}
	if err := s.repo.CreateUser(ctx, u); err != nil {
		if errors.Is(err, ErrEmailTaken) {
			return nil, false, ErrEmailTaken
		}
		return nil, false, fmt.Errorf("create user: %w", err)
	}
	return u, true, nil
}

// EnsureUser returns the account with the given email, creating it if needed.
// An account it creates has no Google account linked. It backs the
// development auto-login; see StartSession.
func (s *Service) EnsureUser(ctx context.Context, email string) (*User, error) {
	email, err := normalizeEmail(email)
	if err != nil {
		return nil, err
	}
	u, err := s.repo.GetUserByEmail(ctx, email)
	if err == nil {
		return u, nil
	}
	if !errors.Is(err, ErrNotFound) {
		return nil, fmt.Errorf("get user: %w", err)
	}
	u = &User{ID: uuid.NewString(), Email: email, CreatedAt: s.now()}
	if err := s.repo.CreateUser(ctx, u); err != nil {
		return nil, fmt.Errorf("create user: %w", err)
	}
	return u, nil
}

// StartSession logs a user in without checking credentials and returns the
// raw session token. Only the development auto-login may use it.
func (s *Service) StartSession(ctx context.Context, userID string) (string, error) {
	return s.createSession(ctx, userID)
}

// Logout deletes the session backing the given raw token, if any.
func (s *Service) Logout(ctx context.Context, token string) error {
	if err := s.repo.DeleteSession(ctx, hashToken(token)); err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	return nil
}

// Authenticate returns the user owning a live session for the given raw
// token, or ErrNotFound.
func (s *Service) Authenticate(ctx context.Context, token string) (*User, error) {
	if token == "" {
		return nil, ErrNotFound
	}
	return s.repo.GetSessionUser(ctx, hashToken(token), s.now())
}

// DeleteExpiredSessions removes sessions past their expiry and reports how
// many were deleted. Expired sessions are already rejected by Authenticate;
// this only keeps the table from growing forever.
func (s *Service) DeleteExpiredSessions(ctx context.Context) (int64, error) {
	return s.repo.DeleteExpiredSessions(ctx, s.now())
}

func (s *Service) createSession(ctx context.Context, userID string) (string, error) {
	token, err := generateToken()
	if err != nil {
		return "", fmt.Errorf("generate token: %w", err)
	}
	now := s.now()
	if err := s.repo.CreateSession(ctx, &Session{
		ID:        hashToken(token),
		UserID:    userID,
		CreatedAt: now,
		ExpiresAt: now.Add(SessionTTL),
	}); err != nil {
		return "", fmt.Errorf("create session: %w", err)
	}
	return token, nil
}

func normalizeEmail(email string) (string, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email {
		return email, ErrInvalidEmail
	}
	return email, nil
}

func generateToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}
