import { describe, expect, it } from 'vitest'
import decksJson from '../catalog/fixtures/decks.json'
import type { FixtureDeck } from '../catalog/types'
import { legalActions } from './actions'
import { Game } from './game'
import type { Effectful, EventType, Modifier, Source } from './impl'
import { abilityOff, each, handlersFor, toolsOff } from './modifiers'
import { randomAction, randomAnswer, seededRandom } from './random'
import { catalogDb, dbFrom, energy, fixtureDeck, implsFrom, pokemon, scenario, trainer } from './testing'
import type { Ctx, PlayerId, Slot } from './types'

// Every hook there is: the compiler rejects a list that misses one.
const MODIFIERS = Object.keys({
  hp: 1, retreatCost: 1, attackCost: 1, energy: 1, extraAttacks: 1, damageDealt: 1, damageTaken: 1, preventDamage: 1, preventEffect: 1,
  survive: 1, prizes: 1, weakness: 1, benchSize: 1, noAbilities: 1, noTools: 1, canPlay: 1, trainerFails: 1, canAttack: 1, canRetreat: 1,
  canHeal: 1, healAmount: 1, canHaveCondition: 1, canMoveCounters: 1, evolvesFrom: 1, evolveSameTurn: 1, poisonCounters: 1, attackAgain: 1,
} satisfies Record<keyof Modifier, 1>) as (keyof Modifier)[]
const EVENTS = Object.keys({
  playedToBench: 1, evolved: 1, attached: 1, damagedByAttack: 1, discardedByAttack: 1, attackDone: 1, checkup: 1, turnEnd: 1, leftPlay: 1,
} satisfies Record<EventType, 1>) as EventType[]

interface Found {
  src: Source
  fx: Effectful
}
interface Maybe {
  src: Source
  fx: Effectful | undefined
}
const defined = (b: Maybe): b is Found => !!b.fx
const topOf = (slot: Slot) => slot.stack[slot.stack.length - 1]

/** Everything in play that does something now, found the plain way: look at every card, then drop what's switched off. */
function everything(ctx: Ctx): Found[] {
  const { s, db } = ctx
  const impls = db.impls!
  const impl = (uid: number) => impls.card(s.cards[uid].cardId)
  const slots = ([0, 1] as PlayerId[]).flatMap(player => {
    const { active, bench } = s.players[player]
    return (active ? [active, ...bench] : bench).map(slot => ({ slot, player }))
  })
  const always: Maybe[] = impls.rules().map(fx => ({ src: { kind: 'rule', player: s.turnPlayer, slot: null, uid: null }, fx }))
  if (s.stadium !== null) always.push({ src: { kind: 'stadium', player: s.cards[s.stadium].owner, slot: null, uid: s.stadium }, fx: impl(s.stadium)?.trainer })
  for (const marker of s.markers) {
    const slot = slots.find(x => x.slot.id === marker.slot)?.slot ?? null
    if (marker.slot === undefined || slot) always.push({ src: { kind: 'marker', player: marker.player, slot, uid: null, marker }, fx: impls.marker(marker.kind) })
  }
  const fixed = always.filter(defined)

  const abilities = (slot: Slot, player: PlayerId) => {
    const uid = topOf(slot)
    return (db.card(s.cards[uid].cardId).abilities ?? []).flatMap(({ name }) => {
      const fx = impl(uid)?.abilities?.[name]
      return fx ? [{ src: { kind: 'ability' as const, player, slot, uid, ability: name }, fx }] : []
    })
  }
  const off = (by: Found[], slot: Slot, name: string) => by.some(b => b.fx.modifiers?.noAbilities?.(b.src, ctx, slot, name))
  const lockers = slots.flatMap(({ slot, player }) => abilities(slot, player)).filter(b => !off(fixed, b.src.slot, b.src.ability))

  const attached = slots.flatMap(({ slot, player }) => {
    const noTools = fixed.some(b => b.fx.modifiers?.noTools?.(b.src, ctx, slot))
    const from = (kind: 'tool' | 'energy', uids: number[]) =>
      uids.map(uid => ({ src: { kind, player, slot, uid }, fx: kind === 'tool' ? impl(uid)?.trainer : impl(uid)?.energy }))
    const on: Maybe[] = [
      ...abilities(slot, player).filter(b => !off([...fixed, ...lockers], slot, b.src.ability)),
      ...from('tool', noTools ? [] : slot.tools),
      ...from('energy', slot.energy),
    ]
    return on.filter(defined)
  })
  return [...fixed, ...attached]
}

