import { readFileSync } from 'node:fs'
import { test as base, expect, type Page } from '@playwright/test'

interface CatalogCard {
  id: string
  name: string
  kind: 'pokemon' | 'trainer' | 'energy'
  subtype: string
  hp?: number
  tcgdexId: string
  prints: string[]
}

const catalog: CatalogCard[] = JSON.parse(readFileSync(new URL('../src/game/catalog/cards.json', import.meta.url), 'utf8'))
const byTcgdexId = new Map(catalog.map(c => [c.tcgdexId, c]))
const byPrint = new Map(catalog.flatMap(c => c.prints.map(p => [p, c] as const)))

const CATEGORIES = { pokemon: 'Pokemon', trainer: 'Trainer', energy: 'Energy' } as const

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

/** Serves card images and card lookups without the network, from the catalog. */
async function stubCards(page: Page, unexpected: string[]) {
  await page.route(url => !['localhost', '127.0.0.1'].includes(url.hostname), route => {
    if (route.request().resourceType() === 'image') return route.fulfill({ contentType: 'image/png', body: PIXEL })
    unexpected.push(`request to ${route.request().url()}`)
    return route.abort()
  })
  await page.route('**/api/cards/**', route => {
    const url = new URL(route.request().url())
    const rest = url.pathname.replace('/api/cards/', '')
    if (rest === 'search') return route.fulfill({ json: [] })
    if (rest === 'resolve') {
      const print = `${url.searchParams.get('set')}-${url.searchParams.get('number')}`
      // A 404 would be logged as a console error, which fails the test.
      return route.fulfill({ json: { id: byPrint.get(print)?.tcgdexId ?? print } })
    }
    const id = decodeURIComponent(rest)
    const card = byTcgdexId.get(id)
    return route.fulfill({
      json: { id, name: card?.name ?? id, setId: '', setName: '', number: '', hp: card?.hp, stage: card?.subtype.replace('Stage ', 'Stage'), category: card && CATEGORIES[card.kind] },
    })
  })
}

/**
 * Every test is logged in as the dev user, runs offline, and fails on any
 * console error, uncaught exception or request to another host.
 */
export const test = base.extend<{ guard: void }>({
  guard: [async ({ page }, use) => {
    const problems: string[] = []
    page.on('console', m => { if (m.type() === 'error') problems.push(`console: ${m.text()}`) })
    page.on('pageerror', e => problems.push(`uncaught: ${e.message}`))
    await stubCards(page, problems)
    // Logs in: the session cookie is shared with the page.
    expect((await page.request.get('/api/auth/me')).ok()).toBe(true)
    await use()
    expect(problems).toEqual([])
  }, { auto: true }],
})

export { expect }

/** The id of one of the sample decks. */
export async function deckId(page: Page, name: string): Promise<string> {
  const decks: { id: string; name: string }[] = await (await page.request.get('/api/decks')).json()
  const deck = decks.find(d => d.name === name)
  if (!deck) throw new Error(`no sample deck called ${name}`)
  return deck.id
}

export const DECKLIST = `Pokémon: 2
4 Dreepy TWM 128
3 Dragapult ex TWM 130

Trainer: 1
4 Ultra Ball MEG 131

Energy: 1
3 Psychic Energy MEE 13`

/** A new deck for a test that changes it, so tests never share one. */
export async function createDeck(page: Page, name: string): Promise<string> {
  const res = await page.request.post('/api/decks/import?format=ptcglive', { data: { text: DECKLIST, name, save: true } })
  expect(res.ok()).toBe(true)
  return (await res.json()).id
}
