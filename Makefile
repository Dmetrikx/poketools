BINARY  := poketools
MODULE  := github.com/dariomendez/poketools
# The newest release that runs on the Go version in go.mod. CI uses it too
# (make lint-go).
STATICCHECK := honnef.co/go/tools/cmd/staticcheck@v0.7.0
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)

.PHONY: dev dev-backend dev-frontend build build-backend build-frontend sqlc catalog samples test test-v \
	test-frontend lint lint-go check e2e shot deploy-check deploy-status deploy-logs wipe-prod-users kill-stale clean help

# ── Development ────────────────────────────────────────────────────────────────

dev: ## Run backend and frontend concurrently
	$(MAKE) -j2 dev-backend dev-frontend

# Builds and execs rather than `go run`. `go run` spawns the compiled binary
# as a CHILD, and on Ctrl-C that child routinely survives and keeps holding
# :8080. The next `make dev` then fails to bind, exits, and leaves you talking
# to a stale server from the previous run — while Vite happily keeps serving
# the frontend so everything looks fine.
#
# `exec` replaces the shell with the server, so Ctrl-C reaches it directly and
# graceful shutdown actually runs.
#
# DEV_USER logs the browser in automatically, as a user that gets the sample
# decks whenever it has none. Set only here, never in production.
# `DEV_USER= make dev` turns it off.
dev-backend: ## Run the Go API server, auto-logged in as a dev user
	@lsof -ti:$${PORT:-8080} >/dev/null 2>&1 && { \
		echo ""; \
		echo "  ERROR: port $${PORT:-8080} is already in use."; \
		echo "  Most likely a leftover server from a previous run:"; \
		echo ""; \
		echo "      make kill-stale"; \
		echo ""; \
		exit 1; \
	} || true
	@go build -o bin/$(BINARY) ./cmd/server && \
		DEV_USER="$${DEV_USER-dev@poketools.local}" \
		exec ./bin/$(BINARY)

dev-frontend: ## Run the Vite dev server
	cd web && npm run dev

# ── Build ──────────────────────────────────────────────────────────────────────

build: build-frontend build-backend ## Build everything (frontend first, embedded in binary)

build-frontend:
	cd web && npm run build

build-backend:
	go build -ldflags "-X $(MODULE)/internal/version.Version=$(VERSION)" -o bin/$(BINARY) ./cmd/server

# ── Code Generation ────────────────────────────────────────────────────────────

sqlc: ## Regenerate sqlc query code
	sqlc generate

# Rebuilds the simulator's card catalog (web/src/game/catalog) from the LAIC
# 2026-27 decklists and the Standard events after it, Limitless card pages and
# TCGdex. Ids are stable across rebuilds. Output is committed; never runs in
# CI. Responses are cached in web/scripts/.cache: ARGS=--refresh refetches,
# ARGS=--accept writes even if an existing id disappeared.
catalog: ## Rebuild the matchup simulator card catalog
	cd web && npm run catalog -- $(ARGS)

samples: ## Rebuild the sample decks new accounts start with (after make catalog)
	cd web && npm run samples -- $(ARGS)

# ── Testing ────────────────────────────────────────────────────────────────────

# -race is on by default: the session cleanup ticker and request handlers share
# the database pool, so data races are the failure mode most likely to reach
# production undetected.
test: ## Run all Go and frontend tests
	go test -race ./...
	cd web && npm test

test-v: ## Run all Go tests (verbose)
	go test -race -v ./...

test-frontend: ## Run the frontend (vitest) tests
	cd web && npm test

lint: lint-go ## Lint Go (vet, staticcheck) and the frontend (ESLint)
	cd web && npm run lint

lint-go:
	go vet ./...
	go run $(STATICCHECK) ./...

# The inner loop. It leaves out -race, the game fuzz (most of vitest's time),
# the production build and the browser tests; `make deploy-check` runs them.
check: lint ## Fast check while working: lint, types, tests (no -race, no game fuzz)
	go test ./...
	cd web && npx tsc --noEmit && npm test -- --exclude '**/fuzz.test.ts'

# Runs against bin/poketools on its own port (8090) and a throwaway database,
# offline, so it's safe next to `make dev`. Installing Chromium does nothing
# when it's already there.
e2e: build ## Run the browser (Playwright) tests (ARGS="play --headed" etc.)
	cd web && npx playwright install chromium && npm run e2e -- $(ARGS)

# Needs a running server (`make dev`); BASE= picks another one. OUT is
# relative to the repo root. ARGS: see web/scripts/shot.ts.
BASE ?= http://localhost:5173
OUT  ?= web/test-results/shot.png
shot: ## Screenshot the running app (URL=/ OUT=shot.png ARGS="--viewport 390x844")
	@mkdir -p "$(dir $(OUT))"
	@cd web && BASE="$(BASE)" npm run --silent shot -- "$(or $(URL),/)" "$(abspath $(OUT))" $(ARGS)

# ── Deployment ────────────────────────────────────────────────────────────────
#
# There is exactly one path to production: push to main. CI runs, and when it
# passes .github/workflows/fly-deploy.yml deploys that commit. Deliberately no
# `make deploy` — two paths that can disagree about what is running is worse
# than one slow one.

deploy-check: ## Verify the working tree is ready to be pushed to main
	@echo "==> tests"
	@go test -race ./...
	@echo "==> lint"
	@$(MAKE) lint
	@echo "==> frontend"
	@cd web && npm test
	@echo "==> build and browser tests"
	@$(MAKE) e2e
	@echo "==> git"
	@test -z "$$(git status --porcelain)" || { echo "working tree is dirty"; exit 1; }
	@echo
	@echo "Ready. Push to main to deploy."

deploy-status: ## Show the deployed app's status
	fly status

deploy-logs: ## Tail production logs
	fly logs

# The one target that changes production data: deletes every account on the
# Fly deploy, and with it (ON DELETE CASCADE) every session, deck, entry and
# cover. Only an exact "yes" goes ahead; anything else, or no terminal to
# answer from, aborts. The wipe runs inside the binary (`poketools
# wipe-users`, cmd/server/wipe.go), since the image has no sqlite3. The
# machine scales to zero and `fly ssh console` needs it running, so a health
# check wakes it first.
FLY_APP := poketools-k5-rwq
wipe-prod-users: ## Delete EVERY account (and its decks) on the Fly deploy, after a yes/no prompt
	@printf "Delete every user, deck and session on $(FLY_APP)? [yes/no] "; \
		read ans || ans=; \
		[ "$$ans" = "yes" ] || { echo "Aborted."; exit 1; }
	@curl -fsS -o /dev/null https://$(FLY_APP).fly.dev/health
	fly ssh console -a $(FLY_APP) -C "/app/poketools wipe-users"

# ── Utilities ─────────────────────────────────────────────────────────────────

kill-stale: ## Kill a leftover dev server holding the HTTP port
	@pids=$$(lsof -ti:$${PORT:-8080}); \
	if [ -n "$$pids" ]; then \
		echo "killing $$pids on port $${PORT:-8080}"; kill -9 $$pids; \
	else \
		echo "nothing listening on port $${PORT:-8080}"; \
	fi

clean: ## Remove build artifacts
	rm -rf bin/ web/dist/

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-20s\033[0m %s\n", $$1, $$2}'
