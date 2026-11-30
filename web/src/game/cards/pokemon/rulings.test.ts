// Pokémon and Special Energy against the Rulings Compendium
// (https://compendium.pokegym.net/ruling/<id>/), one scenario per ruling.

import { describe, expect, it } from 'vitest'
import type { Action, GameState, Prompt } from '../../engine/types'
import { E, answers, can, drive, greedy, ids, setup, uid, type Picker } from '../testkit'

const GOLDEEN = 'PBL-13'       // Water Basic 70
const KANGASKHAN = 'MEG-104'   // Colorless Mega ex 300
const MAKUHITA = 'MEG-72', HARIYAMA = 'MEG-73'
const MIST = 'TEF-161', SPIKY = 'JTG-159', FAN = 'TWM-150', NEO_UPPER = 'TEF-162'
const BATTLE_CAGE = 'PFL-85', FESTIVAL = 'TWM-149'

const act = (s: GameState, name: string, pick: Picker = greedy) => drive(s, { type: 'attack', attack: name }, pick)
const ability = (s: GameState, source: number, name: string, pick: Picker = greedy) => drive(s, { type: 'useAbility', source, ability: name }, pick)
const end = (s: GameState) => drive(s, { type: 'endTurn' })
const activeOf = (s: GameState, p: 0 | 1) => s.players[p].active!

/** Runs an action and returns the state with every prompt it raised. */
function watch(s: GameState, action: Action, pick: Picker = greedy): { s: GameState; prompts: Prompt[] } {
  const prompts: Prompt[] = []
  const after = drive(s, action, (p, st) => { prompts.push(p); return pick(p, st) })
  return { s: after, prompts }
}
const minOf = (prompts: Prompt[], title: RegExp) => {
  const p = prompts.find(x => title.test(x.title))
  return p && 'min' in p ? p.min : undefined
}

describe('searches for any card (Compendium #2301, #1980)', () => {
  const cases: [string, string, Parameters<typeof setup>[0]['p0']][] = [
    ['Shinobi Blade', 'Greninja ex', { active: { card: 'TWM-106', energy: [E.W] } }],
    ['Puppet Pull', 'Banette', { active: { card: 'PBL-34', energy: [E.P] } }],
    ['Talon Hunt', 'Talonflame ex', { active: { card: 'DLR-88', energy: [E.P, E.P] } }],
  ]
  for (const [attack, name, p0] of cases) {
    it(`${name}'s ${attack} may skip the search, but a search takes a card`, () => {
      // Mega Starmie ex (330 HP) survives all three, so no Prizes go to the hand.
      const s = setup({ p0, p1: { active: 'POR-21' } })
      const { prompts } = watch(s, { type: 'attack', attack })
      expect(prompts[0].kind).toBe('yesNo')
      expect(minOf(prompts, /^Choose/)).toBe(1)
      const skipped = act(s, attack, answers([0]))
      expect(skipped.players[0].hand).toHaveLength(0)
      expect(skipped.players[0].deck).toEqual(s.players[0].deck)
    })
  }

  it('Boom Boom Groove takes a card', () => {
    const s = setup({ p0: { active: 'TWM-44', bench: ['TWM-15'] }, p1: { active: GOLDEEN } })
    expect(minOf(watch(s, { type: 'useAbility', source: s.players[0].bench[0].id, ability: 'Boom Boom Groove' }).prompts, /card/)).toBe(1)
  })
})

describe('Abilities that need a deck or a card', () => {
  it("Trade can't be used with an empty deck (Compendium #2115)", () => {
    const at = (deck: string[]) => {
      const s = setup({ p0: { active: 'JTG-98', hand: [E.P], deck }, p1: { active: GOLDEEN } })
      return can(s, { type: 'useAbility', source: activeOf(s, 0).id, ability: 'Trade' })
    }
    expect([at([E.P]), at([])]).toEqual([true, false])
  })

  it("Abilities can't search an empty deck (Compendium #840)", () => {
    const cases: [string, string][] = [['DRI-103', "Champion's Call"], ['DRI-33', 'Bonded by the Journey'], ['BLK-67', 'Metallic Signal']]
    for (const [card, name] of cases) {
      const at = (deck: string[]) => {
        const s = setup({ p0: { active: card, deck }, p1: { active: GOLDEEN } })
        return can(s, { type: 'useAbility', source: activeOf(s, 0).id, ability: name })
      }
      expect([name, at([E.P]), at([])]).toEqual([name, true, false])
    }
  })

  it('Battle-Hardened attaches at least 1 Energy once used (Compendium #2301)', () => {
    const s = setup({ p0: { active: GOLDEEN, hand: ['PRE-54', E.F, E.F, E.F] }, p1: { active: GOLDEEN } })
    const { prompts } = watch(s, { type: 'playBasic', card: uid(s, 0, 'hand', 'PRE-54') })
    expect(minOf(prompts, /Attach up to 2/)).toBe(1)
  })

  it('a Pokémon that left play and came back can use its Ability again (Compendium #317)', () => {
    let s = setup({ p0: { active: GOLDEEN, bench: ['TWM-25'], hand: [E.G, E.G, 'TWM-162'] }, p1: { active: GOLDEEN } })
    const ogerpon = s.players[0].bench[0].id
    s = ability(s, ogerpon, 'Teal Dance')
    s = drive(s, { type: 'playTrainer', card: uid(s, 0, 'hand', 'TWM-162') }, answers([ogerpon]))
    s = drive(s, { type: 'playBasic', card: uid(s, 0, 'hand', 'TWM-25') })
    expect(can(s, { type: 'useAbility', source: ogerpon, ability: 'Teal Dance' })).toBe(true)
  })
})

