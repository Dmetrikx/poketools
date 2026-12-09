import type { CardEntry, Section } from '@/types/deck'
import { normalizeName } from '@/game/catalog/resolve'

const BY_CATEGORY: Record<string, Section> = { Pokemon: 'pokemon', Trainer: 'trainer', Energy: 'energy' }

/** The deck section for a TCGdex card category ("Pokemon", "Trainer", "Energy"). */
export function sectionFor(category: string | undefined): Section | undefined {
  return category ? BY_CATEGORY[category] : undefined
}

/**
 * The entry a card picked in the editor adds a copy to: the same TCGdex card,
 * or for trainers and energy any entry of the same name in that section.
 * Same-name Pokémon can be different cards, so they only match by id.
 */
export function findExisting(
  entries: CardEntry[],
  card: { id: string, name: string },
  section: Section,
): CardEntry | undefined {
  return entries.find(e => e.cardId === card.id) ??
    (section === 'pokemon'
      ? undefined
      : entries.find(e => e.section === section && normalizeName(e.name) === normalizeName(card.name)))
}

/**
 * Entries the deck editor once filed as Pokémon whatever the card was, with
 * the section they belong in. Only entries added from the editor's search can
 * be wrong (a TCGdex id and no set code); imports have their parser's section.
 * A failed lookup leaves the entry for the next load.
 */
export async function misfiled(
  entries: CardEntry[],
  categoryOf: (cardId: string) => Promise<string | undefined>,
): Promise<{ entry: CardEntry, section: Section }[]> {
  const candidates = entries.filter(e => e.section === 'pokemon' && e.cardId && !e.setCode)
  const sections = await Promise.all(candidates.map(e =>
    categoryOf(e.cardId).then(sectionFor, () => undefined)))
  return candidates.flatMap((entry, i) => {
    const section = sections[i]
    return section && section !== entry.section ? [{ entry, section }] : []
  })
}
