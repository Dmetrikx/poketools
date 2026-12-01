import { deckId, expect, test } from './fixtures'

test('the home page logs in and lists the sample decks', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'My Decks' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Mega Lucario', exact: true })).toBeVisible()
  expect(await page.getByRole('button', { name: 'Test draw' }).count()).toBeGreaterThanOrEqual(36)
})

test('a deck opens from its own URL', async ({ page }) => {
  await page.goto(`/decks/${await deckId(page, 'Dragapult')}`)
  await expect(page.getByRole('heading', { name: 'Dragapult', exact: true })).toBeVisible()
  await expect(page.getByText('60 / 60 cards')).toBeVisible()
})
