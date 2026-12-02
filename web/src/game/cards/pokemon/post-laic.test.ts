// Scenario tests for the cards that entered the pool from the Standard
// events after LAIC (5+ lists), and the rarer ones played at Regional
// Stuttgart: Pokémon and trainers.

import { describe, expect, it } from 'vitest'
import { thisTurn } from '../../engine/rules'
import { reaches } from '../../effects/ops'
import type { GameState } from '../../engine/types'
import { E, type Picker, answers, can, canPlay, db, drive, greedy, ids, play, setup, uid } from '../testkit'

const GOLDEEN = 'PBL-13'         // Water Basic 70, Pierce CC 30
const KANGASKHAN = 'MEG-104'     // Mega ex 300, weak to Fighting
const LITWICK = 'PBL-36'         // Psychic Basic 70
const DREEPY = 'TWM-128', DRAKLOAK = 'TWM-129'
const BRONZOR = 'TEF-68', BRONZONG = 'TEF-69'
const WOOLOO = 'JTG-135', DUBWOOL = 'JTG-136'
const CHARCADET = 'SSP-32', CERULEDGE = 'SSP-36'
const F = 'MEE-14'
const PIKACHU = 'SSP-57', ABSOL = 'MEG-86', ZACIAN = 'JTG-111'

const act = (s: GameState, name: string, pick = answers()) => drive(s, { type: 'attack', attack: name }, pick)
const end = (s: GameState) => drive(s, { type: 'endTurn' })
const koLastTurn = (s: GameState, cardId = GOLDEEN) =>
  s.history.push({ turn: s.turn - 1, player: 1, knockOuts: [{ slot: 999, owner: 0, cardId, byAttack: true }], attacks: [], movedToActive: [], supporters: [], abilities: [], stadiumUsed: false })
const hand = (s: GameState, p: 0 | 1 = 0) => ids(s, s.players[p].hand)

