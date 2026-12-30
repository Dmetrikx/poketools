import { describe, expect, it } from 'vitest'
import decksJson from './catalog/fixtures/decks.json'
import type { FixtureDeck } from './catalog/types'
import { E, answers, db, drive, play, setup, uid } from './cards/testkit'
import { runStep } from './engine/game'
import { HIDDEN, knownTo, viewFor } from './engine/knowledge'
import { allZoneCards, isBasicPokemon } from './engine/rules'
import { fixtureDeck } from './engine/testing'
import type { GameState, PlayerId } from './engine/types'
import { legalActions, randomAction, randomAnswer, replay, seededRandom, Sim } from './headless'

const decks = decksJson as FixtureDeck[]
const GOLDEEN = 'PBL-13', DREEPY = 'TWM-128', DRAKLOAK = 'TWM-129'

/** One random input: an answer to the prompt or a legal action. */
function step(sim: Sim, rand: () => number): void {
  if (sim.prompt) sim.answer(randomAnswer(sim.prompt, rand))
  else sim.act(randomAction(sim.actions(), rand))
}

function start(i: number, j: number, seed: number): Sim {
  return Sim.start(db, { seed, decks: [fixtureDeck(decks[i]), fixtureDeck(decks[j])] })
}

describe('Sim', () => {
  it('plays the game the recorded steps replay to', () => {
    for (let i = 0; i < decks.length; i += 3) {
      const j = (i + 5) % decks.length
      const rand = seededRandom(i)
      const sim = start(i, j, i + 1)
      while (!sim.over) step(sim, rand)
      expect(replay(db, { seed: i + 1, decks: [fixtureDeck(decks[i]), fixtureDeck(decks[j])], steps: sim.steps })).toEqual(sim.state)
    }
  })

  it('forks into a copy that plays out the same and leaves the original alone', () => {
    const sim = start(0, 1, 7)
    const rand = seededRandom(7)
    for (let n = 0; !sim.over; n++) {
      if (n % 5 === 0) {
        const at = structuredClone(sim.state)
        const [a, b] = [sim.fork(), sim.fork()]
        const [ra, rb] = [seededRandom(n), seededRandom(n)]
        for (let k = 0; k < 12 && !a.over; k++) { step(a, ra); step(b, rb) }
        expect(a.state).toEqual(b.state)
        expect(sim.state).toEqual(at)
      }
      step(sim, rand)
    }
  })

  it('rejects an answer that does not fit the prompt', () => {
    const sim = start(0, 1, 1)
    expect(sim.prompt).not.toBeNull()
    expect(() => sim.answer([99])).toThrow()
    expect(() => sim.act({ type: 'endTurn' })).toThrow(/pending prompt/)
  })
})

