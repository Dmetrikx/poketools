import { describe, expect, it } from 'vitest'
import { E, setup, uid } from '@/game/cards/testkit'
import { runStep } from '@/game/engine/game'
import { gameDb } from '@/game/db'
import type { Prompt } from '@/game/engine/types'
import { answersOnClick, canAdd, countLine, placement, restOfDeck, toggle } from './promptPicks'

const GOLDEEN = 'PBL-13'

describe('placement', () => {
  const s = setup({ p0: { active: GOLDEEN, hand: [GOLDEEN, GOLDEEN] }, p1: { active: GOLDEEN } })
  const [h0, h1] = s.players[0].hand
  const deckCard = s.players[0].deck[0]

  it('answers hand picks in the hand, face up only', () => {
    expect(placement({ kind: 'chooseCards', player: 0, title: '', options: [h0, h1], min: 1, max: 1 }, s)).toBe('hand')
    expect(placement({ kind: 'chooseCards', player: 0, title: '', options: [h0, h1], min: 1, max: 1, hidden: true }, s)).toBe('tray')
    expect(placement({ kind: 'chooseCards', player: 0, title: '', options: [h0, deckCard], min: 1, max: 1 }, s)).toBe('tray')
    // Not the asked player's hand.
    expect(placement({ kind: 'chooseCards', player: 1, title: '', options: [h0], min: 1, max: 1 }, s)).toBe('tray')
  })

  it('puts Pokémon prompts on the board and the rest in dialogs', () => {
    expect(placement({ kind: 'choosePokemon', player: 0, title: '', options: [1], min: 1, max: 1 }, s)).toBe('board')
    expect(placement({ kind: 'distribute', player: 0, title: '', options: [1, 2], total: 3 }, s)).toBe('board')
    expect(placement({ kind: 'order', player: 0, title: '', cards: [1, 2] }, s)).toBe('tray')
    expect(placement({ kind: 'yesNo', player: 0, title: '' }, s)).toBe('dialog')
    expect(placement({ kind: 'chooseOption', player: 0, title: '', options: ['a', 'b'] }, s)).toBe('dialog')
  })
})

describe('restOfDeck', () => {
  const ENERGY_SEARCH = 'POR-72'
  const search = (deck: string[]) => {
    const s = setup({ p0: { active: GOLDEEN, hand: [ENERGY_SEARCH], deck }, p1: { active: GOLDEEN } })
    return runStep(gameDb, s, { action: { type: 'playTrainer', card: uid(s, 0, 'hand', ENERGY_SEARCH) }, answers: [] })
  }

  it('is what a search can\'t choose', () => {
    const s = search([GOLDEEN, E.P, GOLDEEN])
    const [a, energy, b] = s.players[0].deck
    expect(s.pendingPrompt).toMatchObject({ options: [energy] })
    expect(restOfDeck(s.pendingPrompt!, s)).toEqual([a, b])
  })

  it('is the whole deck when nothing matches', () => {
    const s = search([GOLDEEN, GOLDEEN])
    expect(s.pendingPrompt).toMatchObject({ options: [] })
    expect(placement(s.pendingPrompt!, s)).toBe('tray')
    expect(countLine(s.pendingPrompt!, 0)).toBe('')
    expect(restOfDeck(s.pendingPrompt!, s)).toEqual(s.players[0].deck)
  })

  it('is empty for other choices, even of cards in the deck', () => {
    const s = setup({ p0: { active: GOLDEEN }, p1: { active: GOLDEEN } })
    const [top] = s.players[0].deck
    expect(restOfDeck({ kind: 'chooseCards', player: 0, title: '', options: [top], min: 0, max: 1 }, s)).toEqual([])
    expect(restOfDeck({ kind: 'yesNo', player: 0, title: '' }, s)).toEqual([])
  })

  it('never shows cards the player is only looking at the top of the deck for', () => {
    const POKEGEAR = 'SVI-186'
    const SUPPORTER = 'TWM-145'
    const s = setup({ p0: { active: GOLDEEN, hand: [POKEGEAR], deck: [SUPPORTER, ...Array<string>(9).fill(E.P)] }, p1: { active: GOLDEEN } })
    const mid = runStep(gameDb, s, { action: { type: 'playTrainer', card: uid(s, 0, 'hand', POKEGEAR) }, answers: [] })
    expect(mid.pendingPrompt?.kind).toBe('chooseCards')
    expect(restOfDeck(mid.pendingPrompt!, mid)).toEqual([])
  })
})

describe('picking', () => {
  it('toggles, replaces a single pick, and stops at the limit', () => {
    expect(toggle([], 3, 2)).toEqual([3])
    expect(toggle([3], 3, 2)).toEqual([])
    expect(toggle([3], 4, 1)).toEqual([4])
    expect(toggle([3, 4], 5, 2)).toEqual([3, 4])
  })

  it('answers a single required pick on click', () => {
    expect(answersOnClick({ kind: 'choosePokemon', player: 0, title: '', options: [1, 2], min: 1, max: 1 })).toBe(true)
    expect(answersOnClick({ kind: 'choosePokemon', player: 0, title: '', options: [1, 2], min: 0, max: 1 })).toBe(false)
  })

  it('describes the count', () => {
    const p: Prompt = { kind: 'chooseCards', player: 0, title: '', options: [1, 2, 3], min: 1, max: 2 }
    expect(countLine(p, 1)).toBe('Choose 1–2 · 1 chosen')
    expect(countLine({ kind: 'distribute', player: 0, title: '', options: [1, 2], total: 4 }, 3)).toBe('1 of 4 left to place')
  })

  it('respects maxEach', () => {
    const p: Extract<Prompt, { kind: 'distribute' }> = { kind: 'distribute', player: 0, title: '', options: [1, 2], total: 4, maxEach: [1, 4] }
    expect(canAdd(p, [1, 0], 0)).toBe(false)
    expect(canAdd(p, [1, 0], 1)).toBe(true)
    expect(canAdd(p, [1, 3], 1)).toBe(false)
  })
})
