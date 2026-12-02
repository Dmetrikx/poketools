// Limitless decklist pages: every list of a tournament, as the scripts that
// read them (build-catalog, build-samples) need it.

import type { CardKind } from '../src/game/catalog/types'
import { decode } from './http'

export interface ListCard { limitlessId: string; set: string; number: string; kind: CardKind; name: string; count: number }
export interface List { tournament: number; archetype: string; placing: number; cards: ListCard[] }

/** `SET-number` with a numeric number unpadded, the form Limitless links use. */
export function pk(set: string, number: string): string {
  return `${set.toUpperCase()}-${/^\d+$/.test(number) ? String(Number(number)) : number.toUpperCase()}`
}

export function parseLists(html: string, tournament: number): List[] {
  const lists: List[] = []
  const blocks = html.split('<div class="tournament-decklist">').slice(1)
  for (const [i, block] of blocks.entries()) {
    const toggle = /data-toggle data-target="[^"]*">\s*(\d+)/.exec(block)
    const title = /<div class="decklist" [^>]*data-title="([^"]*)"/.exec(block)
    if (!title) throw new Error(`list ${i}: no title`)
    const cards: ListCard[] = []
    const re = /<div class="decklist-card" data-id="(\d+)" data-set="([^"]*)" data-number="([^"]*)"[^>]*?data-type="(\w+)" data-name="([^"]*)"[\s\S]*?<span class="card-count">(\d+)<\/span>/g
    for (const m of block.matchAll(re)) {
      cards.push({
        limitlessId: m[1], set: m[2], number: m[3], kind: m[4] as CardKind,
        name: decode(m[5]), count: Number(m[6]),
      })
    }
    const total = cards.reduce((n, c) => n + c.count, 0)
    if (total !== 60) throw new Error(`tournament ${tournament} list ${i} (${decode(title[1])}) has ${total} cards`)
    lists.push({ tournament, archetype: decode(title[1]), placing: toggle ? Number(toggle[1]) : i + 1, cards })
  }
  return lists
}
