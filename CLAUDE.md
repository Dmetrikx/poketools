# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

**Poketools** is a multi-user Pokémon TCG deck builder (accounts through Google sign-in): import decklists (PTCG Live, Limitless) and play any two decks against each other in the **matchup simulator** (`/play`), a full-rules engine for the cards played at LAIC 2026-27 and the Standard events after it. The simulator is the core feature. Decks can also be edited and given custom card art and two cover cards. There's deliberately no export. It's a Go REST API with a React + TypeScript SPA embedded in the binary, SQLite on a Fly.io volume.

It follows the same layout and conventions as the user's other projects started from go-fly-template (calendario, necroLog, palTracker). When in doubt, match necroLog.

## Quick Start Commands

```bash
make dev              # Run backend + frontend (port 8080 + 5173), auto-logged in with sample decks
                      # (DEV_USER= make dev: the login page; needs GOOGLE_CLIENT_ID/SECRET, e.g. in .env, to sign in)
make dev-backend      # Build + exec the Go API server (refuses if :8080 is taken)
make dev-frontend     # Vite dev server only (port 5173)
make kill-stale       # Kill a leftover dev server holding :8080
make check            # Fast check while working: lint, types, tests (no -race, no game fuzz)
make lint             # go vet, staticcheck, ESLint
make test             # All Go tests (with -race), then the frontend (vitest) tests
make test-frontend    # Frontend tests only: catalog, engine, effects, every card, fuzz
make e2e              # Build, then the browser (Playwright) tests (ARGS="play --headed")
make shot             # Screenshot the running app (URL=/ OUT=shot.png ARGS="--viewport 390x844")
make catalog          # Rebuild the simulator's card catalog (ARGS=--refresh refetches)
make samples          # Rebuild the sample decks new accounts start with (after make catalog)
make sqlc             # Regenerate sqlc query code after modifying SQL
make build            # Production build (frontend compiled into binary, version via ldflags)
make deploy-check     # Go tests + lint + frontend tests + build + browser tests + clean tree: ready to push to main
make deploy-status    # fly status
make deploy-logs      # fly logs
make wipe-prod-users  # Delete every account (and its decks) on Fly; asks yes/no first
```

## Architecture

### Technology Stack
- **Backend**: Go 1.25 with chi router
- **Database**: SQLite (modernc/sqlite, CGO-free), sqlc for queries, numbered migrations
- **Auth**: sign in with Google only (OAuth code flow with PKCE, `golang.org/x/oauth2`), server-side sessions (hashed tokens in SQLite)
- **Card data**: TCGdex API with in-memory 15-minute cache
- **Frontend**: React 18 + TypeScript + Vite, CSS modules

### Invariants

