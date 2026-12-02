import { expect, test } from './fixtures'
import { openGame, type Table } from './table'

const INPUTS = 40

/** Answers the open prompt through whichever part of the table shows it. */
async function answerPrompt(t: Table) {
  const { page } = t
  const dialog = page.getByRole('dialog')
  const confirm = page.getByRole('button', { name: /^(Confirm|Choose none|Continue)/ })
  if (await dialog.count() && !await confirm.count()) {
    // Options, or a tray where one click answers. Peek is always last.
    await dialog.getByRole('button').first().click()
    return
  }
  const before = await t.record()
  const options = await dialog.count()
    ? dialog.locator('button[aria-pressed="false"]')
    : t.board.locator('[data-slot][data-glow], [data-zone$="-hand"] [role="button"]:not([aria-pressed])')
  // Each pick leaves one option fewer, or one counter fewer to place.
  for (let i = 0; i < 60; i++) {
    if (await confirm.count() && await confirm.isEnabled()) {
      await confirm.click()
      return
    }
    await options.first().click()
    if (await t.record() !== before) return
  }
  throw new Error('could not answer the prompt')
}

/** Plays the first hand card that can be played, else attacks, else ends the turn. */
async function act(t: Table) {
  const before = await t.record()
  const acted = async () => await t.record() !== before
  const cards = t.hand.getByRole('button')
  for (let i = 0, n = await cards.count(); i < n; i++) {
    // Cards overlap: the left edge is the part that always shows.
    await cards.nth(i).click({ position: { x: 8, y: 40 } })
    const item = t.menu.locator('[role="menuitem"]:enabled').first()
    const target = t.board.locator('[data-slot][data-glow]').first()
    if (await item.count()) await item.click()
    // Dispatched, because the popover may cover the target.
    else if (await target.count()) await target.dispatchEvent('click')
    if (await acted()) return
    // A target with several meanings asks which one.
    if (await item.count()) await item.click()
    if (await acted()) return
    await t.page.keyboard.press('Escape')
  }
  const active = t.board.locator('[data-slot][role="button"]').last()
  await active.dispatchEvent('click')
  const attack = t.menu.locator('[role="menuitem"]:enabled').first()
  if (await attack.count()) await attack.click()
  if (await acted()) return
  await t.page.keyboard.press('Escape')
  await t.endTurn.click()
}

// The browser's counterpart of targets.test.ts: keeps taking what the table
// offers. The guard fixture fails it on any console error.
test(`${INPUTS} inputs through the table never get stuck or break a rule`, async ({ page }) => {
  test.setTimeout(60_000)
  const t = await openGame(page, 'Mega Lucario (LAIC)', 'Dragapult (LAIC)', 7)
  const over = page.getByRole('dialog', { name: 'Game over' })
  for (let i = 0; i < INPUTS && !await over.count(); i++) {
    const before = await t.record()
    await test.step(`input ${i + 1}`, async () => {
      // Every open prompt has a banner; the coin announcer is also a status.
      const prompt = page.getByRole('status').and(page.locator('[aria-live="polite"]'))
      if (await prompt.count()) await answerPrompt(t)
      else await act(t)
      await expect(t.error).toHaveCount(0)
      await expect.poll(() => t.record()).not.toBe(before)
    })
  }
  const board = await t.snapshot()
  await page.reload()
  await expect(t.board).toBeVisible()
  expect(await t.snapshot()).toBe(board)
})
