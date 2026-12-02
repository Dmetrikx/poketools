import type { CardEntry, Section } from '@/types/deck'

const SECTION_ORDER: Record<Section, number> = { pokemon: 0, trainer: 1, energy: 2 }

/** Decklist order: by section, then name, then `uid` so equal cards keep a stable order. */
export function sortCards<T extends { uid: number; entry: CardEntry }>(cards: T[]): T[] {
  return [...cards].sort((a, b) =>
    SECTION_ORDER[a.entry.section] - SECTION_ORDER[b.entry.section] ||
    a.entry.name.localeCompare(b.entry.name) ||
    a.uid - b.uid
  )
}

/** Changes whenever the deck's contents change, to invalidate a saved game. */
export function deckSignature(entries: CardEntry[]): string {
  return entries.map(e => `${e.id}:${e.count}`).sort().join(',')
}
