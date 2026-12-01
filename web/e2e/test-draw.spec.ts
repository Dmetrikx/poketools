import type { Page } from '@playwright/test'
import { deckId, expect, test } from './fixtures'

/** The names of the face-up cards in the open Test Draw. */
const faceUp = (page: Page) =>
  page.getByRole('dialog', { name: 'Test draw' }).getByRole('img').evaluateAll(imgs => imgs.map(i => (i as HTMLImageElement).alt))

test('deals a hand and hidden prizes, and keeps them across a reload', async ({ page }) => {
  const id = await deckId(page, 'Mega Lucario')
  await page.goto('/')
  await page.locator('div')
    .filter({ has: page.getByRole('heading', { name: 'Mega Lucario', exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Test draw' }) })
    .last()
    .getByRole('button', { name: 'Test draw' })
    .click()

  const modal = page.getByRole('dialog', { name: 'Test draw' })
  await expect(page).toHaveURL(`/decks/${id}`)
  await expect(modal.getByRole('img')).toHaveCount(7)
  // Six prizes and the next card.
  await expect(modal.getByTitle('Click to reveal')).toHaveCount(7)

  await modal.getByTitle('Click to reveal').first().click()
  await expect(modal.getByRole('img')).toHaveCount(8)
  await expect(modal.getByTitle('Click to reveal')).toHaveCount(6)
  const before = await faceUp(page)

  await page.goto(`/decks/${id}?draw=1`)
  await expect(modal.getByRole('img')).toHaveCount(8)
  expect(await faceUp(page)).toEqual(before)
})
