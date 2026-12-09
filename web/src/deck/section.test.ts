import { describe, expect, it } from 'vitest'
import type { CardEntry } from '@/types/deck'
import { findExisting, misfiled, sectionFor } from './section'

const entry = (over: Partial<CardEntry>): CardEntry => ({
  id: over.cardId ?? 'e', deckId: 'd', cardId: '', name: '', setCode: '', number: '',
  count: 1, section: 'pokemon', position: 0, imageUrl: '', ...over,
})

describe('sectionFor', () => {
  it('maps TCGdex categories', () => {
    expect(sectionFor('Pokemon')).toBe('pokemon')
    expect(sectionFor('Trainer')).toBe('trainer')
    expect(sectionFor('Energy')).toBe('energy')
    expect(sectionFor(undefined)).toBeUndefined()
    expect(sectionFor('Other')).toBeUndefined()
  })
})

describe('findExisting', () => {
  const pikachu = entry({ cardId: 'sv01-1', name: 'Pikachu ex' })
  const dark = entry({ cardId: 'sm1-170', name: 'Darkness Energy', section: 'energy' })
  const entries = [pikachu, dark]

  it('matches the same card id', () => {
    expect(findExisting(entries, { id: 'sv01-1', name: 'Pikachu ex' }, 'pokemon')).toBe(pikachu)
  })
  it('never merges another print of a same-name Pokémon', () => {
    expect(findExisting(entries, { id: 'sv08-57', name: 'Pikachu ex' }, 'pokemon')).toBeUndefined()
  })
  it('merges another print of an energy or trainer by name', () => {
    expect(findExisting(entries, { id: 'swsh1-232', name: 'Darkness Energy' }, 'energy')).toBe(dark)
  })
})

describe('misfiled', () => {
  const categories: Record<string, string> = { 'sm1-170': 'Energy', 'sv01-166': 'Trainer', 'sv01-1': 'Pokemon' }
  const categoryOf = (id: string) =>
    id === 'down' ? Promise.reject(new Error('offline')) : Promise.resolve(categories[id])

  it('finds editor-added non-Pokémon filed as Pokémon', async () => {
    const dark = entry({ cardId: 'sm1-170', name: 'Darkness Energy' })
    const arven = entry({ cardId: 'sv01-166', name: 'Arven' })
    const fixes = await misfiled([
      dark,
      arven,
      entry({ cardId: 'sv01-1', name: 'Pikachu ex' }),
      // Imported (has a set code): trusted as is.
      entry({ cardId: 'sv01-166', name: 'Arven', setCode: 'SVI', number: '166' }),
      entry({ cardId: 'down', name: 'Unknown' }),
      entry({ name: 'No id' }),
    ], categoryOf)
    expect(fixes).toEqual([{ entry: dark, section: 'energy' }, { entry: arven, section: 'trainer' }])
  })
})
