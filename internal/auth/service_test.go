package auth

import (
	"context"
	"errors"
	"testing"
	"time"
)

type fakeRepo struct {
	users    map[string]*User // by email
	sessions map[string]*Session
}

func newFakeRepo() *fakeRepo {
	return &fakeRepo{users: map[string]*User{}, sessions: map[string]*Session{}}
}

func (r *fakeRepo) CreateUser(ctx context.Context, u *User) error {
	if _, ok := r.users[u.Email]; ok {
		return ErrEmailTaken
	}
	if u.GoogleSub != "" {
		if _, err := r.GetUserByGoogleSub(ctx, u.GoogleSub); err == nil {
			return ErrEmailTaken
		}
	}
	r.users[u.Email] = u
	return nil
}

func (r *fakeRepo) GetUserByGoogleSub(ctx context.Context, sub string) (*User, error) {
	for _, u := range r.users {
		if u.GoogleSub == sub {
			return u, nil
		}
	}
	return nil, ErrNotFound
}

func (r *fakeRepo) LinkGoogleSub(ctx context.Context, userID, sub string) error {
	for _, u := range r.users {
		if u.ID == userID && u.GoogleSub == "" {
			u.GoogleSub = sub
			return nil
		}
	}
	return ErrNotFound
}

func (r *fakeRepo) GetUserByEmail(ctx context.Context, email string) (*User, error) {
	u, ok := r.users[email]
	if !ok {
		return nil, ErrNotFound
	}
	return u, nil
}

func (r *fakeRepo) CreateSession(ctx context.Context, s *Session) error {
	r.sessions[s.ID] = s
	return nil
}

func (r *fakeRepo) GetSessionUser(ctx context.Context, tokenHash string, now time.Time) (*User, error) {
	s, ok := r.sessions[tokenHash]
	if !ok || !s.ExpiresAt.After(now) {
		return nil, ErrNotFound
	}
	for _, u := range r.users {
		if u.ID == s.UserID {
			return u, nil
		}
	}
	return nil, ErrNotFound
}

func (r *fakeRepo) DeleteSession(ctx context.Context, tokenHash string) error {
	delete(r.sessions, tokenHash)
	return nil
}

func (r *fakeRepo) DeleteExpiredSessions(ctx context.Context, now time.Time) (int64, error) {
	var n int64
	for k, s := range r.sessions {
		if !s.ExpiresAt.After(now) {
			delete(r.sessions, k)
			n++
		}
	}
	return n, nil
}

func newTestService(now time.Time) (*Service, *fakeRepo) {
	repo := newFakeRepo()
	svc := NewService(repo)
	svc.now = func() time.Time { return now }
	return svc, repo
}

var t0 = time.Date(2026, 10, 20, 12, 0, 0, 0, time.UTC)

var ashGoogle = GoogleIdentity{Sub: "google-ash", Email: "Ash@Example.com", EmailVerified: true}

// login signs in as id with signups open, failing the test on error.
func login(t *testing.T, svc *Service, id GoogleIdentity) (*User, string) {
	t.Helper()
	u, token, _, err := svc.LoginWithGoogle(context.Background(), id, true)
	if err != nil {
		t.Fatalf("LoginWithGoogle(%+v): %v", id, err)
	}
	return u, token
}

func TestLoginWithGoogle_CreatesUserAndSession(t *testing.T) {
	svc, repo := newTestService(t0)
	ctx := context.Background()

	u, token, created, err := svc.LoginWithGoogle(ctx, ashGoogle, true)
	if err != nil {
		t.Fatalf("LoginWithGoogle: %v", err)
	}
	if !created {
		t.Error("created = false for a new account")
	}
	if u.Email != "ash@example.com" || u.GoogleSub != "google-ash" {
		t.Errorf("user = %+v, want normalized email and the Google sub", u)
	}
	if token == "" {
		t.Fatal("empty token")
	}
	if _, ok := repo.sessions[token]; ok {
		t.Error("raw token stored as session ID; only its hash may be persisted")
	}
	got, err := svc.Authenticate(ctx, token)
	if err != nil || got.ID != u.ID {
		t.Errorf("Authenticate = %+v, %v, want %q", got, err, u.ID)
	}
}

