import { deckId, expect, test } from './fixtures'

test('the home page logs in and lists the sample decks', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'My Decks' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Mega Lucario', exact: true })).toBeVisible()
  expect(await page.getByRole('button', { name: 'Play', exact: true }).count()).toBeGreaterThanOrEqual(36)
  await expect(page).toHaveTitle('Decks · Poketools')
})

test('the tab icon is served as an image, not the app', async ({ page }) => {
  const res = await page.request.get('/favicon.svg')
  expect(res.ok()).toBe(true)
  expect(res.headers()['content-type']).toContain('image/svg+xml')
})

test('a deck opens from its own URL', async ({ page }) => {
  await page.goto(`/decks/${await deckId(page, 'Dragapult')}`)
  await expect(page.getByRole('heading', { name: 'Dragapult', exact: true })).toBeVisible()
  await expect(page.getByText('60 / 60 cards')).toBeVisible()
})
