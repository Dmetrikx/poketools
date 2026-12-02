import { deckId, expect, test } from './fixtures'

test("a deck's Play button opens the matchup setup with that deck as Player 1", async ({ page }) => {
  const id = await deckId(page, 'Mega Lucario')
  await page.goto('/')
  await page.locator('div')
    .filter({ has: page.getByRole('heading', { name: 'Mega Lucario', exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Play', exact: true }) })
    .last()
    .getByRole('button', { name: 'Play', exact: true })
    .click()

  await expect(page).toHaveURL(`/play?a=${id}`)
  await expect(page).toHaveTitle('Play a matchup · Poketools')
  await expect(page.getByRole('button', { name: 'Player 1: Mega Lucario' })).toBeVisible()
  const start = page.getByRole('button', { name: 'Start' })
  await expect(start).toBeDisabled()

  // Player 2 is the active slot; picking a deck fills it.
  await page.getByRole('button', { name: 'Dragapult', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Player 2: Dragapult' })).toBeVisible()
  await expect(page.getByText('Every card is in the pool.')).toHaveCount(2)

  // Swapping the players keeps both decks.
  await page.getByRole('button', { name: 'Swap players' }).click()
  await expect(page.getByRole('button', { name: 'Player 1: Dragapult' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Player 2: Mega Lucario' })).toBeVisible()

  await start.click()
  await expect(page).toHaveTitle('Dragapult vs Mega Lucario · Poketools')
  await expect(page.locator('[data-board]')).toBeVisible()
})
