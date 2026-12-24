import { describe, expect, it } from 'vitest'
import decksJson from '../catalog/fixtures/decks.json'
import type { FixtureDeck } from '../catalog/types'
import { legalActions } from './actions'
import { cloneState } from './clone'
import { Game, replay } from './game'
import { checkAnswer } from './prompt'
import { randomAction, randomAnswer, seededRandom } from './random'
import { allZoneCards } from './rules'
import { catalogDb, fixtureDeck } from './testing'

const decks = decksJson as FixtureDeck[]
const MAX_INPUTS = 400
const OPPONENTS = 2

/**
 * Freezes a state all the way down, so a step that edits the state it
 * started from (or data `cloneState` shares with it) throws.
 */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}

describe('fuzz: random legal play', () => {
  for (const [i, deck] of decks.entries()) {
    it(`${deck.archetype} vs ${OPPONENTS} opponents`, () => {
      for (let k = 1; k <= OPPONENTS; k++) {
        const opponent = decks[(i + k) % decks.length]
        const seed = i * 100 + k
        const rand = seededRandom(seed)
        const game = new Game(catalogDb, { seed, decks: [fixtureDeck(deck), fixtureDeck(opponent)] })
        const n = game.state.cards.length
        const label = `${deck.archetype} vs ${opponent.archetype} (seed ${seed})`

        for (let inputs = 0; inputs < MAX_INPUTS && game.state.phase !== 'over'; inputs++) {
          expect(cloneState(game.state), `${label}: clone`).toEqual(game.state)
          deepFreeze(game.state)
          const prompt = game.prompt
          if (prompt) {
            const answer = randomAnswer(prompt, rand)
            expect(checkAnswer(prompt, answer), `${label}: ${prompt.title}`).toBeNull()
            game.dispatch({ answer })
          } else {
            const actions = legalActions({ s: game.state, db: catalogDb })
            expect(actions.length, `${label}: no legal action`).toBeGreaterThan(0)
            game.dispatch({ action: randomAction(actions, rand) })
          }
          const cards = allZoneCards({ s: game.state, db: catalogDb }).sort((x, y) => x - y)
          expect(cards, `${label}: card conservation`).toEqual([...Array(n).keys()])
        }

        expect(replay(catalogDb, game.record), `${label}: replay`).toEqual(game.state)
      }
    })
  }
})