describe('worlds', () => {
  // The one property that matters: whatever a player doesn't know can be
  // dealt again without a trace in what they see.
  for (let i = 0; i < decks.length; i++) {
    it(`look the same to the player: ${decks[i].archetype}`, () => {
      const sim = start(i, (i + 11) % decks.length, i + 1)
      const rand = seededRandom(i + 1)
      for (let n = 0; !sim.over && n < 250; n++) {
        for (const p of sim.prompt ? [sim.player] : ([0, 1] as PlayerId[])) {
          const view = sim.view(p)
          const world = sim.world(p, n * 2 + p)
          expect(world.view(p)).toEqual(view)
          expect(allZoneCards({ s: world.state, db }).sort((a, b) => a - b)).toEqual(allZoneCards({ s: sim.state, db }).sort((a, b) => a - b))
          if (!sim.prompt && p === sim.player) {
            expect(world.actions()).toEqual(sim.actions())
            expect(legalActions({ s: view.state, db })).toEqual(sim.actions())
          }
        }
        step(sim, rand)
      }
    })
  }

  // Otherwise a bot could play differently depending on cards it can't see.
  it('depend on the seed and nothing the player does not know', () => {
    for (let i = 0; i < 9; i++) {
      const sim = start(i * 4, (i * 7 + 2) % decks.length, i + 20)
      const rand = seededRandom(i)
      for (let n = 0; !sim.over && n < 200; n++) {
        for (const p of sim.prompt ? [sim.player] : ([0, 1] as PlayerId[])) {
          expect(sim.world(p, n + 1000).world(p, n).state).toEqual(sim.world(p, n).state)
        }
        step(sim, rand)
      }
    }
  })

  /** What a player could take the cards to be who thinks the other deck is `list`: the cards they know, and the first ones of the list. */
  function guess(sim: Sim, p: PlayerId, list: string[]): GameState['cards'] {
    const known = knownTo(sim.state, p)
    const left = [...list].sort((a, b) => Number(isBasicPokemon(db.card(b))) - Number(isBasicPokemon(db.card(a))))
    return sim.state.cards.map((c, uid) => (c.owner === p || known[uid] ? c : { owner: c.owner, cardId: left.shift()! }))
  }
  const listOf = (cards: GameState['cards'], owner: PlayerId) => cards.filter(c => c.owner === owner).map(c => c.cardId).sort()

  it('can be dealt from a guess at the other decklist, without a trace in what the player sees', () => {
    for (let i = 0; i < decks.length; i += 4) {
      const sim = start(i, (i + 11) % decks.length, i + 70)
      const other = fixtureDeck(decks[(i + 5) % decks.length])
      const rand = seededRandom(i + 70)
      for (let n = 0; !sim.over && n < 250; n++) {
        for (const p of sim.prompt ? [sim.player] : ([0, 1] as PlayerId[])) {
          const cards = guess(sim, p, other)
          const world = sim.world(p, n, cards)
          const [seen, view] = [world.view(p), sim.view(p)]
          expect(seen.state).toEqual({ ...view.state, cards })
          expect(seen.unseen[p]).toEqual(view.unseen[p])
          expect(listOf(world.state.cards, p === 0 ? 1 : 0)).toEqual(listOf(cards, p === 0 ? 1 : 0))
          expect(world.fork().state).toEqual(world.state)
          if (!sim.prompt && p === sim.player) expect(world.actions()).toEqual(sim.actions())
          // Which cards are really there makes no difference, and neither does the real list.
          const elsewhere = sim.world(p, n + 1000, guess(sim, p, fixtureDeck(decks[(i + 8) % decks.length])))
          expect(elsewhere.world(p, n, cards).state).toEqual(world.state)
        }
        step(sim, rand)
      }
    }
  })

  it('can be played to the end when dealt from a guess', () => {
    for (let i = 0; i < 12; i++) {
      const sim = start(i * 3, (i * 5 + 1) % decks.length, i + 90)
      const rand = seededRandom(i)
      for (let n = 0; !sim.over; n++) {
        if (n % 9 === 0) {
          const world = sim.world(sim.player, n, guess(sim, sim.player, fixtureDeck(decks[(i * 7 + 3) % decks.length])))
          const r = seededRandom(n)
          for (let k = 0; !world.over && k < 1000; k++) step(world, r)
          expect(world.over).toBe(true)
        }
        step(sim, rand)
      }
    }
  })

  it('refuse a guess that is wrong about a card the player knows', () => {
    const sim = new Sim(db, setup({ p0: { active: DREEPY }, p1: { active: GOLDEEN, hand: [DRAKLOAK] } }))
    const swap = (uid: number) => sim.state.cards.map((c, u) => (u === uid ? { ...c, cardId: E.P } : c))
    expect(() => sim.world(0, 1, swap(sim.state.players[1].active!.id))).toThrow(/doesn't fit/)
    expect(() => sim.world(0, 1, swap(sim.state.players[1].hand[0]))).not.toThrow()
    expect(() => sim.world(1, 1, swap(sim.state.players[1].hand[0]))).toThrow(/doesn't fit/)
  })

  it('can be played to the end from any point, prompts included', () => {
    for (let i = 0; i < 12; i++) {
      const sim = start(i * 3, (i * 5 + 1) % decks.length, i + 50)
      const rand = seededRandom(i)
      for (let n = 0; !sim.over; n++) {
        if (n % 9 === 0) {
          const world = sim.world(sim.player, n)
          const r = seededRandom(n)
          for (let k = 0; !world.over && k < 1000; k++) step(world, r)
          expect(world.over).toBe(true)
        }
        step(sim, rand)
      }
    }
  })

  it('deal every hidden card evenly', () => {
    const s = setup({
      p0: { active: DREEPY },
      p1: { active: GOLDEEN, hand: [DRAKLOAK, E.P, E.P, E.P], deck: Array<string>(10).fill(E.P), prizes: 6 },
    })
    const sim = new Sim(db, s)
    let inHand = 0
    const N = 4000
    for (let k = 0; k < N; k++) {
      const w = sim.world(0, k).state
      if (w.players[1].hand.some(u => w.cards[u].cardId === DRAKLOAK)) inHand++
    }
    // 1 Drakloak among 20 hidden cards, 4 of them in hand: 20%, give or take 4 standard errors.
    expect(Math.abs(inHand / N - 0.2)).toBeLessThan(4 * Math.sqrt((0.2 * 0.8) / N))
  })

  it('flip new coins', () => {
    const sim = start(0, 1, 3)
    expect(new Set([1, 2, 3, 4].map(seed => sim.world(0, seed).state.rng)).size).toBe(4)
  })
})

describe('what a player knows', () => {
  const at = (s: GameState, p: PlayerId, u: number) => knownTo(s, p)[u]
  const board = (p0: object, p1: object = {}) => setup({ p0: { active: DREEPY, ...p0 }, p1: { active: GOLDEEN, ...p1 } })

  it('hides the opponent\'s hand, both decks and both Prizes', () => {
    const s = board({ hand: [E.P] }, { hand: [E.R, E.W] })
    const v = viewFor(s, 0)
    expect(v.state.players[1].hand).toEqual([HIDDEN, HIDDEN])
    expect(v.state.players[0].hand).toEqual(s.players[0].hand)
    for (const p of [0, 1]) for (const zone of ['deck', 'prizes'] as const) expect(new Set(v.state.players[p][zone])).toEqual(new Set([HIDDEN]))
    expect(v.unseen[1].filter(id => id !== E.P)).toEqual([E.W, E.R].sort())
    expect(v.state.rng).toBe(0)
  })

  it('keeps starting Pokémon face down until setup is over', () => {
    const sim = start(0, 1, 2)
    const rand = seededRandom(2)
    const first = () => sim.state.firstPlayer
    while (sim.state.phase === 'setup') {
      const second: PlayerId = first() === 0 ? 1 : 0
      if (sim.state.players[first()].active && sim.player === second) {
        expect(sim.view(second).state.players[first()].active).toBeNull()
      }
      step(sim, rand)
    }
    expect(sim.view(sim.player).state.players[1 - sim.player].active).not.toBeNull()
  })

  it('learns its Prizes from searching the deck, and shows what a card says to reveal', () => {
    const CYRANO = 'SSP-170', EX = 'TWM-130'
    const s = board({ hand: [CYRANO], deck: [EX, E.P, E.P], prizes: [E.R, E.W] })
    expect(viewFor(s, 0).state.players[0].prizes).toEqual([HIDDEN, HIDDEN])
    const n = play(s, CYRANO)
    expect(viewFor(n, 0).state.players[0].prizes).toEqual(n.players[0].prizes)
    expect(viewFor(n, 1).state.players[0].prizes).toEqual([HIDDEN, HIDDEN])
    expect(at(n, 1, uid(n, 0, 'hand', EX))).toBe(true)
  })

  it('remembers a card put on top of the deck until it is shuffled; the opponent never knew it', () => {
    const ACADEMY = 'SFA-54'
    const s = setup({ p0: { active: DREEPY, hand: [DRAKLOAK, E.R] }, p1: { active: GOLDEEN }, stadium: ACADEMY })
    s.known[uid(s, 0, 'hand', DRAKLOAK)] = 3
    const top = uid(s, 0, 'hand', DRAKLOAK)
    const n = drive(s, { type: 'stadiumAction' }, answers([top]))
    expect(n.players[0].deck[0]).toBe(top)
    expect(at(n, 0, top)).toBe(true)
    // The opponent had seen it in the hand, but can't tell which card went on top.
    expect(at(n, 1, top)).toBe(false)
  })

  it('no longer counts on a revealed card once a copy of it is played', () => {
    const s = board({ hand: [GOLDEEN, GOLDEEN] })
    const [seen, other] = s.players[0].hand
    s.known[seen] = 3
    const n = runStep(db, s, { action: { type: 'playBasic', card: other }, answers: [] })
    expect(at(n, 1, other)).toBe(true)
    expect(at(n, 1, seen)).toBe(false)
  })

  it('names the card asking in its prompts', () => {
    const CYRANO = 'SSP-170'
    const s = board({ hand: [CYRANO], deck: ['TWM-130', E.P, E.P] })
    const n = runStep(db, s, { action: { type: 'playTrainer', card: uid(s, 0, 'hand', CYRANO) }, answers: [] })
    expect(n.pendingPrompt?.source).toEqual({ cardId: CYRANO, effect: 'trainer' })
  })
})
