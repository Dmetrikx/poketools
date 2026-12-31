import { shuffleInPlace } from './rng'
import type { CardRef, GameState, PlayerId, PlayerState, Slot } from './types'

// Who knows which card is where. The rules never read this: it's what lets
// `viewFor` show one player's side of the game without giving away the rest.
//
// `state.known[uid]` has bit 1 set if player 0 knows which card sits in that
// spot, and bit 2 for player 1. Cards in public zones and in a player's own
// hand always count as known to them, whatever the bits say; the bits say
// what's still known once such a card goes to a hidden zone. When it isn't
// clear whether a player could tell two cards apart, they can't.

const bit = (p: PlayerId): number => (p === 0 ? 1 : 2)
const otherPlayer = (p: PlayerId): PlayerId => (p === 0 ? 1 : 0)

/** The place of a card a player doesn't know. */
export const HIDDEN = -1

/** A player gets to see these cards. */
export function see(s: GameState, p: PlayerId, uids: number[]): void {
  for (const uid of uids) s.known[uid] |= bit(p)
}

/** Both players get to see these cards. */
export function reveal(s: GameState, uids: number[]): void {
  for (const uid of uids) s.known[uid] |= 3
}

/** A player looks through their whole deck, which also tells them what their Prizes are. */
export function seeDeck(s: GameState, p: PlayerId): void {
  see(s, p, s.players[p].prizes)
}

/** Shuffles cards that lie face down: nobody knows which is where any more. */
export function shuffleCards(s: GameState, uids: number[]): void {
  for (const uid of uids) s.known[uid] = 0
  shuffleInPlace(s, uids)
}

/**
 * A player moves one of their own cards from their hand or deck to their hand
 * or deck without showing it. The opponent loses track of it and, if it came
 * from the hand, of the rest of the hand: it could have been any of those.
 * The owner always knows a card they had in hand.
 */
export function moveFaceDown(s: GameState, owner: PlayerId, uid: number, fromHand: boolean): void {
  const keep = ~bit(otherPlayer(owner))
  s.known[uid] &= keep
  if (!fromHand) return
  see(s, owner, [uid])
  for (const u of s.players[owner].hand) s.known[u] &= keep
}

const inPlay = (pl: PlayerState): Slot[] => (pl.active ? [pl.active, ...pl.bench] : pl.bench)

/** Every card both players can see. Pokémon stay face down until setup is over. */
function publicCards(s: GameState): number[] {
  const out = [...s.resolving]
  if (s.stadium !== null) out.push(s.stadium)
  if (s.stadiumHalf !== null) out.push(s.stadiumHalf)
  for (const pl of s.players) {
    out.push(...pl.discard)
    if (s.phase === 'setup') continue
    for (const slot of inPlay(pl)) out.push(...slot.stack, ...slot.energy, ...slot.tools)
  }
  return out
}

/** After a step: records what both players can see now. */
export function settleKnowledge(before: GameState, s: GameState): void {
  for (const uid of publicCards(s)) {
    if (s.known[uid] === 3) continue
    const { owner, cardId } = s.cards[uid]
    const opponent = bit(otherPlayer(owner))
    // A card nobody had seen came from the hand. If the opponent knew of
    // another copy there, this could be that one, so they no longer know.
    if (!(s.known[uid] & opponent) && before.players[owner].hand.includes(uid)) {
      const copy = s.players[owner].hand.find(u => s.known[u] & opponent && s.cards[u].cardId === cardId)
      if (copy !== undefined) s.known[copy] &= ~opponent
    }
    s.known[uid] = 3
  }
  for (const p of [0, 1] as PlayerId[]) see(s, p, s.players[p].hand)
}

/** For each card, whether this player knows which card is in its place. */
export function knownTo(s: GameState, p: PlayerId): boolean[] {
  const out = s.cards.map((_, uid) => (s.known[uid] & bit(p)) !== 0)
  for (const uid of publicCards(s)) out[uid] = true
  for (const uid of s.players[p].hand) out[uid] = true
  if (s.phase === 'setup') for (const slot of inPlay(s.players[p])) out[slot.id] = true
  return out
}

/** The game as one player sees it. */
export interface View {
  me: PlayerId
  /**
   * The state with `HIDDEN` in place of every card this player doesn't know.
   * Prizes and the opponent's hand are sorted, since their order says nothing.
   * `cards` still lists both decks: the players know each other's decklist.
   */
  state: GameState
  /** Card ids of each player's hidden cards, sorted: everything not accounted for in `state`. */
  unseen: [string[], string[]]
}

// Every state of a game shares its list of cards, so they're put in order once.
const orders = new WeakMap<CardRef[], number[]>()

/** Every uid, sorted by card id. */
function byCardId(cards: CardRef[]): number[] {
  let order = orders.get(cards)
  // A list grows while a game is being dealt.
  if (order?.length !== cards.length) {
    const id = (uid: number) => cards[uid].cardId
    order = cards.map((_, uid) => uid).sort((a, b) => (id(a) < id(b) ? -1 : Number(id(a) > id(b))))
    orders.set(cards, order)
  }
  return order
}

export function viewFor(s: GameState, me: PlayerId): View {
  const known = knownTo(s, me)
  const opponent = otherPlayer(me)
  const mask = (uids: number[]) => uids.map(u => (known[u] ? u : HIDDEN))
  const sorted = (uids: number[]) => mask(uids).sort((a, b) => a - b)
  const players = s.players.map((pl, p) => ({
    ...pl,
    deck: mask(pl.deck),
    prizes: sorted(pl.prizes),
    hand: p === me ? pl.hand : sorted(pl.hand),
    ...(s.phase === 'setup' && p === opponent && { active: null, bench: [] }),
  })) as [PlayerState, PlayerState]

  const unseen: [string[], string[]] = [[], []]
  for (const uid of byCardId(s.cards)) if (!known[uid]) unseen[s.cards[uid].owner].push(s.cards[uid].cardId)

  let prompt = s.pendingPrompt?.player === me ? s.pendingPrompt : null
  // A search lists its options in deck order, which the player isn't told.
  if (prompt?.kind === 'chooseCards') prompt = { ...prompt, options: [...prompt.options].sort((a, b) => a - b) }

  return {
    me,
    state: { ...s, players, rng: 0, pendingPrompt: prompt, known: s.known.map((k, uid) => (known[uid] ? k | bit(me) : 0)) },
    unseen,
  }
}

