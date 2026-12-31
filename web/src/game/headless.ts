// The simulator without a table: what bots, benchmarks and training code
// play through. Nothing here or under it may import from the rest of the app
// (ESLint checks), so another project can use web/src/game as it is.
//
// A bot must only be given `sim.view(player)` and `sim.world(player, seed)`.
// The Sim itself, like GameState, holds both hands and the deck order.

import { legalActions, perform } from './engine/actions'
import { cloneState } from './engine/clone'
import { initialState, type GameRecord, type Step } from './engine/game'
import { knownTo, settleKnowledge, viewFor, type View } from './engine/knowledge'
import { checkAnswer } from './engine/prompt'
import { seededRandom } from './engine/random'
import { isBasicPokemon } from './engine/rules'
import type { Action, Answer, Db, GameState, PlayerId, Proc, Prompt } from './engine/types'

export { catalog, gameDb } from './db'
export { createCatalog, resolveEntry, type EntryRef } from './catalog/resolve'
export { actionKey, legalActions } from './engine/actions'
export { cloneState } from './engine/clone'
export { initialState, replay, RULES_VERSION, runStep, type GameRecord, type Step } from './engine/game'
export { HIDDEN, viewFor, type View } from './engine/knowledge'
export { checkAnswer, forcedAnswer } from './engine/prompt'
export { randomAction, randomAnswer, seededRandom } from './engine/random'
export * as rules from './engine/rules'
export * as select from './effects/select'
export type * from './catalog/types'
export type * from './engine/types'

/** Hidden cards dealt again part-way through a step, to run the step the same way again. */
interface Deal {
  /** How many answers the step had. */
  after: number
  /** For each uid, the card that takes its place. */
  to: number[]
  player: PlayerId
  rng: number
  /** What the cards are from here on, if they came from another list. */
  cards?: GameState['cards']
}

/** The step being played: enough to run it again from the state before it. */
interface Current {
  before: GameState
  action: Action
  answers: Answer[]
  deals: Deal[]
}

/**
 * A game being played, for programs. Unlike `Game` it keeps no history of
 * states and doesn't re-run a step for each answer, and it can be copied at
 * any point. `state` is live: answering a prompt changes it in place.
 */
export class Sim {
  readonly db: Db
  /** Steps finished since this Sim was made; a fork or a world starts with none. */
  readonly steps: Step[] = []
  private s: GameState
  private current: Current | null = null
  /** The step's procedure, waiting for an answer. */
  private proc: Proc | null = null

  /** Wraps a state between steps. */
  constructor(db: Db, state: GameState) {
    if (state.pendingPrompt) throw new Error('a Sim needs a state between steps')
    this.db = db
    this.s = state
  }

  /** A new game, dealt and waiting for its first choice. */
  static start(db: Db, game: Pick<GameRecord, 'seed' | 'decks'>): Sim {
    const sim = new Sim(db, initialState(game))
    sim.act({ type: 'start' })
    return sim
  }

  get state(): GameState {
    return this.s
  }

  get prompt(): Prompt | null {
    return this.s.pendingPrompt
  }

  get over(): boolean {
    return this.s.phase === 'over'
  }

  /** Whose choice it is. */
  get player(): PlayerId {
    return this.s.pendingPrompt?.player ?? this.s.turnPlayer
  }

  /** Every legal action; none while a prompt is pending. */
  actions(): Action[] {
    return legalActions({ s: this.s, db: this.db })
  }

  /** Plays one of `actions()`. Whether it is one isn't checked: that costs more than playing it. */
  act(action: Action): void {
    if (this.prompt) throw new Error('answer the pending prompt first')
    this.run({ before: this.s, action, answers: [], deals: [] })
  }

  answer(answer: Answer): void {
    const { prompt, current, proc } = this
    if (!prompt || !current || !proc) throw new Error('nothing to answer')
    const err = checkAnswer(prompt, answer)
    if (err) throw new Error(`"${prompt.title}": ${err}`)
    current.answers.push(answer)
    this.s.pendingPrompt = null
    this.advance(proc.next(answer))
  }

  /** What a player may know about the game now. */
  view(player: PlayerId): View {
    return viewFor(this.s, player)
  }

  /** An independent copy that will play out the same way, coin flips and all. */
  fork(): Sim {
    const { current } = this
    if (!current) return new Sim(this.db, this.s)
    // A procedure can't be copied, so the copy runs the step again to get its own.
    const copy = new Sim(this.db, current.before)
    copy.run({ ...current, answers: [...current.answers], deals: [...current.deals] })
    return copy
  }

  /**
   * A copy in which everything the player doesn't know is dealt again at
   * random: hidden cards change places within their owner's half, and coin
   * flips and shuffles to come are new. The player's view of it is the same
   * as their view of the real game.
   *
   * With `cards`, the hidden cards are those instead: for a player who
   * doesn't know the other decklist and can only guess it. It's `state.cards`
   * with other ids for cards the player doesn't know. Reuse the array for as
   * long as the guess stays the same: what a deck can do is remembered by it.
   */
  world(player: PlayerId, seed: number, cards?: GameState['cards']): Sim {
    if (cards) this.checkGuess(player, cards)
    const rand = seededRandom(seed)
    const to = this.newDeal(player, rand, cards ?? this.s.cards)
    const rng = Math.floor(rand() * 4294967296) >>> 0
    const { current } = this
    if (!current) {
      const s = cloneState(this.s)
      deal(s, { to, player, rng, cards })
      return new Sim(this.db, s)
    }
    // Take the step to the same prompt, then deal again there: what the
    // step has shown so far stays as it was.
    const sim = new Sim(this.db, current.before)
    sim.run({ ...current, answers: [...current.answers], deals: [...current.deals, { after: current.answers.length, to, player, rng, cards }] })
    return sim
  }