describe('post-LAIC Pokémon', () => {
  it("Bronzong's Evolution Jammer stops the opponent evolving from hand next turn", () => {
    let s = setup({ p0: { active: { card: BRONZONG, under: [BRONZOR], energy: [E.P] } }, p1: { active: DREEPY, hand: [DRAKLOAK] } })
    s = act(s, 'Evolution Jammer')
    const evolve = { type: 'evolve' as const, card: uid(s, 1, 'hand', DRAKLOAK), target: s.players[1].active!.id }
    expect(can(s, evolve)).toBe(false)
    s = end(end(s))
    expect(can(s, evolve)).toBe(true)
  })

  it('Bronzor does 30 more to a {P} Pokémon', () => {
    const at = (def: string) => act(setup({ p0: { active: { card: BRONZOR, energy: [E.P] } }, p1: { active: def } }), 'Mirror Attack').players[1].active!.damage
    expect([at(LITWICK), at(GOLDEEN)]).toEqual([40, 10])
  })

  it('Smoochum attaches up to 2 Basic {P} Energy from the deck to 1 Benched Pokémon', () => {
    const s = act(setup({ p0: { active: 'SSP-75', bench: [GOLDEEN], deck: [E.W, E.P, E.P, E.P] }, p1: { active: GOLDEEN } }), 'Delightful Kiss')
    expect(ids(s, s.players[0].bench[0].energy)).toEqual([E.P, E.P])
  })

  it("Mega Audino ex's Kaleidowaltz attaches up to 2 Basic Energy per heads to any of your Pokémon", () => {
    const outcomes = new Set<number>()
    for (let seed = 1; seed < 30; seed++) {
      let turn = 0
      const alternate: Picker = (p, st) => (p.kind === 'choosePokemon' ? [p.options[turn++ % p.options.length]] : greedy(p, st))
      const start = setup({ seed, p0: { active: { card: 'ASC-172', energy: [E.W] }, bench: [GOLDEEN], deck: [E.W, E.W, E.W, E.P, E.P, E.P, GOLDEEN] }, p1: { active: GOLDEEN } })
      const s = act(start, 'Kaleidowaltz', alternate)
      const heads = s.coins.slice(-3).filter(Boolean).length
      const me = s.players[0]
      expect([me.active!.energy.length - 1, me.bench[0].energy.length]).toEqual([heads, heads])
      expect(me.deck.length).toBe(start.players[0].deck.length - 2 * heads)
      outcomes.add(heads)
    }
    expect(outcomes.has(0) && [1, 2, 3].some(h => outcomes.has(h))).toBe(true)
  })

  it("Mega Audino ex's Ear Force does 80 more for each Energy on the opponent's Active Pokémon", () => {
    const at = (energy: string[]) => act(setup({ p0: { active: { card: 'ASC-172', energy: [E.W, E.W, E.W] } }, p1: { active: { card: KANGASKHAN, energy } } }), 'Ear Force').players[1].active!.damage
    expect([at([]), at([E.W, E.W])]).toEqual([20, 180])
  })

  it("Elgyem moves an Energy between the opponent's Pokémon", () => {
    const s = act(setup({ p0: { active: { card: 'BLK-40', energy: [E.P] } }, p1: { active: { card: GOLDEEN, energy: [E.W] }, bench: [GOLDEEN] } }), 'Slight Shift')
    expect([s.players[1].active!.energy.length, s.players[1].bench[0].energy.length]).toEqual([0, 1])
  })

  it('Ceruledge ex counts the Energy cards in the discard pile', () => {
    const s = act(setup({ p0: { active: { card: CERULEDGE, under: [CHARCADET], energy: [E.R] }, discard: [E.R, E.P, E.M] }, p1: { active: KANGASKHAN } }), 'Abyssal Flames')
    expect(s.players[1].active!.damage).toBe(90)
  })

  it('Spectrier discards its Energy and places 12 damage counters', () => {
    const start = setup({ p0: { active: { card: 'ASC-98', energy: [E.P, E.P, E.P] } }, p1: { active: GOLDEEN, bench: [KANGASKHAN] } })
    const s = act(start, 'Phantasmal Barrage', answers([start.players[1].bench[0].id]))
    expect(s.players[1].bench[0].damage).toBe(120)
    expect(s.players[0].active!.energy).toHaveLength(0)
  })

  it('Stunfisk: the Defending Pokémon takes 100 more from attacks on your next turn and can\'t retreat', () => {
    let s = act(setup({ p0: { active: { card: 'ASC-62', energy: [E.L, E.L] } }, p1: { active: { card: KANGASKHAN, energy: [E.W] }, bench: [GOLDEEN] } }), 'Pouncing Trap')
    expect(s.players[1].active!.damage).toBe(30)
    expect(can(s, { type: 'retreat', to: s.players[1].bench[0].id, discard: [s.players[1].active!.energy[0]] })).toBe(false)
    s = act(end(s), 'Pouncing Trap')
    expect(s.players[1].active!.damage).toBe(30 + 130)
  })

  it('Mega Absol ex Knocks Out an Active with exactly 6 damage counters', () => {
    const run = (damage: number) => act(setup({ p0: { active: { card: 'MEG-86', energy: [E.D, E.D] } }, p1: { active: { card: KANGASKHAN, damage }, bench: [GOLDEEN] } }), 'Terminal Period')
    expect(ids(run(60), run(60).players[1].discard)).toContain(KANGASKHAN)
    expect(run(50).players[1].active!.damage).toBe(50)
  })

  it('Relicanth lets an evolved Pokémon use its previous Evolution\'s attacks', () => {
    const spec = (bench: string[]) => setup({ p0: { active: { card: DRAKLOAK, under: [DREEPY], energy: [E.R, E.P] }, bench }, p1: { active: GOLDEEN } })
    const bite = { type: 'attack' as const, attack: 'Bite', source: DREEPY }
    expect(can(spec([]), bite)).toBe(false)
    expect(can(spec(['TEF-84']), bite)).toBe(true)
  })

  it("Zoroark's Foul Play uses the opponent's Active Pokémon's attack", () => {
    const s = act(setup({ p0: { active: { card: 'WHT-62', energy: [E.D, E.D, E.D] } }, p1: { active: KANGASKHAN, bench: [] } }), 'Foul Play', answers([0]))
    expect(s.players[1].active!.damage).toBe(200)
  })

  it("Hop's Dubwool switches in a Benched Pokémon when it evolves from hand", () => {
    let s = setup({ p0: { active: WOOLOO, hand: [DUBWOOL] }, p1: { active: GOLDEEN, bench: [KANGASKHAN] } })
    const target = s.players[1].bench[0].id
    s = drive(s, { type: 'evolve', card: uid(s, 0, 'hand', DUBWOOL), target: s.players[0].active!.id })
    expect(s.players[1].active!.id).toBe(target)
  })

  it("Hop's Cramorant only hits when the opponent has 3 or 4 Prizes left", () => {
    const at = (prizes: number) => act(setup({ p0: { active: { card: 'JTG-138', energy: [E.W] } }, p1: { active: KANGASKHAN, prizes } }), 'Fickle Spitting').players[1].active!.damage
    expect([at(4), at(6)]).toEqual([120, 0])
  })

  it("Hop's Snorlax adds 30 to Hop's Pokémon's attacks, once however many are in play", () => {
    const at = (bench: string[]) => act(setup({ p0: { active: { card: WOOLOO, energy: [E.W, E.W, E.W] }, bench }, p1: { active: KANGASKHAN } }), 'Smash Kick').players[1].active!.damage
    expect([at([]), at(['JTG-117']), at(['JTG-117', 'JTG-117'])]).toEqual([50, 80, 80])
  })

  it('Jellicent ex in the Active Spot blocks the opponent\'s Items and Tools', () => {
    const side = { hand: ['MEG-131', 'TEF-154', E.W, E.W] }
    const s = (active: boolean) => setup({ turnPlayer: 1, p0: active ? { active: { card: 'WHT-45', under: ['WHT-44'] } } : { active: GOLDEEN, bench: [{ card: 'WHT-45', under: ['WHT-44'] }] }, p1: { active: GOLDEEN, ...side } })
    expect([canPlay(s(true), 'MEG-131'), canPlay(s(true), 'TEF-154')]).toEqual([false, false])
    expect(canPlay(s(false), 'MEG-131')).toBe(true)
  })

  it("Bouffalant's Ready to Ram puts 6 counters on the next attacker", () => {
    let s = act(setup({ p0: { active: { card: 'SSP-151', energy: [E.W, E.W] }, bench: [GOLDEEN] }, p1: { active: { card: KANGASKHAN, energy: [E.W, E.W, E.W] } } }), 'Ready to Ram')
    s = act(s, 'Rapid-Fire Combo')
    expect(s.players[1].active!.damage).toBe(40 + 60)
  })

  it('Curly Wall needs another Bouffalant and protects Basic {C} Pokémon by 60', () => {
    const at = (bench: string[]) => act(setup({ turnPlayer: 1, p0: { active: 'SCR-119', bench }, p1: { active: { card: GOLDEEN, energy: [E.W, E.W] } } }), 'Pierce').players[0].active!.damage
    expect([at([]), at(['SCR-119']), at(['SCR-119', 'SCR-119'])]).toEqual([30, 0, 0])
  })

  it('Maractus puts 6 counters on the attacker that Knocks it Out', () => {
    const s = act(setup({ turnPlayer: 1, p0: { active: { card: 'JTG-8', damage: 90 }, bench: [GOLDEEN] }, p1: { active: { card: GOLDEEN, energy: [E.W, E.W] } } }), 'Pierce')
    expect(s.players[1].active!.damage).toBe(60)
  })

  it("Team Rocket's Kangaskhan ex hits harder after a Team Rocket Supporter", () => {
    const s = setup({ p0: { active: { card: 'ASC-162', energy: [E.D, E.D, E.D] } }, p1: { active: KANGASKHAN } })
    expect(act(s, 'Wicked Impact').players[1].active!.damage).toBe(120)
    thisTurn({ s, db }).supporters.push("Team Rocket's Petrel")
    expect(act(s, 'Wicked Impact').players[1].active!.damage).toBe(220)
  })

  it('Bloodmoon Ursaluna attaches up to 2 Basic {F} Energy from hand when benched', () => {
    let s = setup({ p0: { active: GOLDEEN, hand: ['PRE-54', F, F, F] }, p1: { active: GOLDEEN } })
    s = drive(s, { type: 'playBasic', card: uid(s, 0, 'hand', 'PRE-54') })
    expect(s.players[0].bench[0].energy).toHaveLength(2)
  })

  it('Drilbur discards up to 3 Basic {F} Energy from the deck when benched', () => {
    let s = setup({ p0: { active: GOLDEEN, hand: ['TEF-85'], deck: [F, F, F, F, E.W] }, p1: { active: GOLDEEN } })
    s = drive(s, { type: 'playBasic', card: uid(s, 0, 'hand', 'TEF-85') })
    expect(ids(s, s.players[0].discard)).toEqual([F, F, F])
  })

  it('Chandelure has each player draw a card', () => {
    let s = setup({ p0: { active: { card: 'TWM-38', under: [LITWICK, 'PBL-37'] } }, p1: { active: GOLDEEN } })
    s = drive(s, { type: 'useAbility', source: s.players[0].active!.id, ability: 'Alluring Light' })
    expect([s.players[0].hand.length, s.players[1].hand.length]).toEqual([1, 1])
  })

  it('Lampent benches up to 3 Lampent from the deck', () => {
    const s = act(setup({ p0: { active: { card: 'PBL-37', under: [LITWICK], energy: [E.P] }, deck: ['PBL-37', 'PBL-37', E.P] }, p1: { active: GOLDEEN } }), 'Spreading Light')
    expect(ids(s, s.players[0].bench.map(b => b.stack[0]))).toEqual(['PBL-37', 'PBL-37'])
  })
})

