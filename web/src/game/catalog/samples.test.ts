import { describe, expect, it } from 'vitest'
import cardsJson from './cards.json'
import aliasesJson from './aliases.json'
import samplesJson from '../../../../internal/sampledecks/decks.json'
import { createCatalog, resolveEntry } from './resolve'
import { pending } from '../cards/pending'
import type { Aliases, CatalogCard } from './types'
import type { Section } from '@/types/deck'

// The sample decks every new account starts with (`make samples`).
const samples = samplesJson as {
  name: string
  covers: number[]
  entries: { name: string; setCode: string; number: string; count: number; section: Section; cardId?: string }[]
}[]
const catalog = createCatalog(cardsJson as CatalogCard[], aliasesJson as Aliases)

describe('sample decks', () => {
  it('are all playable 60-card decks with Pokémon covers', () => {
    expect(samples.length).toBeGreaterThan(36)
    for (const d of samples) {
      expect(d.entries.reduce((n, e) => n + e.count, 0), d.name).toBe(60)
      const missing = d.entries.filter(e => !resolveEntry(catalog, { ...e, cardId: e.cardId ?? '' }))
      expect(missing.map(e => `${e.name} ${e.setCode} ${e.number}`), d.name).toEqual([])
      expect(d.covers.map(i => d.entries[i]?.section), d.name).toEqual(['pokemon', 'pokemon'])
    }
  })

  it('have unique names', () => {
    expect(new Set(samples.map(d => d.name)).size).toBe(samples.length)
  })

  it('have no card the simulator only lists as pending', () => {
    const pendingIds = new Set(Object.keys(pending).map(k => k.split('#')[0]))
    for (const d of samples) {
      const ids = d.entries.map(e => resolveEntry(catalog, { ...e, cardId: e.cardId ?? '' })?.id)
      expect(ids.filter(id => id && pendingIds.has(id)), d.name).toEqual([])
    }
  })
})
