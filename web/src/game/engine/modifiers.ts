import type { AbilityImpl, CardImpl, Effectful, EventType, Handlers, Modifier, Source } from './impl'
import type { CardRef, Ctx, PlayerId, Slot } from './types'

// Collects continuous effects from everything in play: built-in rules, the
// Stadium, timed markers, and each Pokémon's abilities, Tools and Special
// Energy. Ability and Tool locks are resolved first, in two stages:
//   1. rules, the Stadium and markers always apply;
//   2. abilities that lock abilities apply unless stage 1 switched them off.
// So a Stadium can switch off a locking ability, but two locking abilities
// don't switch each other off (each card's "except" clause handles itself).

export interface Bound {
  src: Source
  fx: Effectful
}

interface BoundAbility extends Bound {
  src: Source & { slot: Slot; ability: string }
}

export function cardImpl(ctx: Ctx, cardId: string): CardImpl | undefined {
  return ctx.db.impls?.card(cardId)
}

export function implOf(ctx: Ctx, uid: number): CardImpl | undefined {
  return cardImpl(ctx, ctx.s.cards[uid].cardId)
}

export function abilityImpl(ctx: Ctx, cardId: string, name: string): AbilityImpl | undefined {
  return cardImpl(ctx, cardId)?.abilities?.[name]
}

const topUid = (slot: Slot) => slot.stack[slot.stack.length - 1]

// ── which cards matter ───────────────────────────────────────────────────

/** Something a card can do: change an answer, or react to an event. No name is both. */
type HookName = keyof Modifier | EventType

const has = (fx: Effectful | undefined, hook: HookName): fx is Effectful =>
  !!fx && !!((fx.modifiers as Record<string, unknown> | undefined)?.[hook] ?? (fx.on as Record<string, unknown> | undefined)?.[hook])

/** The parts of a card that have a hook. Which one counts depends on where the card is. */
interface Bearer {
  abilities: { name: string; fx: Effectful }[]
  trainer?: Effectful
  energy?: Effectful
}

/** For each hook asked about so far, the cards of one game that have it by uid, or null when none does. */
interface Bearers {
  db: Ctx['db']
  size: number
  hooks: Map<HookName, (Bearer | undefined)[] | null>
}

// The engine asks what changes an answer many times per action, and for most
// hooks no card in either deck does. Which card a uid is never changes during
// a game, and every copy of its state shares the list, so that's worked out
// once per game. What's in play and what's switched off is never remembered.
const games = new WeakMap<CardRef[], Bearers>()

function bearers(ctx: Ctx, hook: HookName): (Bearer | undefined)[] | null {
  const { cards } = ctx.s
  let game = games.get(cards)
  // A list grows while a game is being dealt.
  if (!game || game.size !== cards.length || game.db !== ctx.db) games.set(cards, (game = { db: ctx.db, size: cards.length, hooks: new Map() }))
  let found = game.hooks.get(hook)
  if (found === undefined) {
    const byId = new Map<string, Bearer | undefined>()
    for (const { cardId } of cards) if (!byId.has(cardId)) byId.set(cardId, bearer(ctx, cardId, hook))
    found = [...byId.values()].some(Boolean) ? cards.map(c => byId.get(c.cardId)) : null
    game.hooks.set(hook, found)
  }
  return found
}

function bearer(ctx: Ctx, cardId: string, hook: HookName): Bearer | undefined {
  const impl = cardImpl(ctx, cardId)
  if (!impl) return undefined
  const { abilities: defined, trainer, energy } = impl
  const abilities = !defined ? [] : (ctx.db.card(cardId).abilities ?? [])
    .filter(a => has(defined[a.name], hook))
    .map(a => ({ name: a.name, fx: defined[a.name] }))
  if (!abilities.length && !has(trainer, hook) && !has(energy, hook)) return undefined
  return { abilities, trainer: has(trainer, hook) ? trainer : undefined, energy: has(energy, hook) ? energy : undefined }
}

// ── what's in play ───────────────────────────────────────────────────────

const PLAYERS: readonly PlayerId[] = [0, 1]

function findSlotById(ctx: Ctx, id: number): Slot | null {
  for (const { active, bench } of ctx.s.players) {
    if (active?.id === id) return active
    const slot = bench.find(b => b.id === id)
    if (slot) return slot
  }
  return null
}