describe('post-LAIC trainers', () => {
  it('Transformation Tome needs 2 copies and swaps a Basic in play with one in the discard pile', () => {
    const TOME = 'CRI-83'
    expect(canPlay(setup({ p0: { active: GOLDEEN, hand: [TOME], discard: [DREEPY] }, p1: { active: GOLDEEN } }), TOME)).toBe(false)
    const s = play(setup({ p0: { active: { card: GOLDEEN, damage: 30, energy: [E.W] }, hand: [TOME, TOME], discard: [DREEPY] }, p1: { active: GOLDEEN } }), TOME)
    const a = s.players[0].active!
    expect(ids(s, a.stack)).toEqual([DREEPY])
    expect(a.id).toBe(a.stack[0])
    expect([a.damage, a.energy.length]).toEqual([30, 1])
    expect(ids(s, s.players[0].discard).sort()).toEqual([GOLDEEN, TOME, TOME].sort())
  })

  it('Maximum Belt adds 50 against an Active Pokémon ex only', () => {
    const at = (def: string) => act(setup({ p0: { active: { card: GOLDEEN, energy: [E.W, E.W], tools: ['TEF-154'] } }, p1: { active: def } }), 'Pierce').players[1].active!.damage
    expect([at(KANGASKHAN), at('MEG-72')]).toEqual([80, 30])
  })

  it("Hop's Choice Band: Hop's attacks cost {C} less and do 30 more", () => {
    const s = setup({ p0: { active: { card: WOOLOO, energy: [E.W, E.W], tools: ['JTG-148'] } }, p1: { active: KANGASKHAN } })
    expect(act(s, 'Smash Kick').players[1].active!.damage).toBe(80)
  })

  it("Postwick adds 30 to Hop's Pokémon's attacks on both sides", () => {
    const s = setup({ stadium: 'JTG-154', p0: { active: { card: WOOLOO, energy: [E.W, E.W, E.W] } }, p1: { active: KANGASKHAN } })
    expect(act(s, 'Smash Kick').players[1].active!.damage).toBe(80)
  })

  it('Sparkling Crystal takes 1 Energy off a Tera Pokémon\'s attacks', () => {
    const base = { card: CERULEDGE, under: [CHARCADET], energy: [E.R, E.P] }
    expect(can(setup({ p0: { active: base }, p1: { active: GOLDEEN } }), { type: 'attack', attack: 'Raging Amethyst' })).toBe(false)
    expect(can(setup({ p0: { active: { ...base, tools: ['SCR-142'] } }, p1: { active: GOLDEEN } }), { type: 'attack', attack: 'Raging Amethyst' })).toBe(true)
  })

  it('Hassel needs a Knock Out last turn and takes up to 3 of the top 8', () => {
    const s = setup({ p0: { active: GOLDEEN, hand: ['TWM-151'] }, p1: { active: GOLDEEN } })
    expect(canPlay(s, 'TWM-151')).toBe(false)
    koLastTurn(s)
    expect(play(s, 'TWM-151').players[0].hand).toHaveLength(3)
  })

  it("Larry's Skill discards the hand and finds a Pokémon, a Supporter and a Basic Energy", () => {
    const s = play(setup({ p0: { active: GOLDEEN, hand: ['PRE-115', E.W], deck: [GOLDEEN, 'TWM-151', E.P, 'MEG-131'] }, p1: { active: GOLDEEN } }), 'PRE-115')
    expect(hand(s).sort()).toEqual([GOLDEEN, 'TWM-151', E.P].sort())
  })

  it("Morty's Conviction discards a card and draws one per opponent's Benched Pokémon", () => {
    const s = play(setup({ p0: { active: GOLDEEN, hand: ['TEF-155', E.W] }, p1: { active: GOLDEEN, bench: [GOLDEEN, GOLDEEN, GOLDEEN] } }), 'TEF-155')
    expect(s.players[0].hand).toHaveLength(3)
  })

  it('Rust Syndicate Grunt discards an opponent\'s Energy after a Knock Out', () => {
    const s = setup({ p0: { active: GOLDEEN, hand: ['PBL-81'] }, p1: { active: { card: GOLDEEN, energy: [E.W] } } })
    expect(canPlay(s, 'PBL-81')).toBe(false)
    koLastTurn(s)
    expect(play(s, 'PBL-81').players[1].active!.energy).toHaveLength(0)
  })

  it('Tarragon recovers {F} Pokémon and Basic {F} Energy', () => {
    const s = play(setup({ p0: { active: GOLDEEN, hand: ['POR-85'], discard: [F, 'TEF-85', GOLDEEN, E.W] }, p1: { active: GOLDEEN } }), 'POR-85')
    expect(hand(s).sort()).toEqual([F, 'TEF-85'].sort())
  })

  it('Tera Orb finds a Tera Pokémon', () => {
    const s = play(setup({ p0: { active: GOLDEEN, hand: ['SSP-189'], deck: [GOLDEEN, CERULEDGE] }, p1: { active: GOLDEEN } }), 'SSP-189')
    expect(hand(s)).toEqual([CERULEDGE])
  })

  it('Super Potion heals 60 and discards an Energy', () => {
    const s = play(setup({ p0: { active: { card: GOLDEEN, damage: 50, energy: [E.W, E.W] }, hand: ['JTG-158'] }, p1: { active: GOLDEEN } }), 'JTG-158')
    expect([s.players[0].active!.damage, s.players[0].active!.energy.length]).toEqual([0, 1])
  })

  it('Dark Bell Confuses both non-{D} Active Pokémon', () => {
    const s = play(setup({ p0: { active: GOLDEEN, hand: ['PBL-75'] }, p1: { active: 'MEG-86' } }), 'PBL-75')
    expect([s.players[0].active!.rotation, s.players[1].active!.rotation]).toEqual(['confused', null])
  })

  it("Hop's Bag benches up to 2 Basic Hop's Pokémon", () => {
    const s = play(setup({ p0: { active: GOLDEEN, hand: ['JTG-147'], deck: [GOLDEEN, WOOLOO, 'JTG-117'] }, p1: { active: GOLDEEN } }), 'JTG-147')
    expect(ids(s, s.players[0].bench.map(b => b.id)).sort()).toEqual([WOOLOO, 'JTG-117'].sort())
  })
})

