import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { defineConfig, devices } from '@playwright/test'

const PORT = 8090
const db = join(tmpdir(), 'poketools-e2e.db')

// Runs against the real binary with the frontend embedded (`make e2e` builds
// it first), on its own port and database, so `make dev` can keep running.
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${PORT}`,
    // Fail fast on a missing element instead of using up the whole test.
    actionTimeout: 10_000,
    viewport: { width: 1440, height: 900 },
    // The table skips its animations, so they never race an assertion.
    contextOptions: { reducedMotion: 'reduce' },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    // The database is deleted here rather than in globalSetup, which only
    // runs once the server is already up. An empty one is seeded with the
    // sample decks. For the same reason a running server is never reused.
    command: 'rm -f "$DATABASE_PATH" "$DATABASE_PATH-wal" "$DATABASE_PATH-shm" && exec ./bin/poketools',
    cwd: resolve(import.meta.dirname, '..'),
    url: `http://localhost:${PORT}/health`,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT),
      DATABASE_PATH: db,
      ENV: 'development',
      DEV_USER: 'e2e@poketools.local',
      // The server reads a .env from the repo root, but never over a variable
      // that's set, even to nothing: a developer's Google client stays out,
      // so the tests see what CI sees.
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      // Nothing listens on port 9: the server's TCGdex requests fail at once,
      // so the tests are offline. Imports save cards they can't resolve.
      HTTPS_PROXY: 'http://127.0.0.1:9',
      NO_PROXY: '',
    },
  },
})
