import { expect, test } from './fixtures'
import { openGame } from './table'

// Seed 1: Mega Lucario wins the flip and starts Cornerstone Mask Ogerpon ex
// with 2 Fighting Energy, 2 Ultra Ball, Gravity Mountain, Hariyama and
// Ciphermaniac's Codebreaking in hand. If a rules or catalog change deals
// something else, pick another seed and update this.
const SEED = 1
const OGERPON = 'Cornerstone Mask Ogerpon ex'

test('a turn by click, drag, prompts, undo and reload', async ({ page }) => {
  const t = await openGame(page, 'Mega Lucario (LAIC)', 'Dragapult (LAIC)', SEED)
  await page.getByRole('button', { name: 'Go first' }).click()
  await expect(t.pokemon(OGERPON)).toBeVisible()
  await expect(t.hand).toHaveAttribute('aria-label', "Mega Lucario (LAIC)'s hand, 7 cards")

  // Click a card, then its glowing target. Undo takes it back.
  const opening = await t.snapshot()
  await t.card('Fighting Energy').click()
  await expect(t.pokemon(OGERPON)).toHaveAttribute('data-glow', 'true')
  // The top edge: the popover can cover the rest.
  await t.pokemon(OGERPON).click({ position: { x: 20, y: 60 } })
  await expect(t.pokemon(OGERPON)).toHaveAccessibleName(/1 Energy/)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(t.pokemon(OGERPON)).not.toHaveAccessibleName(/Energy/)
  expect(await t.snapshot()).toBe(opening)

  // The same action by drag, and a Stadium dragged to its own zone.
  await t.drag(t.card('Fighting Energy'), t.pokemon(OGERPON))
  await expect(t.pokemon(OGERPON)).toHaveAccessibleName(/1 Energy/)
  await t.drag(t.card('Gravity Mountain'), t.board.locator('[data-drop="stadium"]'))
  await expect(t.board.locator('[data-drop="stadium"]')).toHaveAttribute('aria-label', /Gravity Mountain/)

  // Ultra Ball: discard 2 from the hand, then search the deck.
  await t.card('Ultra Ball').click()
  await t.menu.getByRole('menuitem').first().click()
  const banner = page.getByRole('status')
  await t.card('Fighting Energy').click()
  await t.card('Hariyama').click()
  await banner.getByRole('button', { name: 'Confirm (2)' }).click()
  const tray = page.getByRole('dialog')
  // The log opens above the tray, and Undo stays reachable over it and takes back the discards.
  await expect(tray).toBeVisible()
  await page.getByRole('button', { name: 'Log', exact: true }).click()
  await page.getByRole('button', { name: 'Close log' }).click()
  await expect(page.getByRole('complementary', { name: 'Game log' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(tray).toHaveCount(0)
  await expect(banner.getByRole('button', { name: 'Confirm (2)' })).toHaveCount(0)
  await t.card('Fighting Energy').click()
  await t.card('Hariyama').click()
  await banner.getByRole('button', { name: 'Confirm (2)' }).click()
  await expect(tray.getByRole('button', { name: /^Rest of deck/ })).toBeVisible()
  await tray.getByRole('button', { name: 'Riolu' }).first().click()
  await tray.getByRole('button', { name: 'Confirm (1)' }).click()
  await expect(tray).toHaveCount(0)

  await t.card('Riolu').click()
  await t.menu.getByRole('menuitem').first().click()
  await expect(t.pokemon('Riolu')).toBeVisible()

  // The other player sits at the bottom once it's their turn.
  await t.endTurn.click()
  await expect(page.getByText('Turn 2', { exact: true }).first()).toBeVisible()
  await expect(t.hand).toHaveAttribute('aria-label', /^Dragapult \(LAIC\)'s hand/)

  const saved = await t.record()
  const board = await t.snapshot()
  await page.reload()
  await expect(t.board).toBeVisible()
  expect(await t.snapshot()).toBe(board)
  expect(await t.record()).toBe(saved)
  await expect(t.error).toHaveCount(0)
})

test('the same seed deals the same game, another seed does not', async ({ page }) => {
  // Both seeds reach the first turn after one choice.
  const deal = async (seed: number) => {
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
    const t = await openGame(page, 'Mega Lucario (LAIC)', 'Dragapult (LAIC)', seed)
    await page.getByRole('button', { name: 'Go first' }).click()
    await expect(t.endTurn).toBeVisible()
    return t.snapshot()
  }
  const first = await deal(1)
  expect(first).toContain(OGERPON)
  expect(await deal(1)).toBe(first)
  expect(await deal(2)).not.toBe(first)
})
