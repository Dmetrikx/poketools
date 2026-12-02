import { actionKey } from '@/game/engine/actions'
import { abilityImpl } from '@/game/engine/modifiers'
import { topCard } from '@/game/engine/rules'
import type { Action, Ctx, GameState, Slot, TurnRecord } from '@/game/engine/types'

export type AbilityState = 'ready' | 'used'

/** An activated ability on a Pokémon in play that can be used now, or was used this turn. */
export interface AbilityMark {
  name: string
  state: AbilityState
}

/** Abilities used this turn. Read-only, unlike the engine's `thisTurn`, which adds a missing record. */
export function usedThisTurn(s: GameState): TurnRecord['abilities'] {
  const last = s.history[s.history.length - 1]
  return last && last.turn === s.turn ? last.abilities : []
}

/**
 * The Pokémon's activated abilities worth showing: ready (a legal action now)
 * or used this turn. Abilities that can't be used for another reason, and
 * passive ones, get no mark.
 */
export function abilityMarks(ctx: Ctx, legal: Action[], slot: Slot): AbilityMark[] {
  const top = slot.stack[slot.stack.length - 1]
  const cardId = ctx.s.cards[top].cardId
  const keys = new Set(legal.filter(a => a.type === 'useAbility').map(actionKey))
  const used = usedThisTurn(ctx.s)
  const out: AbilityMark[] = []
  for (const ab of topCard(ctx, slot).abilities ?? []) {
    const impl = abilityImpl(ctx, cardId, ab.name)
    if (!impl?.use || impl.fromHand) continue
    if (keys.has(actionKey({ type: 'useAbility', source: slot.id, ability: ab.name }))) out.push({ name: ab.name, state: 'ready' })
    else if (used.some(u => u.slot === slot.id && u.name === ab.name)) out.push({ name: ab.name, state: 'used' })
  }
  return out
}
