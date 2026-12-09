import type { Locator, Page } from '@playwright/test'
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

// Prints the catalog doesn't list, as TCGdex search returns them: only the
// card's detail says what it is.
const PRINTS: Record<string, { name: string, category: string }> = {
  'sm1-170': { name: 'Darkness Energy', category: 'Energy' },
  'sm1-125': { name: 'Professor Kukui', category: 'Trainer' },
}

async function stubPrints(page: Page) {
  await page.route('**/api/cards/**', route => {
    const rest = new URL(route.request().url()).pathname.replace('/api/cards/', '')
    if (rest === 'search') {
      const q = new URL(route.request().url()).searchParams.get('q')!.toLowerCase()
      return route.fulfill({
        json: Object.entries(PRINTS).filter(([, c]) => c.name.toLowerCase().includes(q)).map(([id, c]) => ({ id, name: c.name })),
      })
    }
    const card = PRINTS[decodeURIComponent(rest)]
    return card ? route.fulfill({ json: { id: rest, ...card, setId: 'sm1', setName: 'Sun & Moon', number: '' } }) : route.fallback()
  })
}

async function sections(page: Page, deckId: string): Promise<Record<string, string>> {
  const deck = await (await page.request.get(`/api/decks/${deckId}`)).json()
  return Object.fromEntries(deck.entries.map((e: { name: string, section: string }) => [e.name, e.section]))
}

async function emptyDeck(page: Page, name: string): Promise<string> {
  const res = await page.request.post('/api/decks', { data: { name } })
  expect(res.ok()).toBe(true)
  return (await res.json()).id
}

test('a card added from search goes in its own section', async ({ page }) => {
  await stubPrints(page)
  const id = await emptyDeck(page, 'Sections test')
  await page.goto(`/decks/${id}`)
  const search = page.getByPlaceholder('Search cards…')

  await search.fill('darkness')
  await page.getByText('Darkness Energy').click()
  await expect(page.getByText('1 / 60 cards')).toBeVisible()
  await search.fill('kukui')
  await page.getByText('Professor Kukui').click()
  await expect(page.getByText('2 / 60 cards')).toBeVisible()

  expect(await sections(page, id)).toEqual({ 'Darkness Energy': 'energy', 'Professor Kukui': 'trainer' })
})

test('opening a deck moves cards the editor filed as Pokémon', async ({ page }) => {
  await stubPrints(page)
  const id = await emptyDeck(page, 'Repair test')
  const res = await page.request.post(`/api/decks/${id}/entries`, {
    data: { cardId: 'sm1-170', name: 'Darkness Energy', setCode: '', number: '', count: 1, section: 'pokemon', position: 0, imageUrl: '' },
  })
  expect(res.ok()).toBe(true)

  await page.goto(`/decks/${id}`)
  await expect.poll(() => sections(page, id)).toEqual({ 'Darkness Energy': 'energy' })
})
