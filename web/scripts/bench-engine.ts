// How fast the engine plays random games, on one core. Run it before and
// after touching the engine: npm run bench (or npm run bench -- 1000).
//
// The outcome is a hash of how every game ended, and only a rules or card
// change may change it.

import decksJson from '../src/game/catalog/fixtures/decks.json'
import type { FixtureDeck } from '../src/game/catalog/types'
import { gameDb as db } from '../src/game/db'
import { legalActions } from '../src/game/engine/actions'
import { initialState, runStep } from '../src/game/engine/game'
import { randomAction, randomAnswer, seededRandom } from '../src/game/engine/random'
import { fixtureDeck } from '../src/game/engine/testing'
import type { Action, Answer } from '../src/game/engine/types'

const MAX_INPUTS = 3000

const decks = (decksJson as FixtureDeck[]).map(fixtureDeck)

function play(games: number) {
  let inputs = 0
  let outcome = 0
  const start = performance.now()
  for (let g = 0; g < games; g++) {
    const rand = seededRandom(g + 1)
    let s = initialState({ seed: g + 1, decks: [decks[g % decks.length], decks[(g * 7 + 3) % decks.length]] })
    let action: Action = { type: 'start' }
    for (let i = 0; i < MAX_INPUTS;) {
      const answers: Answer[] = []
      let next = runStep(db, s, { action, answers }, true)
      i++
      inputs++
      while (next.pendingPrompt) {
        answers.push(randomAnswer(next.pendingPrompt, rand))
        next = runStep(db, s, { action, answers }, true)
        i++
        inputs++
      }
      s = next
      if (s.phase === 'over') break
      action = randomAction(legalActions({ s, db }), rand)
    }
    outcome = (Math.imul(outcome, 31) + s.rng + s.turn * 7 + (s.winner === 1 ? 1 : 0)) >>> 0
  }
  const seconds = (performance.now() - start) / 1000
  return { games, seconds, inputs, outcome }
}

play(20) // let the JIT warm up
const r = play(Number(process.argv.slice(2).find(a => /^\d+$/.test(a)) ?? 300))
console.log(`${r.games} games in ${r.seconds.toFixed(2)}s: ${(r.games / r.seconds).toFixed(0)} games/s, ${Math.round(r.inputs / r.seconds)} inputs/s, outcome ${r.outcome}`)
