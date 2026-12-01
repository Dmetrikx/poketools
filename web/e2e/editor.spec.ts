import type { Locator } from '@playwright/test'
import { createDeck, expect, test } from './fixtures'

test('count changes and removals are saved', async ({ page }) => {
  await page.goto(`/decks/${await createDeck(page, 'Editor test')}`)
  await expect(page.getByText('14 / 60 cards')).toBeVisible()
  await page.getByRole('button', { name: 'List' }).click()

  // The innermost element holding both the card's print and its controls.
  const row = (print: string): Locator =>
    page.locator('div').filter({ hasText: print }).filter({ has: page.getByRole('button', { name: 'Remove card' }) }).last()

  await row('TWM 130').getByRole('button', { name: 'Increase count' }).click()
  await expect(page.getByText('15 / 60 cards')).toBeVisible()
  await row('MEG 131').getByRole('button', { name: 'Remove card' }).click()
  await expect(page.getByText('11 / 60 cards')).toBeVisible()

  await page.reload()
  await expect(page.getByText('11 / 60 cards')).toBeVisible()
  await page.getByRole('button', { name: 'List' }).click()
  await expect(row('TWM 130')).toContainText('4')
  await expect(page.getByText('MEG 131')).toHaveCount(0)
})
