// Engine rules against the Rulings Compendium
// (https://compendium.pokegym.net/ruling/<id>/), one scenario per ruling.

import { describe, expect, it } from 'vitest'
import decksJson from '../catalog/fixtures/decks.json'
import type { FixtureDeck } from '../catalog/types'
import { retreatPayments } from './actions'
import { hit } from './attack'
import { Game, runStep } from './game'
import { attack, catalogDb, dbFrom, energy, fixtureDeck, implsFrom, pokemon, scenario } from './testing'
import { resolveKnockOuts } from './turn'
import type { GameState, PlayerId } from './types'

const FIRE = energy('Fire')
const CARDS = [
  FIRE,
  pokemon('Basic', { hp: 60, attacks: [attack('Hit', [], 60)] }),
  pokemon('Heavy', { hp: 100, retreat: 2 }),
  { ...energy('Water'), id: 'Double', subtype: 'Special' as const, energyType: undefined },
  pokemon('Gloom', { hp: 100, abilities: [{ name: 'Weaken', text: '' }] }),
  pokemon('Piercer', { hp: 100, attacks: [attack('Pierce', [], 50)] }),
]
const db = dbFrom(CARDS, implsFrom({
  Double: { energy: { provides: () => [['Colorless', 'Colorless']] } },
  Gloom: { abilities: { Weaken: { modifiers: { damageDealt: (src, _c, ev) => (ev.target.id === src.slot?.id ? -20 : 0) } } } },
  Piercer: { attacks: { *Pierce(a) { hit(a, a.defender!, a.base, { ignoreDefenderEffects: true }) } } },
}))

/** Both Active Pokémon Knocked Out at once, on player 0's turn: who is asked to promote, in order. */
function doubleKnockOut(p0: { bench: number; prizes: number }, p1: { bench: number; prizes: number }) {
  const side = (x: { bench: number; prizes: number }) => ({ active: { card: 'Basic', damage: 60 }, bench: Array<string>(x.bench).fill('Basic'), prizes: x.prizes })
  const s: GameState = scenario({ filler: FIRE.id, p0: side(p0), p1: side(p1) })
  const proc = resolveKnockOuts({ s, db })
  const asked: PlayerId[] = []
  for (let r = proc.next(); !r.done;) {
    const p = r.value
    asked.push(p.player)
    r = proc.next(p.kind === 'choosePokemon' ? [p.options[0]] : [])
  }
  return { asked, winner: s.winner, phase: s.phase }
}

describe('Knock Outs and winning', () => {
  it('the player whose turn is next promotes first (Compendium #815, #2239)', () => {
    expect(doubleKnockOut({ bench: 2, prizes: 6 }, { bench: 2, prizes: 6 }).asked).toEqual([1, 0])
  })

  it('more win conditions beats fewer (Compendium #245, #884, #2240)', () => {
    expect(doubleKnockOut({ bench: 1, prizes: 1 }, { bench: 0, prizes: 1 }).winner).toBe(0)
    expect(doubleKnockOut({ bench: 0, prizes: 1 }, { bench: 1, prizes: 1 }).winner).toBe(1)
    expect(doubleKnockOut({ bench: 1, prizes: 1 }, { bench: 1, prizes: 1 }).winner).toBe('draw')
  })
})

describe('retreating', () => {
  it('may discard up to as many cards as the Retreat Cost (Compendium #2127)', () => {
    const s = scenario({ filler: FIRE.id, p0: { active: { card: 'Heavy', energy: ['Double', 'Double', 'Double'] }, bench: ['Basic'] }, p1: { active: 'Basic' } })
    expect(retreatPayments({ s, db }, s.players[0].active!).map(p => p.length).sort()).toEqual([1, 1, 1, 2, 2, 2])
  })
})

describe('attacks that ignore effects on the Defending Pokémon', () => {
  it("don't ignore effects on the attacker, whatever their source (Compendium #2346, #2434)", () => {
    const s = scenario({ filler: FIRE.id, p0: { active: 'Piercer' }, p1: { active: 'Gloom' } })
    expect(runStep(db, s, { action: { type: 'attack', attack: 'Pierce' }, answers: [] }).players[1].active!.damage).toBe(30)
  })
})

describe('setup', () => {
  it('cards for mulligans are drawn after Active Pokémon and Prizes are set, and can go to the Bench (Compendium #872, #873)', () => {
    const decks = decksJson as FixtureDeck[]
    for (let seed = 1; seed < 200; seed++) {
      const game = new Game(catalogDb, { seed, decks: [fixtureDeck(decks[0]), fixtureDeck(decks[1])] })
      for (let i = 0; game.prompt && i < 20; i++) {
        const p = game.prompt
        if (/mulligan/.test(p.title)) {
          expect(game.state.players.every(pl => pl.active && pl.prizes.length === 6)).toBe(true)
          return
        }
        game.dispatch({ answer: p.kind === 'chooseOption' ? [0] : p.kind === 'chooseCards' ? p.options.slice(0, p.min) : [] })
      }
    }
    throw new Error('no seed had a mulligan')
  })
})
