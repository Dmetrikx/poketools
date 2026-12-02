-- name: CreateUser :exec
INSERT INTO users (id, email, google_sub, created_at)
VALUES (?, ?, ?, ?);

-- name: GetUserByEmail :one
SELECT id, email, created_at, google_sub
FROM users
WHERE email = ?;

-- name: GetUserByGoogleSub :one
SELECT id, email, created_at, google_sub
FROM users
WHERE google_sub = ?;

-- name: LinkGoogleSub :execrows
UPDATE users
SET google_sub = ?
WHERE id = ? AND google_sub IS NULL;

-- name: DeleteAllUsers :execrows
DELETE FROM users;
