import { randomUUID } from 'node:crypto'
import { DECKLIST, expect, test } from './fixtures'

test('a decklist is previewed, then saved as a deck', async ({ page }) => {
  // Unique, so --repeat-each doesn't find an earlier run's deck.
  const name = `Imported ${randomUUID()}`
  await page.goto('/?import=1')
  const modal = page.getByRole('dialog', { name: 'Import deck' })
  await modal.getByLabel('Deck name').fill(name)
  await modal.getByLabel('Decklist').fill(DECKLIST)
  await modal.getByRole('button', { name: 'Preview' }).click()

  await expect(modal.getByText('14 cards')).toBeVisible()
  await expect(modal.getByRole('img', { name: 'Dragapult ex' })).toBeVisible()
  await modal.getByRole('button', { name: 'Save deck' }).click()

  await expect(page).toHaveURL(/\/decks\/[^/?]+$/)
  await expect(page.getByRole('heading', { name })).toBeVisible()
  await page.goto('/')
  await expect(page.getByRole('heading', { name })).toBeVisible()
})
