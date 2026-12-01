---
name: verify-ui
description: See and drive the Poketools app in a headless browser. Use after any frontend change, to reproduce a UI bug, or when asked to run, screenshot or check the app.
---

# Checking the UI

## 1. Start the app

Skip this if `curl -sf localhost:8080/health` and `curl -sf localhost:5173` both answer: the user's own `make dev` is fine to use, but don't stop it. Otherwise run `make dev` in the background. It logs every browser in as the dev user, who gets 36 sample decks if they have none. Vite hot-reloads frontend changes; Go changes need a restart.

`make dev` uses the user's `poketools.db`. To change or delete decks, run it with `DATABASE_PATH=<scratchpad>/dev.db` instead. If only one of the ports is taken, find out what holds it before using `make kill-stale`: it kills whatever is on :8080.

## 2. Get deck ids

They differ per database:

```bash
curl -s -c <scratchpad>/jar localhost:8080/api/auth/me >/dev/null
curl -s -b <scratchpad>/jar localhost:8080/api/decks | jq -r '.[] | "\(.id) \(.name)"'
```

## 3. Look

`make shot` takes a screenshot in a fresh browser and prints console errors. Read the PNG afterwards.

```bash
make shot URL=/ OUT=<scratchpad>/home.png
make shot URL='/decks/<id>?draw=1' OUT=<scratchpad>/draw.png ARGS='--viewport 390x844'
make shot URL='/play?a=<id>&b=<id>&seed=1' OUT=<scratchpad>/board.png ARGS="--click 'text=Go first' --wait '[data-slot]'"
```

- `&seed=` makes the board reproducible, so before and after shots compare. Mega Lucario (a) against Dragapult (b) with seed 1 reaches turn 1 after "Go first". Other seeds may ask for more choices first.
- `--click` and `--wait` repeat and run in order. All options: `web/scripts/shot.ts`.
- Check phones (390x844) for every page but `/play`, where phones aren't a target.

## 4. Interact

For anything longer than a few clicks, use the Playwright MCP tools (`mcp__playwright__*`, a headless browser of its own) on `http://localhost:5173`. `browser_snapshot` shows the page as text and is usually better than a screenshot for finding things. Finish with `browser_console_messages`. Motion and drag feel need a person: say so instead of claiming they were checked.

A saved game (`matchup-{a}-{b}` in localStorage) wins over `&seed=`. To deal the seed again in the same browser, clear localStorage and reload.

## 5. Keep it fixed

- `make e2e` builds the app and runs the browser tests on their own port and database. `make e2e ARGS='play --repeat-each=5'` runs some of them, repeatedly.
- For a UI bug, add or extend a spec in `web/e2e/` that fails without the fix. Import `test` from `./fixtures`, and use `openGame` from `./table` for the matchup table.
- Compare boards with `Table.snapshot()`, which waits for the card art. CI is slower than this machine: wait for a state, never for a time.
- Rules and card effects belong in vitest (`web/src/game/`), not here.

## 6. Clean up

Stop the dev server if you started it.
