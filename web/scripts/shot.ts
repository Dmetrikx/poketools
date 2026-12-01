/**
 * Takes a screenshot of the running app (`make dev`) in a fresh headless
 * browser, and prints any console errors.
 *
 *   npm run shot -- <path> <out.png> [options]
 *
 *   --viewport 390x844   window size (default 1440x900)
 *   --click <selector>   click something first
 *   --wait <selector>    wait for something to show up first
 *   --full               capture the whole page, not just the window
 *
 * Clicks and waits can repeat and run in the order given. Selectors are
 * Playwright's, e.g. 'text=Go first' or '[data-board]'. BASE is the server
 * (default http://localhost:5173).
 */
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'

const BASE = process.env.BASE || 'http://localhost:5173'

const { values, positionals, tokens } = parseArgs({
  allowPositionals: true,
  tokens: true,
  options: {
    viewport: { type: 'string', default: '1440x900' },
    click: { type: 'string', multiple: true },
    wait: { type: 'string', multiple: true },
    full: { type: 'boolean', default: false },
  },
})
const [path, out] = positionals
const size = /^(\d+)x(\d+)$/.exec(values.viewport)
if (!path || !out || !size) {
  console.error('usage: npm run shot -- <path> <out.png> [--viewport WxH] [--click sel] [--wait sel] [--full]')
  process.exit(2)
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    viewport: { width: Number(size[1]), height: Number(size[2]) },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(10_000)
  page.on('console', m => { if (m.type() === 'error') console.log(`console error: ${m.text()}`) })
  page.on('pageerror', e => console.log(`uncaught: ${e.message}`))

  await page.goto(new URL(path, BASE).href)
  await page.waitForLoadState('networkidle')
  for (const t of tokens) {
    if (t.kind !== 'option' || !t.value) continue
    if (t.name === 'click') await page.locator(t.value).first().click()
    if (t.name === 'wait') await page.locator(t.value).first().waitFor()
  }
  // Off the last click, where it would open a card's hover preview.
  await page.mouse.move(0, 0)
  // Clicks can bring in new card art, and 'networkidle' only ever fires once
  // per page. Let React render, then wait for the images. A slow one isn't a
  // failure.
  await page.waitForTimeout(300)
  await page.waitForFunction(() => [...document.images].every(i => i.complete)).catch(() => console.log('some images are still loading'))
  const file = resolve(process.env.INIT_CWD ?? '.', out)
  await page.screenshot({ path: file, fullPage: values.full, animations: 'disabled' })
  console.log(file)
} finally {
  await browser.close()
}