describe('Festival Lead', () => {
  it('attacks twice even without a Knock Out (Compendium #2359)', () => {
    const s = setup({ stadium: FESTIVAL, p0: { active: { card: 'TWM-18', under: ['TWM-17'], energy: [E.G] }, bench: [GOLDEEN, GOLDEEN] }, p1: { active: KANGASKHAN } })
    expect(activeOf(act(s, 'Do the Wave', answers([1])), 1).damage).toBe(80)
  })
})

describe("Hide 'n' Sneak", () => {
  it('keeps working against Midnight Fluttering (Compendium #2426)', () => {
    const s = setup({ p0: { active: 'TEF-78', bench: [{ card: 'PRE-36', under: ['PRE-35'] }] }, p1: { active: 'PBL-33', bench: [GOLDEEN] } })
    const after = ability(s, s.players[0].bench[0].id, 'Cursed Blast', answers([activeOf(s, 1).id]))
    expect([activeOf(after, 1).id, activeOf(after, 1).damage]).toEqual([activeOf(s, 1).id, 0])
    expect(after.players.map(p => p.prizes.length)).toEqual([6, 5])
  })

  it('stops an Ability switching in that Benched Pokémon (Compendium #2154, #1823)', () => {
    const at = (benched: string) => {
      const s = setup({ p0: { active: GOLDEEN, bench: [MAKUHITA], hand: [HARIYAMA] }, p1: { active: KANGASKHAN, bench: [benched, GOLDEEN] } })
      const pick = answers([1], [s.players[1].bench[0].id])
      return ids(s, [activeOf(drive(s, { type: 'evolve', card: uid(s, 0, 'hand', HARIYAMA), target: s.players[0].bench[0].id }, pick), 1).stack[0]])[0]
    }
    expect([at(GOLDEEN), at('PBL-33')]).toEqual([GOLDEEN, KANGASKHAN])
  })
})

describe('Mist Energy', () => {
  it('stops an attack discarding Energy (Compendium #2222)', () => {
    for (let seed = 1; seed < 9; seed++) {
      const s = setup({ seed, p0: { active: { card: 'TWM-44', energy: [E.W, E.W] } }, p1: { active: { card: KANGASKHAN, energy: [MIST] } } })
      expect(activeOf(act(s, 'Whirlpool'), 1).energy).toHaveLength(1)
    }
  })

  it('stops the delayed counters of an attack (Compendium #1958, #2408)', () => {
    let s = setup({ p0: { active: { card: 'SSP-151', energy: [E.P, E.P] } }, p1: { active: { card: GOLDEEN, energy: [MIST, E.W] }, bench: [GOLDEEN] } })
    s = act(s, 'Ready to Ram')
    s = act(s, 'Pierce')
    expect(activeOf(s, 1).damage).toBe(40)
  })
})

describe('moving damage counters', () => {
  it('counters moved to a Pokémon they can\'t reach are lost (Compendium #2257)', () => {
    const s = setup({ stadium: BATTLE_CAGE, p0: { active: { card: 'TWM-95', energy: [E.D] }, bench: [{ card: KANGASKHAN, damage: 50 }] }, p1: { active: GOLDEEN, bench: [GOLDEEN] } })
    const after = ability(s, activeOf(s, 0).id, 'Adrena-Brain', answers([s.players[1].bench[0].id], [2]))
    expect([after.players[0].bench[0].damage, after.players[1].bench[0].damage]).toEqual([20, 0])
  })

  it('Rocket Mirror into Repelling Veil loses the counters (Compendium #2150)', () => {
    const s = setup({ p0: { active: { card: 'DRI-82', energy: [E.P, E.P] }, bench: [{ card: 'DRI-81', damage: 60 }] }, p1: { active: 'DRI-51' } })
    const after = act(s, 'Rocket Mirror')
    expect([after.players[0].bench[0].damage, activeOf(after, 1).damage]).toEqual([0, 0])
  })

  it('counters stay on a Pokémon whose effects are blocked (Compendium #2150)', () => {
    const s = setup({ p0: { active: { card: 'TWM-82', energy: [E.P] } }, p1: { active: { card: KANGASKHAN, energy: [MIST], damage: 50 }, bench: [GOLDEEN] } })
    const after = act(s, 'Strange Hacking', answers([1], [1], [0]))
    expect([activeOf(after, 1).damage, after.players[1].bench[0].damage]).toEqual([50, 0])
  })
})