describe('Stuttgart cards (fewer than 5 lists)', () => {
  const took = (s: GameState, n: number) => s.log.some(l => l.text.endsWith(`takes ${n} damage.`))

  it("Joltik attaches up to 2 Basic {G} and up to 2 Basic {L} Energy from the deck", () => {
    const start = setup({ p0: { active: { card: 'SCR-50', energy: [E.W] }, bench: [GOLDEEN], deck: [E.G, E.G, E.G, E.L, E.L, E.L, E.W] }, p1: { active: GOLDEEN } })
    const s = act(start, 'Jolting Charge')
    expect(ids(s, s.players[0].active!.energy).sort()).toEqual([E.W, E.G, E.G, E.L, E.L].sort())
    expect(s.players[0].deck).toHaveLength(start.players[0].deck.length - 4)
  })

  it('Galvantula does 80 more with {L} Energy, and 50 more to an Active Pokémon with an Ability', () => {
    const at = (energy: string[], def: string) => act(setup({ p0: { active: { card: 'SFA-2', under: ['SCR-50'], energy } }, p1: { active: def, bench: [GOLDEEN] } }), 'Shocking Web')
    expect(at([E.G, E.G], GOLDEEN).players[1].active!.damage).toBe(50)
    expect(at([E.G, E.L], 'TWM-16').players[1].active!.damage).toBe(130)
    expect(at([E.G, E.L], PIKACHU).players[1].active!.damage).toBe(180)
  })

  it("Pikachu ex's Resolute Heart keeps it in play at 10 HP only from full HP", () => {
    const hit = (damage: number) => act(setup({ turnPlayer: 1, p0: { active: { card: PIKACHU, damage }, bench: [GOLDEEN] }, p1: { active: { card: '30C-84', energy: [F, F, F, F] } } }), 'Mega Punch')
    expect(hit(0).players[0].active!.damage).toBe(190)
    expect(ids(hit(10), hit(10).players[0].discard)).toContain(PIKACHU)
  })

  it('Pikachu ex discards 3 Energy with Topaz Bolt; Light Ball adds 50 against an ex', () => {
    const bolt = (tools: string[], def: string) => act(setup({ p0: { active: { card: PIKACHU, energy: [E.G, E.L, E.M, E.L], tools } }, p1: { active: def, bench: [GOLDEEN] } }), 'Topaz Bolt')
    const s = bolt([], KANGASKHAN)
    expect(s.players[0].active!.energy).toHaveLength(1)
    expect(took(s, 300)).toBe(true)
    expect(took(bolt(['ASC-191'], KANGASKHAN), 350)).toBe(true)
    expect(took(bolt(['ASC-191'], 'SFA-2'), 300)).toBe(true)
  })

  it("Rillaboom's Drum Beating makes the Defending Pokémon's attacks and retreat cost {C} more", () => {
    let s = act(setup({ p0: { active: { card: 'TWM-16', energy: [E.G] } }, p1: { active: { card: GOLDEEN, energy: [E.W, E.W] }, bench: [GOLDEEN] } }), 'Drum Beating')
    const goldeen = s.players[1].active!
    expect(can(s, { type: 'attack', attack: 'Pierce' })).toBe(false)
    expect(can(s, { type: 'retreat', to: s.players[1].bench[0].id, discard: [goldeen.energy[0]] })).toBe(false)
    expect(can(s, { type: 'retreat', to: s.players[1].bench[0].id, discard: goldeen.energy })).toBe(true)
    s = end(end(s))
    expect(can(s, { type: 'attack', attack: 'Pierce' })).toBe(true)
  })

  it('Rillaboom does 50 damage to itself with Wood Hammer', () => {
    const s = act(setup({ p0: { active: { card: 'TWM-16', energy: [E.G, E.G] } }, p1: { active: KANGASKHAN } }), 'Wood Hammer')
    expect([s.players[1].active!.damage, s.players[0].active!.damage]).toEqual([180, 50])
  })

  it('Glalie does 20 per damage counter, and discards an Energy with Crazy Headbutt', () => {
    const glalie = (energy: string[]) => setup({ p0: { active: { card: 'TWM-52', energy } }, p1: { active: { card: KANGASKHAN, damage: 50 } } })
    expect(act(glalie([E.W]), 'Damage Beat').players[1].active!.damage).toBe(150)
    const s = act(glalie([E.W, E.W, E.W]), 'Crazy Headbutt')
    expect([s.players[1].active!.damage, s.players[0].active!.energy.length]).toEqual([190, 2])
  })

  it('Binacle draws 2 cards', () => {
    expect(act(setup({ p0: { active: { card: 'POR-42', energy: [F] } }, p1: { active: GOLDEEN } }), 'Double Draw').players[0].hand).toHaveLength(2)
  })

  it("Barbaracle's Stone Arms attaches a Basic {F} Energy from hand to a {F} Pokémon, once a turn", () => {
    let s = setup({ p0: { active: GOLDEEN, bench: [{ card: 'POR-43', under: ['POR-42'] }, 'POR-42'], hand: [F, F, E.W] }, p1: { active: GOLDEEN } })
    const barbaracle = s.players[0].bench[0].id
    s = drive(s, { type: 'useAbility', source: barbaracle, ability: 'Stone Arms' })
    expect(s.players[0].bench[0].energy).toHaveLength(1)
    expect(s.players[0].flags.energyAttached).toBe(false)
    expect(can(s, { type: 'useAbility', source: barbaracle, ability: 'Stone Arms' })).toBe(false)
  })

  it('Drayton takes a Pokémon and a Trainer card from the top 7', () => {
    const s = play(setup({ p0: { active: GOLDEEN, hand: ['SSP-174'], deck: [E.W, GOLDEEN, 'TWM-151', DREEPY, 'SSP-189', E.W, E.W, KANGASKHAN] }, p1: { active: GOLDEEN } }), 'SSP-174')
    expect(hand(s).sort()).toEqual([GOLDEEN, 'TWM-151'].sort())
  })

  it('Shadowy Darkness Energy provides {D} and protects a Benched {D} Pokémon from attacks', () => {
    const insta = (energy: string, absolActive = false) => {
      const absol = { card: ABSOL, energy: [energy] }
      const p0 = absolActive ? { active: absol, bench: [GOLDEEN] } : { active: GOLDEEN, bench: [absol] }
      const s = act(setup({ turnPlayer: 1, p0, p1: { active: { card: ZACIAN, energy: [E.M] } } }), 'Insta-Strike')
      return absolActive ? s.players[0].active!.damage : s.players[0].bench[0].damage
    }
    expect([insta('PBL-83'), insta(E.D), insta('PBL-83', true)]).toEqual([0, 30, 30])
    const absol = setup({ p0: { active: { card: ABSOL, energy: ['PBL-83', 'PBL-83'] } }, p1: { active: GOLDEEN } })
    expect(can(absol, { type: 'attack', attack: 'Terminal Period' })).toBe(true)
  })

  it("Seismitoad's Quaking Fist: the opponent's Trainers next turn are discarded on tails", () => {
    const outcomes = new Set<string>()
    for (let seed = 1; seed < 30; seed++) {
      let s = act(setup({ seed, p0: { active: { card: '30C-84', energy: [F] } }, p1: { active: KANGASKHAN, hand: ['SSP-189'], deck: [GOLDEEN, CERULEDGE] } }), 'Quaking Fist')
      s = play(s, 'SSP-189')
      const heads = s.coins[s.coins.length - 1]
      expect(hand(s, 1).includes(CERULEDGE)).toBe(heads)
      expect(ids(s, s.players[1].discard)).toEqual(['SSP-189'])
      outcomes.add(String(heads))
    }
    expect(outcomes.size).toBe(2)
  })

  it('Galvantula ex does 110 more to a Pokémon ex, and Fulgurite discards its Energy and locks Items', () => {
    const web = (def: string) => act(setup({ p0: { active: { card: 'SCR-51', under: ['SCR-50'], energy: [E.L, E.W] } }, p1: { active: def, bench: [GOLDEEN] } }), 'Charged Web')
    expect([web('TWM-16').players[1].active!.damage, web(ABSOL).players[1].active!.damage]).toEqual([110, 220])
    const s = act(setup({ p0: { active: { card: 'SCR-51', under: ['SCR-50'], energy: [E.G, E.L, F] } }, p1: { active: KANGASKHAN, hand: ['SSP-189'] } }), 'Fulgurite')
    expect([s.players[1].active!.damage, s.players[0].active!.energy.length]).toEqual([180, 0])
    expect(canPlay(s, 'SSP-189')).toBe(false)
  })

  it("Galvantula ex on the Bench takes no attack damage (the Tera rule)", () => {
    const s = act(setup({ turnPlayer: 1, p0: { active: GOLDEEN, bench: [{ card: 'SCR-51', under: ['SCR-50'] }] }, p1: { active: { card: ZACIAN, energy: [E.M] } } }), 'Insta-Strike')
    expect(s.players[0].bench[0].damage).toBe(0)
  })

  it("Ethan's Pichu draws a card", () => {
    const s = act(setup({ p0: { active: { card: 'DRI-71', energy: [E.L] } }, p1: { active: KANGASKHAN } }), 'Zapping Draw')
    expect([s.players[1].active!.damage, s.players[0].hand.length]).toEqual([30, 1])
  })

  it('Feebas switches itself with a Benched Pokémon', () => {
    const s = act(setup({ p0: { active: { card: 'SSP-41', energy: [E.W] }, bench: [GOLDEEN] }, p1: { active: GOLDEEN } }), 'Leap Out')
    expect(ids(s, [s.players[0].active!.stack[0], s.players[0].bench[0].stack[0]])).toEqual([GOLDEEN, 'SSP-41'])
  })

  it("Milotic ex takes no damage from Tera Pokémon's attacks, and Hypno Splash puts the Defending Pokémon to sleep", () => {
    const milotic = { card: 'SSP-42', under: ['SSP-41'] }
    const tera = act(setup({ turnPlayer: 1, p0: { active: milotic }, p1: { active: { card: PIKACHU, energy: [E.G, E.L, E.M] } } }), 'Topaz Bolt')
    expect(tera.players[0].active!.damage).toBe(0)
    const plain = act(setup({ turnPlayer: 1, p0: { active: milotic }, p1: { active: { card: '30C-84', energy: [F, F, F, F] } } }), 'Mega Punch')
    expect(plain.players[0].active!.damage).toBe(180)
    const s = act(setup({ p0: { active: { ...milotic, energy: [E.W, E.W, E.W] } }, p1: { active: KANGASKHAN } }), 'Hypno Splash')
    expect([s.players[1].active!.damage, s.players[1].active!.rotation]).toEqual([160, 'asleep'])
  })

  it('Sparkling Scales also stops the effects of a Tera Pokémon\'s attacks', () => {
    // Fulgurite's Item lock isn't on Milotic: check an effect on it instead, through the engine's reach.
    const s = setup({ turnPlayer: 1, p0: { active: { card: 'SSP-42', under: ['SSP-41'] } }, p1: { active: { card: PIKACHU, energy: [E.G, E.L, E.M] } } })
    expect(reaches({ s, db, me: 1, opp: 0, self: s.players[1].active!, card: null, effect: 'attack' }, s.players[0].active!)).toBe(false)
    expect(reaches({ s, db, me: 1, opp: 0, self: s.players[1].active!, card: null, effect: 'trainer' }, s.players[0].active!)).toBe(true)
  })

  it('Wimpod has no Retreat Cost while the opponent has a Pokémon ex in play', () => {
    const retreat = (def: string) => { const s = setup({ p0: { active: 'DLR-10', bench: [GOLDEEN] }, p1: { active: def } }); return can(s, { type: 'retreat', to: s.players[0].bench[0].id, discard: [] }) }
    expect([retreat(KANGASKHAN), retreat(GOLDEEN)]).toEqual([true, false])
  })

  it('Mega Golisopod ex does 160 more to a damaged Pokémon, and Quadruple Hold stops it retreating', () => {
    const blow = (damage: number) => act(setup({ p0: { active: { card: 'DLR-11', under: ['DLR-10'], energy: [E.G] } }, p1: { active: { card: KANGASKHAN, damage } } }), 'Finishing Blow').players[1].active!.damage
    expect([blow(0), blow(10)]).toEqual([60, 10 + 220])
    const s = act(setup({ p0: { active: { card: 'DLR-11', under: ['DLR-10'], energy: [E.G, E.G, E.G] } }, p1: { active: { card: KANGASKHAN, energy: [E.W, E.W, E.W] }, bench: [GOLDEEN] } }), 'Quadruple Hold')
    expect(can(s, { type: 'retreat', to: s.players[1].bench[0].id, discard: s.players[1].active!.energy })).toBe(false)
  })

  it('Purrloin finds up to 3 {D} Pokémon', () => {
    const s = act(setup({ p0: { active: { card: 'WHT-55', energy: [E.D] }, deck: [ABSOL, GOLDEEN, 'WHT-55', ABSOL, ABSOL] }, p1: { active: GOLDEEN } }), 'Invite Evil')
    expect(hand(s).sort()).toEqual([ABSOL, ABSOL, 'WHT-55'].sort())
  })

  it('Orthworm ex puts 2 damage counters on its attacker per {M} Energy attached', () => {
    const s = act(setup({ turnPlayer: 1, p0: { active: { card: 'SCR-110', energy: [E.M, E.M, E.W] } }, p1: { active: { card: GOLDEEN, energy: [E.W, E.W] } } }), 'Pierce')
    expect([s.players[0].active!.damage, s.players[1].active!.damage]).toEqual([30, 40])
  })

  it('Orthworm ex stops the Defending Pokémon retreating with Rock Tomb', () => {
    const s = act(setup({ p0: { active: { card: 'SCR-110', energy: [E.M, E.M, E.M, E.M] } }, p1: { active: { card: KANGASKHAN, energy: [E.W, E.W, E.W] }, bench: [GOLDEEN] } }), 'Rock Tomb')
    expect(can(s, { type: 'retreat', to: s.players[1].bench[0].id, discard: s.players[1].active!.energy })).toBe(false)
  })

  it("Numel and Heatran in the Active Spot Burn the Pokémon that damages them", () => {
    for (const card of ['ASC-27', 'TWM-123']) {
      const hit = (active: boolean) => {
        const p0 = active ? { active: card, bench: [GOLDEEN] } : { active: GOLDEEN, bench: [card] }
        return act(setup({ turnPlayer: 1, p0, p1: { active: { card: GOLDEEN, energy: [E.W, E.W] } } }), 'Pierce').players[1].active!.burned
      }
      expect([hit(true), hit(false)], card).toEqual([true, false])
    }
  })

  it('Mega Camerupt ex and Camerupt hit harder (or only) against a Burned Pokémon, and discard 2 Energy', () => {
    const at = (card: string, attack: string, burned: boolean) =>
      act(setup({ p0: { active: { card, under: ['ASC-27'], energy: [E.R] } }, p1: { active: { card: KANGASKHAN, burned } } }), attack).players[1].active!.damage
    // A Burned defender also takes 20 at the Pokémon Checkup after the attack.
    expect([at('MEG-22', 'Roasting Heat', false), at('MEG-22', 'Roasting Heat', true)]).toEqual([80, 240 + 20])
    expect([at('ASC-28', 'Roasting Burn', false), at('ASC-28', 'Roasting Burn', true)]).toEqual([0, 110 + 20])
    for (const [card, attack] of [['MEG-22', 'Volcanic Meteor'], ['ASC-28', 'Power Stomp']]) {
      const s = act(setup({ p0: { active: { card, under: ['ASC-27'], energy: [E.R, E.R, E.R, E.R, E.R] } }, p1: { active: KANGASKHAN, bench: [GOLDEEN] } }), attack)
      expect(s.players[0].active!.energy, card).toHaveLength(3)
    }
  })

  it('Frogadier (TWM) Paralyzes on heads', () => {
    const outcomes = new Set<string | null>()
    for (let seed = 1; seed < 20; seed++) {
      const s = act(setup({ seed, p0: { active: { card: 'TWM-57', under: ['CRI-20'], energy: [E.W] } }, p1: { active: KANGASKHAN } }), 'Numbing Water')
      const d = s.players[1].active!
      expect(d.rotation).toBe(s.coins[s.coins.length - 1] ? 'paralyzed' : null)
      outcomes.add(d.rotation)
    }
    expect(outcomes.size).toBe(2)
  })

  it("Dragonair finds an Evolution Pokémon once it has Energy", () => {
    const spec = (energy: string[]) => setup({ p0: { active: { card: 'ASC-151', under: ['ASC-150'], energy }, deck: [GOLDEEN, 'ASC-152'] }, p1: { active: GOLDEEN } })
    const use = (s: GameState) => ({ type: 'useAbility' as const, source: s.players[0].active!.id, ability: 'Evolutionary Guidance' })
    expect(can(spec([]), use(spec([])))).toBe(false)
    const s = spec([E.W])
    expect(hand(drive(s, use(s)))).toEqual(['ASC-152'])
  })

  it('Mega Dragonite ex switches the Active with Sky Transport, and Ryuno Glide discards 2 Energy', () => {
    let s = setup({ p0: { active: GOLDEEN, bench: [{ card: 'ASC-152', under: ['ASC-150', 'ASC-151'], energy: [E.W, E.L, E.L] }] }, p1: { active: GOLDEEN, bench: [GOLDEEN] } })
    s = drive(s, { type: 'useAbility', source: s.players[0].bench[0].id, ability: 'Sky Transport' })
    expect(ids(s, [s.players[0].active!.stack[2]])).toEqual(['ASC-152'])
    s = act(s, 'Ryuno Glide')
    expect(s.players[0].active!.energy).toHaveLength(1)
  })

  it('Totodile stops the Defending Pokémon retreating', () => {
    const s = act(setup({ p0: { active: { card: 'TEF-39', energy: [E.W] } }, p1: { active: { card: GOLDEEN, energy: [E.W] }, bench: [GOLDEEN] } }), 'Big Bite')
    expect(can(s, { type: 'retreat', to: s.players[1].bench[0].id, discard: s.players[1].active!.energy })).toBe(false)
  })

  it('Zekrom does 80 more with {R} Energy attached', () => {
    const at = (third: string) => act(setup({ p0: { active: { card: '30C-56', energy: [E.L, E.W, third] } }, p1: { active: KANGASKHAN } }), 'Nitro Thunder').players[1].active!.damage
    expect([at(E.W), at(E.R)]).toEqual([80, 160])
  })
})