func TestLoginWithGoogle_SameGoogleAccount(t *testing.T) {
	svc, repo := newTestService(t0)
	first, _ := login(t, svc, ashGoogle)

	// Google lets people change their address; the sub stays.
	moved := ashGoogle
	moved.Email = "ketchum@example.com"
	u, _, created, err := svc.LoginWithGoogle(context.Background(), moved, false)
	if err != nil || created || u.ID != first.ID {
		t.Errorf("second login = %+v, created %v, %v; want the first account", u, created, err)
	}
	if len(repo.users) != 1 {
		t.Errorf("%d users, want 1", len(repo.users))
	}
}

func TestLoginWithGoogle_LinksExistingAccountByEmail(t *testing.T) {
	svc, _ := newTestService(t0)
	ctx := context.Background()
	// An account from before Google sign-in: no sub.
	old, err := svc.EnsureUser(ctx, "ash@example.com")
	if err != nil {
		t.Fatalf("EnsureUser: %v", err)
	}

	// Signups closed: linking an existing account isn't a signup.
	u, _, created, err := svc.LoginWithGoogle(ctx, ashGoogle, false)
	if err != nil || created || u.ID != old.ID {
		t.Fatalf("LoginWithGoogle = %+v, created %v, %v; want the existing account", u, created, err)
	}
	if u.GoogleSub != ashGoogle.Sub {
		t.Errorf("GoogleSub = %q, want it linked", u.GoogleSub)
	}

	// Another Google account with the same address can't take it over.
	other := GoogleIdentity{Sub: "google-impostor", Email: "ash@example.com", EmailVerified: true}
	if _, _, _, err := svc.LoginWithGoogle(ctx, other, true); !errors.Is(err, ErrEmailTaken) {
		t.Errorf("other Google account: err = %v, want ErrEmailTaken", err)
	}
}

func TestLoginWithGoogle_UnverifiedEmail(t *testing.T) {
	svc, repo := newTestService(t0)
	ctx := context.Background()
	if _, err := svc.EnsureUser(ctx, "ash@example.com"); err != nil {
		t.Fatalf("EnsureUser: %v", err)
	}
	unverified := ashGoogle
	unverified.EmailVerified = false
	if _, _, _, err := svc.LoginWithGoogle(ctx, unverified, true); !errors.Is(err, ErrEmailUnverified) {
		t.Errorf("existing email: err = %v, want ErrEmailUnverified", err)
	}
	unverified.Email = "misty@example.com"
	if _, _, _, err := svc.LoginWithGoogle(ctx, unverified, true); !errors.Is(err, ErrEmailUnverified) {
		t.Errorf("new email: err = %v, want ErrEmailUnverified", err)
	}
	if len(repo.users) != 1 || repo.users["ash@example.com"].GoogleSub != "" {
		t.Errorf("users changed: %+v", repo.users)
	}
}

func TestLoginWithGoogle_SignupClosed(t *testing.T) {
	svc, repo := newTestService(t0)
	if _, _, _, err := svc.LoginWithGoogle(context.Background(), ashGoogle, false); !errors.Is(err, ErrSignupClosed) {
		t.Errorf("err = %v, want ErrSignupClosed", err)
	}
	if len(repo.users) != 0 {
		t.Errorf("%d users created", len(repo.users))
	}
}

