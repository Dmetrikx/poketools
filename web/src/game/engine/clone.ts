import type { GameState, PlayerState, Slot, TurnRecord } from './types'

// Copies a state several times faster than structuredClone, which matters
// because every step and every answer starts from a copy. Each function
// names every field, so the compiler rejects a copy that misses a new one.

/**
 * An independent copy of a state. Data that never changes once it's made is
 * shared rather than copied: the card list, log entries, markers and the
 * records inside a turn's history. Add or remove those, never edit one.
 */
export function cloneState(s: GameState): GameState {
  return {
    cards: s.cards,
    players: [clonePlayer(s.players[0]), clonePlayer(s.players[1])],
    stadium: s.stadium,
    stadiumHalf: s.stadiumHalf,
    turn: s.turn,
    turnPlayer: s.turnPlayer,
    firstPlayer: s.firstPlayer,
    phase: s.phase,
    winner: s.winner,
    rng: s.rng,
    coins: s.coins.slice(),
    pendingPrompt: s.pendingPrompt,
    log: s.log.slice(),
    markers: s.markers.slice(),
    nextMarkerId: s.nextMarkerId,
    history: s.history.map(cloneTurn),
    resolving: s.resolving.slice(),
    usedOnce: s.usedOnce.slice(),
    known: s.known.slice(),
  } satisfies Required<GameState>
}

function clonePlayer(p: PlayerState): PlayerState {
  return {
    deck: p.deck.slice(),
    hand: p.hand.slice(),
    discard: p.discard.slice(),
    prizes: p.prizes.slice(),
    active: p.active && cloneSlot(p.active),
    bench: p.bench.map(cloneSlot),
    mulligans: p.mulligans,
    flags: { ...p.flags },
  } satisfies Required<PlayerState>
}

function cloneSlot(slot: Slot): Slot {
  // A spread, because hitBy is absent until the Pokémon is hit. hitBy itself
  // is replaced, never edited.
  return { ...slot, stack: slot.stack.slice(), energy: slot.energy.slice(), tools: slot.tools.slice() }
}

function cloneTurn(t: TurnRecord): TurnRecord {
  return {
    turn: t.turn,
    player: t.player,
    knockOuts: t.knockOuts.slice(),
    attacks: t.attacks.slice(),
    movedToActive: t.movedToActive.slice(),
    supporters: t.supporters.slice(),
    abilities: t.abilities.slice(),
    stadiumUsed: t.stadiumUsed,
  } satisfies Required<TurnRecord>
}