/** Rules, the Stadium and markers with a hook: the sources no lock can switch off. */
function fixedSources(ctx: Ctx, hook: HookName): Bound[] {
  const { s, db: { impls } } = ctx
  const out: Bound[] = []
  if (!impls) return out
  for (const fx of impls.rules()) if (has(fx, hook)) out.push({ src: { kind: 'rule', player: s.turnPlayer, slot: null, uid: null }, fx })
  if (s.stadium !== null) {
    const fx = bearers(ctx, hook)?.[s.stadium]?.trainer
    if (fx) out.push({ src: { kind: 'stadium', player: s.cards[s.stadium].owner, slot: null, uid: s.stadium }, fx })
  }
  for (const m of s.markers) {
    const fx = impls.marker(m.kind)
    if (!has(fx, hook)) continue
    const slot = m.slot === undefined ? null : findSlotById(ctx, m.slot)
    if (m.slot !== undefined && !slot) continue
    out.push({ src: { kind: 'marker', player: m.player, slot, uid: null, marker: m }, fx })
  }
  return out
}

/** The abilities in play with a hook, switched off or not. */
function abilitySources(ctx: Ctx, hook: HookName): BoundAbility[] {
  const out: BoundAbility[] = []
  const having = bearers(ctx, hook)
  if (!having) return out
  for (const player of PLAYERS) {
    for (const slot of inPlay(ctx, player)) {
      const uid = topUid(slot)
      for (const { name, fx } of having[uid]?.abilities ?? []) out.push({ src: { kind: 'ability', player, slot, uid, ability: name }, fx })
    }
  }
  return out
}

function inPlay(ctx: Ctx, player: PlayerId): Slot[] {
  const { active, bench } = ctx.s.players[player]
  return active ? [active, ...bench] : bench
}

function locked(ctx: Ctx, lockers: Bound[], slot: Slot, ability: string): boolean {
  return lockers.some(b => b.fx.modifiers?.noAbilities?.(b.src, ctx, slot, ability))
}

/** Does this Pokémon's ability currently do nothing? */
export function abilityOff(ctx: Ctx, slot: Slot, ability: string): boolean {
  const fixed = fixedSources(ctx, 'noAbilities')
  if (locked(ctx, fixed, slot, ability)) return true
  const lockers = abilitySources(ctx, 'noAbilities').filter(b => !locked(ctx, fixed, b.src.slot, b.src.ability))
  return locked(ctx, lockers, slot, ability)
}

/** Do the Tools on this Pokémon currently do nothing? */
export function toolsOff(ctx: Ctx, slot: Slot): boolean {
  return fixedSources(ctx, 'noTools').some(b => b.fx.modifiers?.noTools?.(b.src, ctx, slot))
}

/** Every active source of continuous effects and handlers that has this hook. */
function sources(ctx: Ctx, hook: HookName): Bound[] {
  const out = fixedSources(ctx, hook)
  const having = bearers(ctx, hook)
  if (!having) return out
  for (const player of PLAYERS) {
    for (const slot of inPlay(ctx, player)) {
      const uid = topUid(slot)
      for (const { name, fx } of having[uid]?.abilities ?? []) {
        if (!abilityOff(ctx, slot, name)) out.push({ src: { kind: 'ability', player, slot, uid, ability: name }, fx })
      }
      const tools = slot.tools.filter(t => having[t]?.trainer)
      if (tools.length && !toolsOff(ctx, slot)) {
        for (const t of tools) out.push({ src: { kind: 'tool', player, slot, uid: t }, fx: having[t]!.trainer! })
      }
      for (const e of slot.energy) {
        const fx = having[e]?.energy
        if (fx) out.push({ src: { kind: 'energy', player, slot, uid: e }, fx })
      }
    }
  }
  return out
}

type Hook<K extends keyof Modifier> = NonNullable<Modifier[K]>

/** Each active modifier implementing this hook, with its source. */
export function each<K extends keyof Modifier>(ctx: Ctx, key: K): [Source, Hook<K>][] {
  return sources(ctx, key).map(b => [b.src, b.fx.modifiers![key] as Hook<K>])
}

/** False if any modifier forbids it. */
export function allowed<K extends keyof Modifier>(ctx: Ctx, key: K, ...args: unknown[]): boolean {
  for (const [src, f] of each(ctx, key)) {
    if ((f as (...a: unknown[]) => boolean)(src, ctx, ...args) === false) return false
  }
  return true
}

/** Handlers for an event, the turn player's first. */
export function handlersFor(ctx: Ctx, type: EventType): { src: Source; fn: NonNullable<Handlers[EventType]> }[] {
  const out = sources(ctx, type)
    .map(b => ({ src: b.src, fn: b.fx.on![type] as NonNullable<Handlers[EventType]> }))
  const tp = ctx.s.turnPlayer
  return out.sort((a, b) => Number(a.src.player !== tp) - Number(b.src.player !== tp))
}