func TestLoginWithGoogle_Invalid(t *testing.T) {
	svc, _ := newTestService(t0)
	ctx := context.Background()
	if _, _, _, err := svc.LoginWithGoogle(ctx, GoogleIdentity{Email: "ash@example.com", EmailVerified: true}, true); err == nil {
		t.Error("no sub: want an error")
	}
	bad := GoogleIdentity{Sub: "google-x", Email: "not-an-email", EmailVerified: true}
	if _, _, _, err := svc.LoginWithGoogle(ctx, bad, true); !errors.Is(err, ErrInvalidEmail) {
		t.Errorf("bad email: err = %v, want ErrInvalidEmail", err)
	}
}

func TestAuthenticate_ExpiredSession(t *testing.T) {
	svc, _ := newTestService(t0)
	ctx := context.Background()
	_, token := login(t, svc, ashGoogle)

	svc.now = func() time.Time { return t0.Add(SessionTTL) }
	if _, err := svc.Authenticate(ctx, token); !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v, want ErrNotFound for expired session", err)
	}
}

func TestLogout_RevokesSession(t *testing.T) {
	svc, _ := newTestService(t0)
	ctx := context.Background()
	_, token := login(t, svc, ashGoogle)
	if err := svc.Logout(ctx, token); err != nil {
		t.Fatalf("Logout: %v", err)
	}
	if _, err := svc.Authenticate(ctx, token); !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v, want ErrNotFound after logout", err)
	}
}

func TestDeleteExpiredSessions(t *testing.T) {
	svc, repo := newTestService(t0)
	ctx := context.Background()
	login(t, svc, ashGoogle)

	if n, _ := svc.DeleteExpiredSessions(ctx); n != 0 {
		t.Errorf("deleted %d live sessions", n)
	}
	svc.now = func() time.Time { return t0.Add(SessionTTL + time.Second) }
	if n, _ := svc.DeleteExpiredSessions(ctx); n != 1 {
		t.Errorf("deleted %d sessions, want 1", n)
	}
	if len(repo.sessions) != 0 {
		t.Errorf("%d sessions remain", len(repo.sessions))
	}
}

func TestAuthenticate_EmptyToken(t *testing.T) {
	svc, _ := newTestService(t0)
	if _, err := svc.Authenticate(context.Background(), ""); !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v, want ErrNotFound", err)
	}
}

func TestEnsureUser(t *testing.T) {
	svc, repo := newTestService(t0)
	ctx := context.Background()

	u, err := svc.EnsureUser(ctx, "Dev@Poketools.local")
	if err != nil {
		t.Fatalf("EnsureUser: %v", err)
	}
	again, err := svc.EnsureUser(ctx, "dev@poketools.local")
	if err != nil || again.ID != u.ID {
		t.Errorf("second EnsureUser = %+v, %v, want the same user", again, err)
	}
	if len(repo.users) != 1 {
		t.Errorf("%d users, want 1", len(repo.users))
	}
	if u.GoogleSub != "" {
		t.Errorf("dev user has Google sub %q", u.GoogleSub)
	}

	token, err := svc.StartSession(ctx, u.ID)
	if err != nil {
		t.Fatalf("StartSession: %v", err)
	}
	if got, err := svc.Authenticate(ctx, token); err != nil || got.ID != u.ID {
		t.Errorf("Authenticate = %+v, %v, want the dev user", got, err)
	}

	if _, err := svc.EnsureUser(ctx, "not-an-email"); !errors.Is(err, ErrInvalidEmail) {
		t.Errorf("err = %v, want ErrInvalidEmail", err)
	}
}

func TestEnsureUser_KeepsExistingAccount(t *testing.T) {
	svc, _ := newTestService(t0)
	ctx := context.Background()
	ash, _ := login(t, svc, ashGoogle)
	if u, err := svc.EnsureUser(ctx, "ash@example.com"); err != nil || u.ID != ash.ID {
		t.Errorf("EnsureUser = %+v, %v, want the existing account", u, err)
	}
	if u, _ := login(t, svc, ashGoogle); u.ID != ash.ID {
		t.Errorf("login after EnsureUser = %q, want %q", u.ID, ash.ID)
	}
}