describe('what changes an answer or reacts to an event', () => {
  const seen = new Set<string>()
  const decks = (decksJson as FixtureDeck[]).map(fixtureDeck)

  it('is what looking at every card finds, in the same order', () => {
    for (const [i, deck] of decks.entries()) {
      const rand = seededRandom(i + 1)
      const game = new Game(catalogDb, { seed: i + 1, decks: [deck, decks[(i * 7 + 3) % decks.length]] })
      for (let n = 0; n < 400 && game.state.phase !== 'over'; n++) {
        const ctx: Ctx = { s: game.state, db: catalogDb }
        if (n % 5 === 0) {
          const all = everything(ctx)
          for (const k of MODIFIERS) {
            const want = all.filter(b => b.fx.modifiers?.[k])
            const got = each(ctx, k)
            expect(got.map(([src]) => src), k).toEqual(want.map(b => b.src))
            expect(got.every(([, f], j) => f === want[j].fx.modifiers![k]), k).toBe(true)
            for (const b of want) seen.add(b.src.kind)
          }
          const tp = ctx.s.turnPlayer
          for (const k of EVENTS) {
            const want = all.filter(b => b.fx.on?.[k])
            const got = handlersFor(ctx, k)
            expect(got.map(h => h.src), k).toEqual([...want.filter(b => b.src.player === tp), ...want.filter(b => b.src.player !== tp)].map(b => b.src))
          }
          for (const { active, bench } of ctx.s.players) {
            for (const slot of active ? [active, ...bench] : bench) {
              if (slot.tools.length && toolsOff(ctx, slot)) seen.add('a Tool switched off')
              const { abilities } = catalogDb.card(ctx.s.cards[topOf(slot)].cardId)
              if (abilities?.some(a => abilityOff(ctx, slot, a.name))) seen.add('an ability switched off')
            }
          }
        }
        const { prompt } = game
        game.dispatch(prompt ? { answer: randomAnswer(prompt, rand) } : { action: randomAction(legalActions(ctx), rand) })
      }
    }
  })

  it('was checked with every kind of source, and with some switched off', () => {
    expect([...seen].sort()).toEqual(['a Tool switched off', 'ability', 'an ability switched off', 'energy', 'marker', 'rule', 'stadium', 'tool'])
  })
})

describe('an ability that switches off abilities', () => {
  const ability = (name: string) => [{ name, text: '' }]
  const db = dbFrom([
    pokemon('Locker', { hp: 100, abilities: ability('Hush') }), pokemon('Tough', { hp: 100, abilities: ability('Thick Skin') }),
    trainer('Peace', 'Stadium'), energy('Fire'),
  ], implsFrom({
    Locker: { abilities: { Hush: { modifiers: { noAbilities: (_src, _ctx, _slot, name) => name !== 'Hush' } } } },
    Tough: { abilities: { 'Thick Skin': { modifiers: { hp: (src, _ctx, slot) => (src.slot === slot ? 50 : 0) } } } },
    Peace: { trainer: { modifiers: { noAbilities: (_src, _ctx, _slot, name) => name === 'Hush' } } },
  }))
  const game = (stadium?: string): Ctx => ({ s: scenario({ p0: { active: 'Locker' }, p1: { active: 'Tough' }, stadium, filler: 'E-Fire' }), db })

  it('works while it is on', () => {
    const ctx = game()
    expect(abilityOff(ctx, ctx.s.players[1].active!, 'Thick Skin')).toBe(true)
    expect(each(ctx, 'hp')).toEqual([])
  })

  it('does nothing when a Stadium switches it off', () => {
    const ctx = game('Peace')
    expect(abilityOff(ctx, ctx.s.players[1].active!, 'Thick Skin')).toBe(false)
    expect(each(ctx, 'hp').map(([src]) => src.ability)).toEqual(['Thick Skin'])
  })
})
