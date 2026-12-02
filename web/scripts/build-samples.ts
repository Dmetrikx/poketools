// Builds the sample decks every new account starts with
// (internal/sampledecks/decks.json, embedded in the server): the simulator's
// LAIC fixture decks, plus the best list of each archetype from the events in
// EVENTS that the simulator can play. Run with `make samples` (vite-node)
// after `make catalog`. Never runs in CI or at build time: its output is
// committed. Pages are cached under scripts/.cache; --refresh refetches.

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import cards from '../src/game/catalog/cards.json'
import aliases from '../src/game/catalog/aliases.json'
import fixtures from '../src/game/catalog/fixtures/decks.json'
import { createCatalog, printKey, resolveEntry } from '../src/game/catalog/resolve'
import type { Aliases, CatalogCard, FixtureDeck } from '../src/game/catalog/types'
import { fillCovers } from '../src/deck/covers'
import { imageKey } from '../src/hooks/useCardImages'
import type { CardEntry, Section } from '../src/types/deck'
import { get } from './http'
import { parseLists } from './limitless'

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT = join(HERE, '../../internal/sampledecks/decks.json')
const LIMITLESS = 'https://limitlesstcg.com'
const REFRESH = process.argv.includes('--refresh')

/** The fixture decks' event, then the Limitless tournaments added to it. */
const FIXTURE_EVENT = 'LAIC'
const EVENTS: { tournament: number; name: string }[] = [
  { tournament: 586, name: 'Stuttgart' },
]

/** One deck in decks.json; `covers` are entry indexes. */
interface SampleDeck {
  name: string
  entries: { name: string; setCode: string; number: string; count: number; section: Section; cardId?: string }[]
  covers: number[]
}

const catalog = createCatalog(cards as CatalogCard[], aliases as Aliases)

function sample(name: string, list: FixtureDeck['cards']): SampleDeck {
  const entries: CardEntry[] = list.map((c, i) => {
    const card = resolveEntry(catalog, { name: c.name, setCode: c.set, number: c.number, cardId: '', section: c.kind })
    if (!card) throw new Error(`${name}: ${c.name} ${c.set} ${c.number} is not in the pool`)
    // tcgdexId names the card's own print. Any other print is left empty:
    // the frontend resolves it from set code and number.
    const cardId = card.id === printKey(c.set, c.number) ? card.tcgdexId ?? '' : ''
    return {
      id: String(i), deckId: '', cardId, name: c.name, setCode: c.set, number: c.number,
      count: c.count, section: c.kind, position: i, imageUrl: '',
    }
  })
  const total = entries.reduce((n, e) => n + e.count, 0)
  if (total !== 60) throw new Error(`${name} has ${total} cards`)

  // The cover the home page would pick, so it never looks cards up for one.
  const hp = new Map<string, number>()
  for (const [i, c] of list.entries()) {
    const card = resolveEntry(catalog, { name: c.name, setCode: c.set, number: c.number, cardId: '', section: c.kind })
    if (card?.hp) hp.set(imageKey(entries[i]), card.hp)
  }
  const covers = fillCovers([], entries, hp).map(e => Number(e.id))

  return {
    name,
    entries: entries.map(e => ({
      name: e.name, setCode: e.setCode, number: e.number, count: e.count, section: e.section,
      ...(e.cardId ? { cardId: e.cardId } : {}),
    })),
    covers,
  }
}

const inPool = (c: FixtureDeck['cards'][number]) =>
  !!resolveEntry(catalog, { name: c.name, setCode: c.set, number: c.number, cardId: '', section: c.kind })

async function main() {
  const decks = (fixtures as FixtureDeck[]).map(f => sample(`${f.archetype} (${FIXTURE_EVENT})`, f.cards))

  for (const ev of EVENTS) {
    const url = `${LIMITLESS}/tournaments/${ev.tournament}/decklists`
    const { status, body } = await get(url, { delayMs: 300, refresh: REFRESH })
    if (status !== 200) throw new Error(`${url}: HTTP ${status}`)
    const lists = parseLists(body, ev.tournament)

    // Archetypes by how many lists played them; each one's best list that
    // the simulator can play.
    const played = new Map<string, number>()
    for (const l of lists) played.set(l.archetype, (played.get(l.archetype) ?? 0) + 1)
    const best = new Map<string, (typeof lists)[number]>()
    for (const l of lists) {
      if (!l.cards.every(inPool)) continue
      const b = best.get(l.archetype)
      if (!b || l.placing < b.placing) best.set(l.archetype, l)
    }
    const skipped = [...played.keys()].filter(a => !best.has(a))
    const chosen = [...best.values()]
      .sort((a, b) => played.get(b.archetype)! - played.get(a.archetype)! || a.archetype.localeCompare(b.archetype))
    for (const l of chosen) decks.push(sample(`${l.archetype} (${ev.name})`, l.cards))
    console.log(`${ev.name} (${ev.tournament}): ${lists.length} lists, ${chosen.length} archetypes` +
      (skipped.length ? `; no playable list for ${skipped.join(', ')}` : ''))
  }

  const names = new Set<string>()
  for (const d of decks) {
    if (names.has(d.name)) throw new Error(`two sample decks are named ${d.name}`)
    names.add(d.name)
  }
  // One entry per line, so a changed list reads as a short diff.
  const out = '[\n' + decks.map(d => [
    `{"name": ${JSON.stringify(d.name)}, "covers": ${JSON.stringify(d.covers)}, "entries": [`,
    d.entries.map(e => '  ' + JSON.stringify(e)).join(',\n'),
    ']}',
  ].join('\n')).join(',\n') + '\n]\n'
  const before = (() => { try { return readFileSync(OUT, 'utf8') } catch { return '' } })()
  writeFileSync(OUT, out)
  console.log(`wrote ${decks.length} sample decks${before === out ? ' (unchanged)' : ''}`)
}

main().catch(err => { console.error(err); process.exit(1) })