describe('damage', () => {
  it("Oil Salvo's damage is added up before reductions (Compendium #2161)", () => {
    let s = setup({ turnPlayer: 1, p0: { active: { card: 'DRI-23', energy: [E.G] } }, p1: { active: 'CRI-59', bench: [{ card: 'BLK-67' }], hand: ['MEG-118'] } })
    s = drive(s, { type: 'playTrainer', card: uid(s, 1, 'hand', 'MEG-118') })
    s = act(end(s), 'Oil Salvo', answers([0, 6]))
    expect(s.players[1].bench[0].damage).toBe(90)
  })

  it('an attack that ignores effects ignores ones coming from other cards (Compendium #2424)', () => {
    // Curly Wall: a Benched Bouffalant protects the Active Basic {C} Kangaskhan.
    const s = setup({ p0: { active: { card: 'PFL-84', under: ['PFL-83'], energy: [E.P, E.P] } }, p1: { active: KANGASKHAN, bench: ['SCR-119', 'SCR-119'] } })
    expect(activeOf(act(s, 'Spiky Hopper'), 1).damage).toBe(160)
  })

  it('Gale Thrust needs Mega Lopunny ex itself to have moved (Compendium #2265)', () => {
    let s = setup({ p0: { active: GOLDEEN, bench: [{ card: 'PFL-83', energy: [E.P] }], hand: ['MEG-130', 'PFL-84'] }, p1: { active: KANGASKHAN } })
    const buneary = s.players[0].bench[0].id
    s = drive(s, { type: 'playTrainer', card: uid(s, 0, 'hand', 'MEG-130') })
    s = drive(s, { type: 'evolve', card: uid(s, 0, 'hand', 'PFL-84'), target: buneary })
    expect(activeOf(act(s, 'Gale Thrust'), 1).damage).toBe(60)
  })

  it("Pouncing Trap's extra damage ends when the Pokémon is Benched (Compendium #891)", () => {
    let s = setup({ p0: { active: { card: 'ASC-62', energy: [E.L] } }, p1: { active: KANGASKHAN, bench: [GOLDEEN], hand: ['MEG-130', 'MEG-130'] } })
    s = act(s, 'Pouncing Trap')
    s = drive(s, { type: 'playTrainer', card: uid(s, 1, 'hand', 'MEG-130') })
    s = drive(s, { type: 'playTrainer', card: uid(s, 1, 'hand', 'MEG-130') })
    s = act(end(s), 'Pouncing Trap')
    expect(activeOf(s, 1).damage).toBe(60)
  })

  it("an attack stopped by Confusion wasn't used (Compendium #849)", () => {
    for (let seed = 1; ; seed++) {
      let s = setup({ seed, p0: { active: { card: 'DLR-45', energy: [E.P, E.P, E.P], rotation: 'confused' } }, p1: { active: KANGASKHAN } })
      s = act(s, 'Chaos Crawler')
      if (activeOf(s, 1).damage) continue
      expect(can(end(s), { type: 'attack', attack: 'Chaos Crawler' })).toBe(true)
      break
    }
  })
})