- **Every deck query is scoped by `user_id`.** A deck that belongs to someone else must be indistinguishable from one that doesn't exist (`deck.ErrNotFound` → 404). Entry mutations are scoped by `deck_id` *and* the service checks deck ownership first, so a user can't reach another user's entry by pairing it with their own deck ID. `internal/server/router_test.go` (`TestAPI_DecksAreIsolatedPerUser`) enforces this: extend it when adding deck/entry endpoints.
- **Handlers get the user from the context**, via `userID(r)` in `internal/api/auth_middleware.go` (backed by `auth.UserFrom`). Never accept a user ID from the request body or query.
- **Migrations are immutable.** Files in `internal/repository/migrations/` are checksummed into `schema_migrations`; editing one that has run anywhere is a startup error. Add a new `NNNN_name.sql` instead.
- **Timestamps are INTEGER epoch milliseconds (UTC)** in the database. The domain uses `time.Time`; the sqlite adapters convert (`UnixMilli` / `time.UnixMilli(...).UTC()`).
- **SQLite pragmas go in the DSN** (`repository.Open`), never `db.Exec`. `foreign_keys` and `busy_timeout` are per-connection; Exec only configures one pooled connection.
- **The `/*` SPA route stays outside `RequireAuth`.** The login page is served by it. And its fallback rewrites to `/`, not `/index.html` (FileServer redirects `/index.html` → `./`, which loops on nested routes).
- **Only `sha256(token)` is stored for sessions.** The raw token exists only in the `poketools_session` cookie (HttpOnly, SameSite=Lax, Secure outside development).
- **Google sign-in redirects only within the site.** `next` goes through `safeNext` (`auth_handler.go`): a path, never `//host` or `/\host`. The callback checks the `state` against the short-lived `poketools_oauth` cookie (path `/api/auth/google`) set by `/google/login`, which also holds the PKCE verifier. Accounts are found by `google_sub`, else an unlinked account with the same *verified* email is linked (how pre-Google accounts carry over), else one is created if `ALLOW_SIGNUP`. Outside development the server refuses to start without `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.
- **Auto-login needs `DEV_USER` *and* `ENV=development`.** `ENV` defaults to development, so `DEV_USER` must never have a default in the code or be set in `fly.toml` or the Dockerfile; only `make dev-backend` sets it. `config.Load` clears `DevUser` in any other environment. `auth.Service.StartSession` checks no credentials: only the dev auto-login in `AuthHandler.Me` may call it.
- **Secrets go through `fly secrets set`**, never `[env]` in fly.toml. Never bulk-import a `.env` into fly secrets.

### Key Design Decisions

**Handler package placement**: HTTP handlers live in `internal/api/`, not in domain packages. Format packages import deck types, so handlers in `deck` would create an import cycle. Keep handlers thin.

**Interfaces live with their consumer**: `deck.Repository` and `auth.Repository` are defined in the domain package; `internal/repository/sqlite/*_repository.go` implements them. Tests use fakes, not mocks.

**Code generation**: sqlc reads the schema from `internal/repository/migrations/` and queries from `internal/repository/sqlite/queries/`. **Never edit** `*.sql.go`; change the SQL and run `make sqlc`.

**Format system**: `internal/format/formatter.go` defines `DeckFormatter` (`Import` / `Export`). Each format is its own package; selection is `formatterFor()` in `internal/api/deck_handler.go`.

**Card data**: `pkg/tcgdex/` is a self-contained client + cache. Decklists name cards by PTCG Live set code + number ("Arven SVI 166"); `card.Service.Resolve` maps the code to a TCGdex set through its `abbreviation.official` (`SVI` → `sv01`), then tries `{set}-{number}`, the zero-padded `{set}-{001}` (SV onward), and for gallery numbers `{set}tg-TG01` / `{set}gg-GG01`. Basic energy with an unknown code falls back to a `swsh` print by type. Imports store the result as each entry's `cardId` (`deck.Service.ResolveCardIDs`, through the `deck.CardResolver` interface); lookup failures leave it empty rather than fail the import. Basic energy always resolves to the `swsh` set for images. `Search` drops TCG Pocket cards (the `tcgp` series).

### Dependency Injection Flow
```
cmd/server/main.go
  ├─ config.Load()
  ├─ repository.Open() + repository.Migrate()
  ├─ auth.NewService(sqlitedb.NewUserRepository(db))
  ├─ auth.NewGoogle(cfg.GoogleClientID, cfg.GoogleClientSecret, cfg.PublicURL)  # required outside development
  ├─ api.NewAuthHandler(authSvc, google, cfg.AllowSignup, cfg.IsDevelopment())
  ├─ card.NewService(tcgdex.New()) → api.NewCardHandler
  ├─ deck.NewService(sqlitedb.NewDeckRepository(db), cardSvc) → api.NewDeckHandler
  ├─ authHandler.OnSignup → sampledecks.Seed  # every new account gets the sample decks
  ├─ if cfg.DevUser: authSvc.EnsureUser → authHandler.SetDevUser → sampledecks.Seed
  ├─ go cleanupSessions(ctx, authSvc)      # hourly expired-session purge
  └─ server.NewRouter(authSvc, authHandler, deckHandler, cardHandler) → server.New().Start()
```

## Project Structure

```
cmd/server/main.go                   # Entry point, wiring, session cleanup ticker
cmd/server/wipe.go                   # `poketools wipe-users` (make wipe-prod-users)

internal/
  api/                               # HTTP handlers (thin)
    auth_handler.go                  # Google login + callback, logout, me; session + OAuth cookies
    auth_middleware.go               # RequireAuth, userID(r)
    deck_handler.go                  # Deck CRUD, entries, covers, import (+ reviewed art)
    card_handler.go                  # Card search + detail
    response.go                      # writeJSON / writeError
  auth/                              # Accounts domain
    auth.go                          # User, Session, errors, WithUser/UserFrom
    service.go                       # LoginWithGoogle, Logout, Authenticate, Repository
    google.go                        # Google OAuth client (code exchange, userinfo)
  card/                              # Card domain (proxies TCGdex)
  config/config.go                   # PORT, DATABASE_PATH, ENV, PUBLIC_URL, GOOGLE_*, ALLOW_SIGNUP, DEV_USER; fills unset ones from .env
  deck/                              # Deck domain
    deck.go                          # Deck, CardEntry, Section, ErrNotFound
    service.go                       # Service + Repository (all methods take userID)
  sampledecks/                       # Sample decks for new accounts and the dev user (decks.json, embedded; make samples)
  format/                            # DeckFormatter + ptcglive/, limitless/
  repository/
    db.go                            # Open (DSN pragmas), Migrate (checksummed runner)
    migrations/NNNN_*.sql            # Schema, applied in order (immutable once applied)
    sqlite/
      queries/*.sql                  # sqlc input
      deck_repository.go             # deck.Repository implementation
      user_repository.go             # auth.Repository implementation
      *.sql.go, models.go            # sqlc-generated (DO NOT EDIT)
  server/
    router.go                        # Public auth routes, RequireAuth group, SPA
    router_test.go                   # End-to-end API tests over a real SQLite DB
    server.go                        # http.Server with timeouts, graceful shutdown
  version/version.go                 # Build version (ldflags, VCS fallback)

pkg/tcgdex/                          # TCGdex client + 15-minute cache

web/src/
  api/                               # client.ts (fetch wrapper, 401 event), auth.ts, decks.ts, cards.ts
  hooks/                             # useAuth, useDecks, useDeck, useCardSearch, useCardImages, useDeckCovers, useDebounce, useTitle (tab title), useGame
  pages/                             # LoginPage, HomePage, DeckEditorPage, PlayPage (lazy)
  components/game/                   # Matchup simulator: MatchupSetup (deck picker), Table, Playmat, PlayingCard (flip), Zones, Hand, PokemonInPlay, ActionPopover, PromptLayer, Announcer, overlays; pure helpers perspective/targets/promptPicks/diff (+ tests)
  game/                              # Matchup simulator (pure TS, no React): see "Matchup Simulator"
    catalog/                         # Generated card data (cards.json, aliases.json, prints.json, fixtures/) + resolve.ts
    engine/                          # Rules: state, steps, actions, legalActions, attack, turn, modifiers, events
    effects/                         # Authoring API: ops, selectors
    cards/                           # One definition per card: trainers/, energy.ts, pokemon/, pending.ts
    db.ts                            # Catalog + registered definitions (the game's Db)
    headless.ts                      # The simulator for programs: Sim, views, sampled worlds (used by prizemap)
  cards/canon.ts                     # Canonical card + art for any known print (prints.json, lazy)
  deck/order.ts                      # Decklist sort, deck signature (invalidates saved games)
  deck/covers.ts                     # Default cover pick (highest HP) + slot swap
  components/layout/                 # AppShell, Navbar (user email + logout)
  components/deck/                   # ImportDeckModal, DeckGalleryView, CardImageModal (art picker), covers
  components/card/
  types/                             # auth.ts, deck.ts, card.ts
```

## Database

Schema lives in `internal/repository/migrations/`, applied on startup by `repository.Migrate`:
- `0001_init.sql`: baseline decks/entries (drops pre-runner tables)
- `0002_accounts.sql`: users, sessions, and decks recreated with `user_id`
- `0003_deck_covers.sql`: up to two cover cards per deck
- `0004_google_accounts.sql`: drops `password_hash`, adds `google_sub` (unique; NULL until the first Google sign-in)

**Tables**:
- `users(id, email UNIQUE COLLATE NOCASE, created_at, google_sub UNIQUE NULL)`
- `sessions(id = sha256(token), user_id → users, created_at, expires_at)`
- `decks(id, user_id → users, name, format, created_at, updated_at)`
- `deck_entries(id, deck_id → decks, card_id, name, set_code, number, count, section, position, image_url)`, where `section ∈ pokemon | trainer | energy`
- `deck_covers(deck_id → decks, slot ∈ 0 | 1, entry_id → deck_entries)`: a deleted entry takes its cover with it

All foreign keys `ON DELETE CASCADE`.

**Changing the schema**: add `internal/repository/migrations/NNNN_name.sql`, run `make sqlc`, update the adapter in `internal/repository/sqlite/`. SQLite can't `ADD COLUMN ... NOT NULL` without a default (or with a FK + non-null default); recreate the table instead.

**sqlc pitfalls**: use `:execrows` for scoped UPDATE/DELETE so the adapter can map 0 rows to `ErrNotFound` (see `rowsAffected` in `deck_repository.go`).

## API Routes

**Public**
- `GET /api/auth/google/login?next=` → 302 to Google (404 if Google isn't configured)
- `GET /api/auth/google/callback` → 302 to `next` with the session cookie; a new account starts with the sample decks. Failures → `/?login=cancelled|expired|closed|unverified|taken|failed`, which `LoginPage` explains
- `POST /api/auth/logout` → 204, clears cookie
- `GET /api/auth/me` → 200 `{user | null, google, allowSignup}` (never 401); with `DEV_USER` set, a visitor without a live session is logged in as that user (a live session for any account is kept)
- `GET /health` → `200 "ok"`
- `GET /*` → SPA

**Behind `RequireAuth`** (401 without a valid session)
- `GET|POST /api/decks`, `POST /api/decks/import?format=ptcglive|limitless` `{text, name?, save?, imageUrls?}`: `save:false` returns a preview; `imageUrls` lines up by index with the parsed entries (400 if longer)
- `GET|PUT|DELETE /api/decks/{id}`, `PUT /api/decks/{id}/covers` `{entryIds}` (≤ 2 of the deck's entries)
- `POST /api/decks/{id}/entries`, `PUT|DELETE /api/decks/{id}/entries/{eid}`, `PUT /api/decks/{id}/entries/{eid}/art`, `PUT /api/decks/{id}/entries/{eid}/section` `{section}`
- `GET /api/cards/search?q=&set=` (no TCG Pocket cards), `GET /api/cards/resolve?set=&number=&name=` → `{id}` or 404, `GET /api/cards/{id}`

## Testing

Standard library `testing` only, with fakes over mocks. `make test` runs with `-race`.

- `internal/auth/service_test.go`: `LoginWithGoogle` (new, linked, linked by verified email, closed signups) against a fake repository with an injectable clock; `google_test.go`: the OAuth client against an `httptest` Google
- `internal/server/router_test.go`: the real router over a temp SQLite DB with cookie-jar clients and an offline `fakeTCGdex`; covers Google sign-in through a `fakeGoogle` (callback state, safe `next`, closed signups, not configured), dev auto-login, sample decks on signup, isolation between users, deck covers, import card resolution, and the SPA fallback
- `internal/card/service_test.go`: `Resolve` ID candidates and Pocket filtering against a fake TCGdex; `pkg/tcgdex/client_test.go`: the client against `httptest`
- `internal/config/config_test.go`: dev settings are off by default and cleared outside development; `.env` fills only unset variables and never sets `DEV_USER`
- `internal/sampledecks/sampledecks_test.go`: seeds the embedded sample decks into a temp SQLite DB, offline (60 cards and two Pokémon covers each); never adds to existing decks; bad input fails before anything is saved. `web/src/game/catalog/samples.test.ts` checks every sample deck still resolves in the catalog
- `internal/repository/db_test.go`: migration runner, pragma-per-connection, pre-runner schema replacement, 0004 keeping existing users
- `internal/format/*/parser_test.go`: import + roundtrip per format
- `web/src/components/game/*.test.ts`: the table's pure helpers (perspective, targets with a reachability check over fuzzed games, prompt placement, state diffs)
- `web/src/game/**/rulings.test.ts`: one scenario per Compendium ruling the simulator once got wrong, named with the ruling's id
- `web/src/game/**/*.test.ts` (vitest, `make test-frontend`): catalog totals against `pool-stats.json`, every LAIC id kept (`fixtures/laic-ids.json`), every print resolving to its card, and all 36 fixture decks; engine rules on synthetic cards; one test per effect hook; scenario tests for every non-trivial card on the real catalog; `coverage.test.ts` (every catalog effect is defined or pending, nothing played in 5+ lists or in a fixture deck is pending); `web/src/cards/canon.test.ts` (print art, canonical fallback, promo codes); `headless.test.ts` (what each player may know, forks and sampled worlds); `fuzz.test.ts` (each fixture deck vs 2 others with seeded random legal play: card conservation, answerable prompts, replay equals live state)
- `web/e2e/*.spec.ts` (Playwright, `make e2e`): the built binary in headless Chromium, on port 8090 with a fresh database of sample decks (`playwright.config.ts`). Offline: the server's TCGdex requests fail at once (`HTTPS_PROXY`), and `fixtures.ts` stubs images and `/api/cards` from the catalog. Any console error, uncaught exception or request to another host fails the test. Tests run in parallel as one user, so a test that changes a deck makes its own (`createDeck`). `table.ts` drives the matchup table by `data-*` attributes and labels, never by class name; `setup.spec.ts` goes from a home tile's Play button through the deck picker to the board, `play.spec.ts` plays a scripted turn from a seed, and `play-fuzz.spec.ts` keeps taking whatever the table offers. A failure leaves a trace in `web/test-results/`

**Lint**: `make lint`. ESLint (`web/eslint.config.js`) leaves out the React Compiler rules (this app doesn't use the compiler) and skips the React rules in `src/game/`. An `eslint-disable` that no longer does anything is an error. staticcheck's version is pinned in the Makefile to one that runs on the Go version in `go.mod`.

**After a frontend change, look at it**: the `verify-ui` skill (`.claude/skills/verify-ui/`) covers starting the app, `make shot`, the Playwright MCP server (`.mcp.json`) and when to add a browser test. `.claude/settings.json` allows the local build, test and browser commands without asking; never add anything there that pushes, merges or deploys.

`internal/server` tests need `web/dist` to exist (it's embedded). CI creates a placeholder; locally, run `make build-frontend` once.

## Frontend Patterns

- `src/api/client.ts` wraps fetch; any 401 from a non-auth endpoint dispatches `auth:unauthorized`, which `useAuth` turns into a return to the login page.
- In development, `useAuth` retries `/auth/me` every second until the API answers, because Vite starts before the Go build finishes.
- `App.tsx` renders `LoginPage` in place of the routes when there's no user. Its "Continue with Google" is a plain link (a full navigation) to `/api/auth/google/login?next={current URL}`, so the user lands back on the URL they opened; it explains a `?login=` failure and drops the param.
- The matchup simulator is the app's core feature. Each home deck tile has a primary "Play" button that opens `/play?a={id}`; the navbar's Play and the home page's "Play matchup" open `/play` with no deck chosen. `MatchupSetup` shows two player slots above a grid of the user's decks (covers through `useDeckCovers`): a click on a deck fills the active slot, then activates the other slot if it's empty, and once both are filled the page scrolls back up to Start. Each slot says whether the simulator supports its deck. Test Draw (opening hands, once the core feature) was removed; `main.tsx` deletes the `practice-*` keys it left in localStorage.
- Every page sets the tab title with `useTitle` ("{page} · Poketools"). The tab icon is `web/public/favicon.svg`; Vite copies `public/` into `dist/`, so the Go file server serves it rather than the SPA fallback.
- Cover cards: `useDeckCovers` uses the saved `covers`. For any empty slot (a new deck, or a cover whose entry was deleted), it picks the highest-HP Pokémon with `fillCovers` and saves the pick with `PUT /covers`. Users change a cover by clicking it in the editor header (`CoverPickerModal`). Entry → TCGdex card lookup is shared through `resolveCard` in `api/cards.ts`.
- Import is a modal (`ImportDeckModal`) on the home page, opened by the Import button or `/?import=1` (the navbar link; `/import` redirects there). Step 1 parses with `save:false`; step 2 shows the parsed deck in a read-only `DeckGalleryView` where art can be fixed. Picks stay local, overlaid on the image map rather than `overrideImage`, so a cancelled import doesn't touch the shared cache. They're sent as `imageUrls` with the `save:true` request.
- Cards added from the editor's search go in the section their TCGdex `category` says (`GET /api/cards/{id}`; search results carry none), through `sectionFor` in `deck/section.ts`. Another copy of the same card id adds to its entry; trainers and energy also merge by name, Pokémon never. The editor once filed every added card as a Pokémon, so `useDeck` moves such entries (Pokémon section, a `cardId`, no set code) to their card's section when a deck loads (`misfiled`, `PUT .../section`).
- Art picks save immediately: `CardImageModal` has no Save button. It calls `onPickArt` per pick and reverts if the promise rejects. Every gallery tile carries an "✎ Art" badge so the option is visible.
- Small cards keep their size; readability comes from `useCardPreview` (`components/card/`): hovering a gallery tile or a face-up card on the table for 300ms shows a 300px preview beside it (mouse devices only; face-down cards never preview). `PlayingCard` uses `cardImageSrcSet` so retina screens get TCGdex's `high` image instead of a stretched `low` one.
- Mobile is CSS-only where possible: `max-width: 600px` (768px for the editor's two columns) for layout, `(hover: none)` to show hover-only controls and drop lift effects that stick after a tap, `(pointer: coarse)` for larger tap targets. Inputs are forced to 16px on coarse pointers (`index.css`) so iOS doesn't zoom. On phones the import and cover-picker modals go full-screen, and the editor's card search collapses behind "+ Add cards".
- `useCardImages` keeps a module-level image cache; `overrideImage` powers the art picker, persisted via the entry's `imageUrl`.
- Card images: an entry's saved `imageUrl`; else the catalog's art through `canonical` (`cards/canon.ts`, backed by `game/catalog/prints.json`): any known print of a catalog card maps to its card, with that print's own TCGdex image or the card's canonical one, so pool cards never need a lookup at view time; else its card through `resolveCard` (`api/cards.ts`): the stored `cardId`, else `/api/cards/resolve` (entries saved before imports stored IDs), else a name search as a last resort.

## Configuration

| Variable | Default | |
|---|---|---|
| `PORT` | `8080` | |
| `DATABASE_PATH` | `poketools.db` | `/data/poketools.db` on Fly |
| `ENV` | `development` | anything else turns on `Secure` cookies |
| `PUBLIC_URL` | `http://localhost:5173` | `https://poketools-k5-rwq.fly.dev` in fly.toml; Google's redirect URI is `{PUBLIC_URL}/api/auth/google/callback` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | empty | Fly secrets; required outside development. Locally: put them in `.env` (see `.env.example`), then `DEV_USER= make dev` (redirect URI `http://localhost:5173/api/auth/google/callback`) |
| `ALLOW_SIGNUP` | `true` | `false` stops Google sign-in from creating accounts; existing ones still sign in |
| `DEV_USER` | empty | Auto-login email, set by `make dev` (`dev@poketools.local`); ignored unless `ENV=development`, and never read from `.env`. Gets the sample decks at startup whenever it has none |

## Deployment (Fly.io)

App `poketools-k5-rwq`, region `lax`, volume `poketools_data` at `/data`, scale-to-zero.

**There is exactly one path to production: push to main.** `ci.yml` runs vet, staticcheck, ESLint, build, race tests, the frontend tests, the frontend build, the browser tests and the Docker image build; `fly-deploy.yml` triggers on CI's `workflow_run`, deploys only if CI succeeded, checks out exactly the tested SHA, and passes it as `VERSION`. It skips the deploy when that SHA is no longer main's tip (CI runs can finish out of order; the newer commit's own run deploys it), so an older commit never replaces a newer one. A push whose CI fails therefore holds back the commits before it too. Deliberately no `make deploy`. Run `make deploy-check` before pushing.

`make wipe-prod-users` is the one target that changes production data: after an exact `yes`, it wakes the machine and runs `poketools wipe-users` (`cmd/server/wipe.go`) over `fly ssh console`, deleting every user and, by cascade, every session, deck, entry and cover. The subcommand opens the database through `repository.Open` so foreign keys (and the cascade) are on. Never add it to `.claude/settings.json`.

## Matchup Simulator

`/play?a={deckId}&b={deckId}` plays two of the user's decks against each other, both sides on one screen (hot seat), with every rule and card effect automated. It is frontend-only: no backend state, no migration. It loads as its own chunk. `&seed={n}` (unsigned 32-bit) deals a reproducible first game when none is saved for the pair; New game is always random.

**Card pool.** The 502 distinct cards played at LAIC 2026-27 São Paulo (Limitless tournament 574) and the 9 Standard events after it (585, 584, 583, 582, 581, 580, 579, 578, and Regional Stuttgart 586): 3,587 lists. `make catalog` (web/scripts/build-catalog.ts) rebuilds `game/catalog/` from the tournament lists, Limitless card pages (Pokémon text, every international print, Tera rule, CDN image; Ancient / Future / ACE SPEC tags from Limitless search) and TCGdex (trainer and energy text of the exact print, an image for each print from its set listing). Pokémon whose prints overlap are one card, trainers and energy one per name, except a Legendary Stadium: one card per half (`LEGENDARY_STADIUMS` in the script, `legendary: 'left' | 'right'`; the build fails on a "Legendary …" Stadium missing from that table). **Ids are stable**: a card keeps the id it has in the committed `cards.json` (so `defineCard` ids and saved `matchup-*` records stay valid), and the build fails if one disappears (`--accept` overrides), if a card has no image, or if fewer than 30% of trainers have a second print (print discovery broke). Each card's `image` is its own print's TCGdex image, else another print's, else Limitless's; basic energy uses the `swsh` print the server picks. `prints.json` is the main app's copy without rules text: every print key and TCGdex id → `[catalogId, own image]`, plus canonical images and trainer / energy names. Fixture decks stay LAIC-only. **Sample decks**: every new account (and the dev user) starts with `internal/sampledecks/decks.json`, embedded in the binary: the 36 LAIC fixture decks named `{archetype} (LAIC)`, then the best list of each archetype from Regional Stuttgart (Limitless 586, the pool's latest event) that uses only pool cards, named `{archetype} (Stuttgart)`. `make samples` (web/scripts/build-samples.ts, `EVENTS` there) rebuilds it from the committed catalog, with each entry's TCGdex id and the covers the home page would pick, so seeding never looks anything up. Rerun it after `make catalog`. Output is committed; `web/scripts/catalog-report.md` lists source differences, image sources and any lost ids. `scripts/fetch-rulings.ts` (from `web/`: `npx vite-node scripts/fetch-rulings.ts -- --dry-run`, then without `--dry-run`) collects the Rulings Compendium rulings for the pool into a gitignored digest, to audit the cards again when the pool changes; it's slow on purpose, and ruling text is never committed (cite `Compendium #id`). `resolveEntry` matches a deck entry by print (PTCG Live promo codes `PR-SV` / `PR-SW` / `PR-ME` read as `SVP` / `SP` / `MEP`), then TCGdex id, then (trainers and energy only) name; a deck with cards outside the pool can't start, and the page names them. TCGdex's certificate expired on 2026-12-02; until it's renewed, `make catalog` and `make samples` need `NODE_TLS_REJECT_UNAUTHORIZED=0` (to fix later).

**Engine (`game/engine/`).** A game is `{seed, decks, steps}`; a step is an action plus the answers to the prompts it raised. Procedures are generators that yield prompts; answering re-runs the step from its checkpoint with one more answer, so state is plain data and undo works per answer. The seeded RNG lives in the state, and every coin result is kept in `state.coins` (display only, for the board's coin widget). `legalActions` enumerates every legal action and `perform` rejects anything else. Every step starts from a copy of the state (`engine/clone.ts`), which shares data that's never edited once made (log entries, markers, turn records' entries): add or remove those, never change one in place. The fuzz test freezes each state, so an edit fails there. `npm run bench` (from `web/`) times random games and prints an outcome hash that only a rules or card change may change. Judge overrides are steps too. A Legendary Stadium (Legendary Pyroduct, Legendary Trench) is two cards played together from the hand as one Stadium: `s.stadium` is its left half and the effect source, `s.stadiumHalf` its right half, and every way out of play takes both (`clearStadium` in `engine/rules.ts`). `useGame` saves the record under `matchup-{a}-{b}` and replays it on reload; it's dropped when either deck's contents change or `RULES_VERSION` (`engine/game.ts`) does. **Bump `RULES_VERSION` whenever a rules or card change can make a recorded game replay differently**: an old record may replay without an error and reach another state. `game/saved.ts` does the check.

**Card behaviour.** `cards/` registers one `CardImpl` per catalog id (`defineCard`), written from the catalog text quoted above it:
- attacks: generators using the ops in `effects/` (`damageActive`, `damage`, `placeCounters`, searches, …); no definition means printed damage only
- abilities: activated (`use`, `canUse`, `limit`, `group`, `fromHand`), passive `modifiers`, or event handlers (`on.evolved`, `on.playedToBench`, `on.checkup`, …)
- trainers: `play` / `canPlay` / `firstTurn`, Stadium `action`, Tool `canAttach`; Special Energy: `provides`, `canAttach`
- timed effects are markers (`defineMarker` + `addMarker`); shared ones live in `cards/pokemon/common.ts`

The engine collects modifiers (`engine/modifiers.ts`) from rules, the Stadium, markers and each Pokémon's abilities, Tools and Special Energy, and queries them at fixed points (HP, costs, Energy provided, the damage pipeline, prevention, locks, Prize count, evolution rules). A query only looks at sources that have the hook it asks for (`sources` in `engine/modifiers.ts`), and which cards have it is remembered for each game, because these queries were most of the engine's time. What's in play and what's switched off is worked out every time. `modifiers.test.ts` checks the answers against a plain search. Every heal goes through `heal` in `effects/ops.ts`, so `healAmount` modifiers (Legendary Trench doubles it) reach all of them; moving or setting damage counters isn't healing. Ability locks resolve in two stages: rules / Stadium / markers first, then locking abilities not switched off by stage 1.

**Playing it from code (`game/headless.ts`).** Everything a bot, benchmark or training run needs, used by the separate prizemap project, which takes `web/src/game` as a git submodule. So `src/game` imports nothing from the rest of the app or from npm (ESLint enforces it), and a change to what `headless.ts` exports can break prizemap. `Sim` plays a game without `Game`'s history, takes actions from `actions()` unchecked, and can `fork()` at any point.
- **Hidden information.** `GameState` holds both hands, the deck order and the RNG, and a uid gives its card away (uids follow the decklists), so a bot only ever gets `sim.view(player)` (`HIDDEN` in place of cards the player doesn't know) and `sim.world(player, seed)` (a copy with everything they don't know dealt again).
- **`state.known`** (`engine/knowledge.ts`) records which player knows the card in each place. No rule reads it. Card effects keep it right by using the ops: `topCards` / `bottomCards` and `chooseCards` count as seeing cards, `searchDeck` tells a player their Prizes, `showInHand` and `revealHand` show cards to both, `moveCards` hides a player's own cards again, and `shuffleCards` (never a plain shuffle) makes everyone forget. A card that reveals or looks at cards some other way must call `reveal` or `see`.
- `headless.test.ts` plays every fixture deck and checks that a player's view of a sampled world is their view of the real game. A failure usually means an effect showed a player something without saying so.

**The table (`components/game/`).** `Table` covers the whole viewport (above the app shell). The player who has to act sits at the bottom (`perspective.ts`: the prompt's player, else the turn player), so the board swaps on turn changes and for prompts; an optional pass-the-device curtain (`matchup-curtain` in localStorage) hides the swap. Card sizes all derive from `--card-h` on the grid (container query units). Attached Energy is drawn as full cards fanned out behind the Pokémon's left edge (along the bottom, every basic Energy looks the same); `--energy-out` caps the fan's width and sets the Bench gaps, and the Active Spot has its own wider cap. The UI never touches `GameState`: every action comes from `g.legal`. `targets.ts` maps legal actions to sources (hand cards, own Pokémon) and drop zones (`slot:{id}`, `bench`, `stadium`, `play`); `targets.test.ts` checks that every legal action in fuzzed games is reachable. Clicking selects (glowing targets plus an `ActionPopover`), and dragging (`useDrag`: Pointer Events, 6px threshold, zones found by `data-drop` under the pointer) uses the same targets. `PromptLayer` answers Pokémon prompts on the board, hand picks in the hand, other card picks in a tray, and options in a dialog (`promptPicks.ts` decides). Prompts from `searchDeck` carry `search: true`: the tray offers "Rest of deck" (the cards that can't be chosen, sorted so the deck's order stays secret), and a search that finds nothing is still asked. Looking at some cards of the deck (Pokégear) isn't a search. Motion: `diff.ts` compares consecutive states and `useBoardMotion` flies ghost cards (Web Animations API, between `data-uid` / `data-zone` rects), floats damage, lunges the attacker and announces turns and coin flips (`Announcer`). Motion runs only for input (`useGame`'s `lastChange`), never under `prefers-reduced-motion`, and skips card flights when the sides swap. Below ~700px wide the mat scrolls at a fixed card size; phones aren't a target.

**Adding a card.** Write its definition in the matching `cards/` file (cards from the post-LAIC events: `pokemon/post-laic.ts` and the trainer files' last section), run `npx vite-node scripts/prune-pending.ts` (from `web/`) if it was pending, and add a scenario test with `cards/testkit.ts` (`setup`, `drive`, `answers`). **Pending policy:** a card played in 5+ lists or in a sample deck (`samples.test.ts`) is implemented; rarer ones may wait in `pending.ts`, each effect classified with `taxonomy.ts` primitives (a deck with one can still start; `MatchupSetup` lists them). `coverage.test.ts` fails on a catalog effect neither defined nor pending, a pending card in 5+ lists or a fixture deck, or a card defined twice. If the pool changes, rerun `make catalog` and expect new entries to show up as missing coverage.

## Adding a New Decklist Format

1. Create `internal/format/yourformat/parser.go` implementing `DeckFormatter`
2. Add `parser_test.go` with import + roundtrip tests
3. Add a case in `formatterFor()` in `internal/api/deck_handler.go`

## Related

- README.md: overview, getting started, API reference, Fly operations