describe('Stuttgart trainers (fewer than 5 lists)', () => {
  const TRENCH_L = 'DLR-98', TRENCH_R = 'DLR-99'

  it('Lacey shuffles the hand away and draws 4, or 8 against 3 or fewer Prizes', () => {
    const lacey = (prizes: number) => play(setup({ p0: { active: GOLDEEN, hand: ['SCR-139', E.W, E.W] }, p1: { active: GOLDEEN, prizes } }), 'SCR-139').players[0].hand.length
    expect([lacey(4), lacey(3)]).toEqual([4, 8])
  })

  it("Custom Vest: 60 less from the opponent's Mega Evolution Pokémon ex, unless the holder is one", () => {
    const claw = (def: { card: string; tools?: string[] }) => act(setup({ p0: { active: { card: 'MEG-86', energy: [E.D, E.D, E.D] } }, p1: { active: def, bench: [GOLDEEN] } }), 'Claw of Darkness').players[1].active!.damage
    expect([claw({ card: 'TWM-16', tools: ['DLR-91'] }), claw({ card: KANGASKHAN, tools: ['DLR-91'] }), claw({ card: KANGASKHAN })]).toEqual([140, 200, 200])
  })

  it('Deluxe Bomb puts 12 counters on the attacker of its Active holder, then is discarded', () => {
    const bomb = (active: boolean) => {
      const holder = { card: KANGASKHAN, tools: ['SCR-134'] }
      const p0 = active ? { active: holder, bench: [GOLDEEN] } : { active: GOLDEEN, bench: [holder] }
      return act(setup({ turnPlayer: 1, p0, p1: { active: { card: ZACIAN, energy: [E.M] } } }), 'Insta-Strike')
    }
    const s = bomb(true)
    expect(s.players[1].active!.damage).toBe(120)
    expect(s.players[0].active!.tools).toHaveLength(0)
    expect(ids(s, s.players[0].discard)).toContain('SCR-134')
    expect(bomb(false).players[1].active!.damage).toBe(0)
  })

  it('Legendary Trench doubles every heal, still capped by the damage', () => {
    const potion = (damage: number, stadium?: [string, string]) =>
      play(setup({ stadium, p0: { active: { card: KANGASKHAN, damage, energy: [E.W] }, hand: ['JTG-158'] }, p1: { active: GOLDEEN } }), 'JTG-158').players[0].active!.damage
    expect([potion(200), potion(200, [TRENCH_L, TRENCH_R]), potion(100, [TRENCH_L, TRENCH_R])]).toEqual([140, 80, 0])
  })

  it('Legendary Trench is played and leaves play as one Stadium', () => {
    let s = play(setup({ p0: { active: GOLDEEN, hand: [TRENCH_R, TRENCH_L, 'MEG-127'] }, p1: { active: GOLDEEN } }), TRENCH_R)
    expect(ids(s, [s.stadium!, s.stadiumHalf!])).toEqual([TRENCH_L, TRENCH_R])
    s = play(end(end(s)), 'MEG-127')
    expect([ids(s, [s.stadium!]), s.stadiumHalf]).toEqual([['MEG-127'], null])
    expect(ids(s, s.players[0].discard).sort()).toEqual([TRENCH_L, TRENCH_R].sort())
  })
})