  /** Runs a step from its start through the answers it already has. */
  private run(current: Current): void {
    const { before, action, answers, deals } = current
    this.current = current
    this.s = cloneState(before)
    this.proc = perform({ s: this.s, db: this.db }, action, true)
    let r = this.proc.next()
    for (let i = 0; ; i++) {
      for (const d of deals) if (d.after === i) deal(this.s, d)
      if (i === answers.length) break
      if (r.done) throw new Error('more answers than prompts')
      r = this.proc.next(answers[i])
    }
    this.advance(r)
  }

  private advance(r: IteratorResult<Prompt, void>): void {
    if (!r.done) {
      this.s.pendingPrompt = r.value
      return
    }
    const { before, action, answers } = this.current!
    settleKnowledge(before, this.s)
    this.steps.push({ action, answers })
    this.current = null
    this.proc = null
  }

  /** A guess can't be wrong about a card the player knows, or the world wouldn't look the same to them. */
  private checkGuess(player: PlayerId, cards: GameState['cards']): void {
    const known = knownTo(this.s, player)
    const fits = cards.length === this.s.cards.length
      && this.s.cards.every((c, uid) => cards[uid].owner === c.owner && (!known[uid] || cards[uid].cardId === c.cardId))
    if (!fits) throw new Error(`the guess doesn't fit what player ${player} knows`)
  }

  /**
   * For each uid, the card that takes its place in a new deal the player
   * can't tell from this one. It's worked out from the places to fill and the
   * cards that could be there, never from which card is really where, so not
   * even the choice of world for a seed gives anything away.
   */
  private newDeal(player: PlayerId, rand: () => number, list: GameState['cards']): number[] {
    const { s } = this
    const known = knownTo(s, player)
    const to = s.cards.map((_, uid) => uid)
    const shuffled = (cards: number[]) => {
      const uids = inOrder(cards, s.cards.length)
      for (let i = uids.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [uids[i], uids[j]] = [uids[j], uids[i]]
      }
      return uids
    }
    const fill = (places: number[], cards: number[]) => places.forEach((u, i) => { to[u] = cards[i] })
    const basicIn = (cards: GameState['cards']) => (u: number) => isBasicPokemon(this.db.card(cards[u].cardId))
    const basic = basicIn(list)
    const hidden = (uids: number[]) => uids.filter(u => !known[u])
    for (const { active, bench, hand, deck, prizes } of s.players) {
      // The only hidden Pokémon are the ones face down during setup.
      const faceDown = hidden((active ? [active, ...bench] : bench).flatMap(x => x.stack))
      const inHand = hidden(hand)
      const places = [...faceDown, ...inHand, ...hidden(deck), ...hidden(prizes)]
      // A kept opening hand has a Basic in it, and mulligans are public.
      const kept = s.phase === 'setup' && !faceDown.length && inHand.some(basicIn(s.cards)) && !hand.some(u => known[u] && basic(u))
      if (places.filter(basic).length < Math.max(faceDown.length, Number(kept))) throw new Error('the guess has too few Basic Pokémon')
      let cards: number[]
      do {
        cards = shuffled(places)
      } while (kept && !cards.slice(0, inHand.length).some(basic))
      // A face-down Pokémon is a Basic.
      faceDown.forEach((_, i) => {
        const j = cards.findIndex((u, k) => k >= i && basic(u));
        [cards[i], cards[j]] = [cards[j], cards[i]]
      })
      fill(places, cards)
      // A player who knows which cards their Prizes are doesn't know which is which.
      fill([...prizes], shuffled(prizes.map(u => to[u])))
    }
    return to
  }
}

/** Cards by uid. Each is there once and below `size`, so they needn't be compared. This runs for every world. */
function inOrder(uids: readonly number[], size: number): number[] {
  const there = new Uint8Array(size)
  for (const u of uids) there[u] = 1
  const out: number[] = []
  for (let u = 0; u < size; u++) if (there[u]) out.push(u)
  return out
}

/**
 * Swaps hidden cards for the ones that take their places. It edits the lists
 * a state already has, because a step waiting on a prompt holds on to them.
 */
function deal(s: GameState, { to, player, rng, cards }: Omit<Deal, 'after'>): void {
  if (cards) s.cards = cards
  const move = (uids: number[]) => uids.forEach((u, i) => { uids[i] = to[u] })
  for (const pl of s.players) {
    for (const zone of [pl.deck, pl.hand, pl.prizes]) move(zone)
    // The only hidden Pokémon are the ones face down during setup.
    for (const slot of pl.active ? [pl.active, ...pl.bench] : pl.bench) {
      slot.id = to[slot.id]
      move(slot.stack)
    }
  }
  // What the other player knows is about places, so it moves with the cards;
  // what this player knows is unchanged (known Prizes only trade places).
  const mine = player === 0 ? 1 : 2
  const known = s.known.slice()
  known.forEach((k, uid) => { s.known[to[uid]] = (known[to[uid]] & mine) | (k & ~mine) })
  s.rng = rng
}
