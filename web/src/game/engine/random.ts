import type { Action, Answer, Prompt } from './types'

/** Seeded random numbers in [0, 1) for whoever plays the game, separate from the game's own RNG. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WEIGHT: Record<Action['type'], number> = {
  attack: 6, playBasic: 3, evolve: 4, attachEnergy: 4, playTrainer: 2, useAbility: 2, retreat: 0.5,
  endTurn: 1, start: 1, concede: 0, judge: 0, stadiumAction: 1,
}

/** A random action, weighted so games develop and end. */
export function randomAction(actions: Action[], rand: () => number): Action {
  const total = actions.reduce((n, a) => n + WEIGHT[a.type], 0)
  let r = rand() * total
  for (const a of actions) if ((r -= WEIGHT[a.type]) <= 0) return a
  return actions[actions.length - 1]
}

/** A random valid answer to a prompt, for fuzzing and placeholder opponents. */
export function randomAnswer(p: Prompt, rand: () => number): Answer {
  const pickN = <T>(items: T[], n: number): T[] => {
    const pool = [...items]
    const out: T[] = []
    while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0])
    return out
  }
  switch (p.kind) {
    case 'chooseCards':
    case 'choosePokemon': {
      const lo = Math.min(p.min, p.options.length)
      const hi = Math.min(p.max, p.options.length)
      return pickN(p.options, lo + Math.floor(rand() * (hi - lo + 1)))
    }
    case 'chooseOption':
      return [Math.floor(rand() * p.options.length)]
    case 'yesNo':
      return [rand() < 0.5 ? 1 : 0]
    case 'order':
      return pickN(p.cards, p.cards.length)
    case 'distribute': {
      const counts = p.options.map(() => 0)
      for (let left = p.total; left > 0;) {
        const i = Math.floor(rand() * counts.length)
        if (p.maxEach && counts[i] >= p.maxEach[i]) {
          if (counts.every((n, j) => n >= p.maxEach![j])) break
          continue
        }
        counts[i]++
        left--
      }
      return counts
    }
  }
}
