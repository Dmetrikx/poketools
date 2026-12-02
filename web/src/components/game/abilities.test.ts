import { describe, expect, it } from 'vitest'
import { db, drive, setup } from '@/game/cards/testkit'
import { legalActions } from '@/game/engine/actions'
import type { GameState } from '@/game/engine/types'
import { abilityMarks, usedThisTurn } from './abilities'

const KANGASKHAN = 'MEG-104', CLEFAIRY = 'JTG-56'

const marksOf = (s: GameState, id: number) => {
  const ctx = { s, db }
  const slot = [...s.players[0].bench, ...s.players[1].bench, s.players[0].active!, s.players[1].active!].find(x => x.id === id)!
  return abilityMarks(ctx, legalActions(ctx), slot)
}

describe('abilityMarks', () => {
  const start = () => setup({ p0: { active: KANGASKHAN, bench: [KANGASKHAN, CLEFAIRY] }, p1: { active: KANGASKHAN } })

  it('marks a usable ability ready, and nothing where it can’t be used', () => {
    const s = start()
    expect(marksOf(s, s.players[0].active!.id)).toEqual([{ name: 'Run Errand', state: 'ready' }])
    expect(marksOf(s, s.players[0].bench[0].id)).toEqual([])
    // The opponent's Pokémon: not their turn.
    expect(marksOf(s, s.players[1].active!.id)).toEqual([])
  })

  it('gives passive abilities no mark', () => {
    const s = start()
    expect(marksOf(s, s.players[0].bench[1].id)).toEqual([])
  })

  it('marks an ability used this turn, until the turn ends', () => {
    const s = start()
    const active = s.players[0].active!.id
    const after = drive(s, { type: 'useAbility', source: active, ability: 'Run Errand' })
    expect(marksOf(after, active)).toEqual([{ name: 'Run Errand', state: 'used' }])
    expect(marksOf(after, after.players[0].bench[0].id)).toEqual([])

    const next = drive(after, { type: 'endTurn' })
    expect(usedThisTurn(next)).toEqual([])
    expect(marksOf(next, active)).toEqual([])
  })

  it('reads the turn record without adding one', () => {
    const s = start()
    const before = s.history.length
    usedThisTurn(s)
    abilityMarks({ s, db }, [], s.players[0].active!)
    expect(s.history).toHaveLength(before)
  })
})