describe('after an attack', () => {
  it('Spiky Energy works when the attack moved its Pokémon to the Bench (Compendium #2371)', () => {
    const s = setup({ p0: { active: { card: 'MEG-9', under: ['MEG-8'], energy: [E.G, E.G] } }, p1: { active: { card: KANGASKHAN, energy: [SPIKY] }, bench: [GOLDEEN] } })
    expect(activeOf(act(s, 'Push Down'), 0).damage).toBe(20)
  })

  it('Lucky Helmet and Punk Helmet do too (Compendium #2371)', () => {
    const at = (tool: string, holder: string) => act(setup({ p0: { active: { card: 'MEG-9', under: ['MEG-8'], energy: [E.G, E.G] } }, p1: { active: { card: holder, tools: [tool], damage: 0 }, bench: [GOLDEEN] } }), 'Push Down')
    expect(at('TWM-158', KANGASKHAN).players[1].hand).toHaveLength(3) // 2 + the card for the turn
    expect(activeOf(at('PFL-92', 'JTG-97'), 0).damage).toBe(40)
  })

  it('Handheld Fan moves Energy to another Pokémon, not back to the attacker (Compendium #2400)', () => {
    const s = setup({ p0: { active: { card: 'MEG-100', energy: [E.W] }, bench: [GOLDEEN, GOLDEEN] }, p1: { active: { card: KANGASKHAN, tools: [FAN] } } })
    const { s: after, prompts } = watch(s, { type: 'attack', attack: 'Strafe' })
    expect(prompts.filter(p => p.kind === 'choosePokemon' && p.player === 1 && p.options.includes(activeOf(s, 0).id))).toEqual([])
    expect(after.players[0].bench.find(b => b.id === activeOf(s, 0).id)!.energy).toEqual([])
  })

  it('Handheld Fan can\'t take Energy from a Pokémon that left play (Compendium #2091)', () => {
    const s = setup({ p0: { active: { card: 'POR-62', energy: [E.W, E.W, E.W] }, bench: [GOLDEEN, GOLDEEN] }, p1: { active: { card: KANGASKHAN, tools: [FAN] } } })
    const after = act(s, 'Tuck Tail')
    expect(after.players[0].hand).toHaveLength(4)
    expect(after.players[0].bench[0].energy).toHaveLength(0)
  })

  it('Boomerang Energy is back before Handheld Fan (Compendium #2125)', () => {
    const s = setup({ p0: { active: { card: 'JTG-27', energy: [E.R, E.R, 'TWM-166'] }, bench: [GOLDEEN] }, p1: { active: { card: KANGASKHAN, tools: [FAN] } } })
    const after = act(s, 'Flamebody Cannon')
    expect(ids(after, after.players[0].bench[0].energy)).toEqual(['TWM-166'])
  })
})

describe('Energy an attack discards', () => {
  it('a card that provides 2 Energy counts as 2 (Compendium #833)', () => {
    const s = setup({ p0: { active: { card: 'TWM-106', energy: [NEO_UPPER, E.W, E.W] } }, p1: { active: KANGASKHAN, bench: [KANGASKHAN] } })
    const after = act(s, 'Mirage Barrage', answers([activeOf(s, 0).energy[0]]))
    expect(activeOf(after, 0).energy).toHaveLength(2)
    expect(after.players[1].bench[0].damage).toBe(120)
  })

  it('Torrential Pump shuffles in as many as it can (Compendium #2031)', () => {
    const s = setup({ p0: { active: { card: 'TWM-64', energy: [E.W, E.W], tools: ['SCR-142'] } }, p1: { active: KANGASKHAN, bench: [KANGASKHAN] } })
    const after = act(s, 'Torrential Pump')
    expect(activeOf(after, 0).energy).toHaveLength(0)
    expect(after.players[1].bench[0].damage).toBe(120)
  })

  it('a copied Metallic Hammer gets its bonus without {M} Energy (Compendium #2352)', () => {
    const s = setup({ p0: { active: { card: 'WHT-62', energy: [E.D, E.D, E.D] } }, p1: { active: 'CRI-61' , bench: [KANGASKHAN] } })
    const { s: after, prompts } = watch(s, { type: 'attack', attack: 'Foul Play' }, answers([1]))
    expect(prompts.some(p => p.kind === 'yesNo')).toBe(true)
    expect(after.players[0].prizes).toHaveLength(5)
  })

  it('a copied Ninja Spinner gets its bonus without {W} Energy (Compendium #2352, #2370)', () => {
    const s = setup({ p0: { active: { card: 'WHT-62', energy: [E.D, E.D, E.D] } }, p1: { active: 'CRI-22' } })
    expect(activeOf(act(s, 'Foul Play'), 1).damage).toBe(200)
  })

  it('Elemental Blast discards 3 Energy when it can (Compendium #2446)', () => {
    const s = setup({ p0: { active: { card: '30C-121', energy: ['ASC-216', E.R, E.W] } }, p1: { active: KANGASKHAN } })
    // Greedy picks Prism Energy first if it's offered as the {R} Energy.
    expect(activeOf(act(s, 'Elemental Blast'), 0).energy).toHaveLength(0)
  })

  it('Storm Emerald counts Energy, not cards (Compendium #2237)', () => {
    const s = setup({ p0: { active: { card: 'DLR-84', energy: [E.R, E.L, E.P] }, bench: [{ card: 'TWM-130', energy: [NEO_UPPER] }] }, p1: { active: KANGASKHAN } })
    expect(activeOf(act(s, 'Storm Emerald'), 1).damage).toBe(200)
  })
})

describe('searching for Benched Pokémon', () => {
  it("Call for Family doesn't search with a full Bench (Compendium #362)", () => {
    const s = setup({ p0: { active: { card: 'PFL-67', energy: [E.D] }, bench: Array<string>(5).fill(GOLDEEN), deck: [E.P, GOLDEEN, E.W, E.F, E.G, E.R, E.L] }, p1: { active: GOLDEEN } })
    expect(act(s, 'Call for Family').players[0].deck).toEqual(s.players[0].deck)
  })
})
