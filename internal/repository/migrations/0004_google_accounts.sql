-- Accounts sign in with Google; passwords are gone. google_sub is Google's
-- stable user id ("sub"). Accounts made before Google sign-in have none until
-- their first Google login, which links them by verified email.
--
-- ALTER rather than recreating users: sessions and decks reference it, and
-- foreign_keys is on for every connection (it's in the DSN).

ALTER TABLE users DROP COLUMN password_hash;
ALTER TABLE users ADD COLUMN google_sub TEXT;

-- NULLs are distinct in a UNIQUE index, so unlinked accounts don't collide.
CREATE UNIQUE INDEX idx_users_google_sub ON users(google_sub);
