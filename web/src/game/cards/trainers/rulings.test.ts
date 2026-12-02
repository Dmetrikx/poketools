// Trainers against the Rulings Compendium
// (https://compendium.pokegym.net/ruling/<id>/), one scenario per ruling.

import { describe, expect, it } from 'vitest'
import type { SideSpec } from '../../engine/testing'
import type { GameState, Prompt } from '../../engine/types'
import { E, answers, can, canPlay, drive, greedy, ids, play, setup, uid, type Picker } from '../testkit'

const GOLDEEN = 'PBL-13'       // Water Basic 70
const KANGASKHAN = 'MEG-104'   // Colorless Mega ex 300, no evolution
const MAKUHITA = 'MEG-72'      // Fighting Basic 80
const ZORUA = 'JTG-97'         // Darkness Basic
const OGERPON = 'TWM-25'       // Grass Basic ex, Tera
const AREA_ZERO = 'SCR-131'

type Spec = { p0?: SideSpec; p1?: SideSpec; stadium?: string }
const game = (card: string, { p0, p1, stadium }: Spec = {}) =>
  setup({ stadium, p0: { active: GOLDEEN, ...p0, hand: [card, ...(p0?.hand ?? [])] }, p1: { active: GOLDEEN, ...p1 } })
const playable = (card: string, spec?: Spec) => canPlay(game(card, spec), card)

const koLastTurn = (s: GameState) =>
  s.history.push({ turn: 2, player: 1, knockOuts: [{ slot: 999, owner: 0, cardId: GOLDEEN, byAttack: true }], attacks: [], movedToActive: [], supporters: [], abilities: [], stadiumUsed: false })

function promptsOf(s: GameState, card: string, pick: Picker = greedy): Prompt[] {
  const prompts: Prompt[] = []
  play(s, card, (p, st) => { prompts.push(p); return pick(p, st) })
  return prompts
}
const minOf = (prompts: Prompt[], title: RegExp) => {
  const p = prompts.find(x => title.test(x.title))
  return p && 'min' in p ? p.min : undefined
}

describe('cards that search, look at or draw from the deck need a deck (Compendium #840, #924, #1188)', () => {
  const searches: [string, string, Spec?][] = [
    ['Adventure Lantern', 'DLR-90'], ['Brilliant Blender', 'SSP-164'], ['Buddy-Buddy Poffin', 'TEF-144'], ['Bug Catching Set', 'TWM-143'],
    ['Dusk Ball', 'SSP-175'], ['Energy Search', 'POR-72'], ['Fighting Gong', 'MEG-116'], ["Hop's Bag", 'JTG-147'],
    ['Mega Signal', 'MEG-121'], ['Poké Pad', 'POR-81'], ['Pokégear 3.0', 'SVI-186'], ['Precious Trolley', 'SSP-185'],
    ['Roto-Stick', 'PRE-127'], ['Secret Box', 'TWM-163', { p0: { hand: [E.P, E.P, E.P] } }],
    ["Team Rocket's Transceiver", 'DRI-178'], ['Tera Orb', 'SSP-189'], ['Ultra Ball', 'MEG-131', { p0: { hand: [E.P, E.P] } }],
    ['Aarune', 'DLR-89'], ["Brock's Scouting", 'JTG-146'], ["Ciphermaniac's Codebreaking", 'TEF-145'], ["Colress's Tenacity", 'SFA-57'],
    ['Crispin', 'SCR-133'], ['Cyrano', 'SSP-170'], ['Dawn', 'PFL-87'], ["Ethan's Adventure", 'DRI-165'],
    ["Explorer's Guidance", 'TEF-147'], ['Firebreather', 'PFL-89'], ['Hilda', 'WHT-84'],
    ["Iris's Fighting Spirit", 'JTG-149', { p0: { hand: [E.P] } }],
    ["Janine's Secret Art", 'PRE-112', { p0: { bench: [ZORUA] } }],
    ["Morty's Conviction", 'TEF-155', { p0: { hand: [E.P] }, p1: { bench: [GOLDEEN] } }],
    ['Salvatore', 'TEF-160', { p0: { bench: ['TWM-17'] } }],
    ["Team Rocket's Ariana", 'DRI-171'], ["Team Rocket's Petrel", 'DRI-176'], ["Team Rocket's Proton", 'DRI-177'],
  ]
  for (const [name, card, spec] of searches) {
    it(name, () => {
      const empty = { ...spec, p0: { ...spec?.p0, deck: [] } }
      expect([playable(card, spec), playable(card, empty)]).toEqual([true, false])
    })
  }

  const stadiums: [string, string, SideSpec][] = [
    ['Prism Tower (Compendium #2362)', 'CRI-80', { hand: [E.P, E.P] }], ['Spikemuth Gym', 'DRI-169', {}],
    ['Lumiose City', 'POR-77', {}], ['Grand Tree', 'SCR-136', { bench: [MAKUHITA] }],
  ]
  for (const [name, stadium, side] of stadiums) {
    it(name, () => {
      const at = (deck: string[]) => can(setup({ stadium, p0: { active: GOLDEEN, ...side, deck }, p1: { active: GOLDEEN } }), { type: 'stadiumAction' })
      expect([at([E.P]), at([])]).toEqual([true, false])
    })
  }

  it('Gwynn can be played with no deck (Compendium #2419)', () => {
    expect(playable('PBL-78', { p0: { hand: [GOLDEEN], deck: [] } })).toBe(true)
  })
})

describe('cards need a valid target (Compendium #906, #925)', () => {
  const cases: [string, string, Spec, Spec][] = [
    ['Blowtorch', 'PFL-86', { p0: { hand: [E.R] }, stadium: 'SSP-177' }, { p0: { hand: [E.R] } }],
    ['Crushing Hammer', 'POR-71', { p1: { active: { card: GOLDEEN, energy: [E.W] } } }, {}],
    ['Dark Bell, one confusable (#2418)', 'PBL-75', { p0: { active: ZORUA } }, { p0: { active: ZORUA }, p1: { active: { card: GOLDEEN, rotation: 'confused' } } }],
    ['Eri (#2301)', 'TEF-146', { p1: { hand: [E.P] } }, {}],
    ['Glass Trumpet: Benched {C}', 'SCR-135', { p0: { active: OGERPON, bench: [KANGASKHAN], discard: [E.G] } }, { p0: { active: OGERPON, bench: [GOLDEEN], discard: [E.G] } }],
    ['Glass Trumpet: Energy', 'SCR-135', { p0: { active: OGERPON, bench: [KANGASKHAN], discard: [E.G] } }, { p0: { active: OGERPON, bench: [KANGASKHAN] } }],
    ['Grisham', 'DLR-93', { p1: { active: { card: GOLDEEN, damage: 10 } } }, {}],
    ['Gwynn', 'PBL-78', { p0: { hand: [GOLDEEN] } }, { p0: { hand: [KANGASKHAN] } }],
    ['Hand Trimmer', 'TEF-150', { p1: { hand: Array<string>(6).fill(E.P) } }, { p0: { hand: Array<string>(5).fill(E.P) } }],
    ["Hop's Bag: room on the Bench", 'JTG-147', { p0: { bench: Array<string>(4).fill(GOLDEEN) } }, { p0: { bench: Array<string>(5).fill(GOLDEEN) } }],
    ["Iris's Fighting Spirit", 'JTG-149', { p0: { hand: Array<string>(6).fill(E.P) } }, { p0: { hand: Array<string>(7).fill(E.P) } }],
    ["Janine's Secret Art", 'PRE-112', { p0: { bench: [ZORUA] } }, {}],
    ['Lucian', 'TWM-157', { p1: { hand: [E.P] } }, {}],
    ["Morty's Conviction", 'TEF-155', { p0: { hand: [E.P] }, p1: { bench: [GOLDEEN] } }, { p0: { hand: [E.P] } }],
    ["Team Rocket's Ariana", 'DRI-171', { p0: { hand: Array<string>(4).fill(E.P) } }, { p0: { hand: Array<string>(5).fill(E.P) } }],
    ["Lana's Aid", 'TWM-155', { p0: { discard: [GOLDEEN] } }, { p0: { discard: [KANGASKHAN] } }],
    ['Pokémon Center Lady', 'MEG-123', { p0: { active: { card: GOLDEEN, poisoned: true } } }, {}],
    ["Rosa's Encouragement", 'POR-84', { p0: { bench: ['TWM-130'], discard: [E.P] }, p1: { prizes: 5 } }, { p0: { discard: [E.P] }, p1: { prizes: 5 } }],
    ['Ruffian', 'JTG-157', { p1: { active: { card: GOLDEEN, energy: ['TEF-161'] } } }, { p1: { active: { card: GOLDEEN, energy: [E.W] } } }],
    ['Salvatore', 'TEF-160', { p0: { bench: ['TWM-17'] } }, { p0: { active: KANGASKHAN } }],
    ['Special Red Card (#2365)', 'CRI-82', { p1: { prizes: 3, hand: [E.P] } }, { p1: { prizes: 3 } }],
    ['Tarragon', 'POR-85', { p0: { discard: [MAKUHITA] } }, { p0: { discard: [GOLDEEN] } }],
    ["Wally's Compassion", 'MEG-132', { p0: { active: { card: KANGASKHAN, damage: 10 } } }, { p0: { active: KANGASKHAN } }],
    ["Xerosic's Machinations", 'SFA-64', { p1: { hand: Array<string>(4).fill(E.P) } }, { p1: { hand: Array<string>(3).fill(E.P) } }],
  ]
  for (const [name, card, yes, no] of cases) {
    it(name, () => expect([playable(card, yes), playable(card, no)]).toEqual([true, false]))
  }

  it('Rust Syndicate Grunt', () => {
    const at = (energy: string[]) => {
      const s = game('PBL-81', { p1: { active: { card: GOLDEEN, energy } } })
      koLastTurn(s)
      return canPlay(s, 'PBL-81')
    }
    expect([at([E.W]), at([])]).toEqual([true, false])
  })

  it('Grand Tree needs a Basic with a known evolution (Compendium #2030)', () => {
    const at = (active: string) => can(setup({ stadium: 'SCR-136', p0: { active }, p1: { active: GOLDEEN } }), { type: 'stadiumAction' })
    expect([at(MAKUHITA), at(KANGASKHAN)]).toEqual([true, false])
  })
})

describe('"up to" on a Trainer is at least 1 (Compendium #2301)', () => {
  const energized = { card: GOLDEEN, energy: [E.W, E.W, E.W] }
  const cases: [string, string, Spec, RegExp][] = [
    ['Brilliant Blender (#2062)', 'SSP-164', {}, /up to 5/],
    ['Eri (#2376)', 'TEF-146', { p1: { hand: ['MEG-130', 'MEG-130', 'MEG-130'] } }, /up to 2/],
    ['Glass Trumpet', 'SCR-135', { p0: { active: OGERPON, bench: [KANGASKHAN, KANGASKHAN, KANGASKHAN], discard: [E.G] } }, /up to 2/],
    ['Gwynn', 'PBL-78', { p0: { hand: [GOLDEEN, GOLDEEN, GOLDEEN] } }, /up to 2/],
    ["Janine's Secret Art", 'PRE-112', { p0: { bench: [ZORUA, ZORUA, ZORUA] } }, /up to 2/],
    ["Lana's Aid", 'TWM-155', { p0: { discard: [E.P, E.P, E.P, E.P] } }, /up to 3/],
    ["N's Plan", 'BLK-83', { p0: { bench: [energized] } }, /up to 2/],
    ["Rosa's Encouragement", 'POR-84', { p0: { bench: ['TWM-130'], discard: [E.P, E.P, E.P] }, p1: { prizes: 5 } }, /up to 2/],
    ['Tarragon', 'POR-85', { p0: { discard: Array<string>(5).fill(E.F) } }, /up to 4/],
  ]
  for (const [name, card, spec, title] of cases) {
    it(name, () => expect(minOf(promptsOf(game(card, spec), card), title)).toBe(1))
  }

  it('Hassel', () => {
    const s = game('TWM-151')
    koLastTurn(s)
    expect(minOf(promptsOf(s, 'TWM-151'), /up to 3/)).toBe(1)
  })

  it("Ciphermaniac's Codebreaking takes 2 cards, since any card will do", () => {
    expect(minOf(promptsOf(game('TEF-145'), 'TEF-145'), /Choose 2/)).toBe(2)
  })

  it('a search for a kind of card can still find nothing (Compendium #903, #2263)', () => {
    const s = game('SSP-170', { p0: { deck: [KANGASKHAN, E.P] } })
    expect(ids(play(s, 'SSP-170', answers([])), play(s, 'SSP-170', answers([])).players[0].hand)).toEqual([])
  })
})

describe('evolving', () => {
  it('Forest of Vitality allows two evolutions in one turn (Compendium #2229)', () => {
    let s = setup({ stadium: 'MEG-117', p0: { active: GOLDEEN, hand: ['MEG-1', 'MEG-2', 'MEG-3'] }, p1: { active: GOLDEEN } })
    s = drive(s, { type: 'playBasic', card: uid(s, 0, 'hand', 'MEG-1') })
    const target = s.players[0].bench[0].id
    s = drive(s, { type: 'evolve', card: uid(s, 0, 'hand', 'MEG-2'), target })
    expect(can(s, { type: 'evolve', card: uid(s, 0, 'hand', 'MEG-3'), target })).toBe(true)
  })

  it("Rare Candy can't get round Evolution Jammer (Compendium #1133)", () => {
    const at = (attack: string) => {
      const s = setup({ p0: { active: { card: 'TEF-69', under: ['TEF-68'], energy: [E.P, E.P, E.P] } }, p1: { active: KANGASKHAN, bench: ['TWM-128'], hand: ['MEG-125', 'TWM-130'] } })
      return canPlay(drive(s, { type: 'attack', attack }), 'MEG-125')
    }
    expect([at('Super Psy Bolt'), at('Evolution Jammer')]).toEqual([true, false])
  })
})

describe('counting attached Energy', () => {
  it('Jumbo Ice Cream counts Energy, not cards (Compendium #2237)', () => {
    expect(playable('PFL-91', { p0: { active: { card: 'TWM-130', energy: ['TEF-162', E.P], damage: 50 } } })).toBe(true)
  })
})

describe('Area Zero Underdepths', () => {
  const side = (): SideSpec => ({ active: { card: OGERPON, damage: 200 }, bench: Array<string>(7).fill(GOLDEEN) })
  const firstPrompt = (prompts: Prompt[]) => prompts.filter(p => p.player === 1 && p.kind === 'choosePokemon').map(p => p.title.split(' ')[0])

  it('the Bench is cut before a new Active Pokémon is chosen after a Knock Out (Compendium #2131, #2026)', () => {
    const s = setup({ stadium: AREA_ZERO, p0: { active: { card: GOLDEEN, energy: [E.W, E.W] } }, p1: side() })
    const prompts: Prompt[] = []
    const after = drive(s, { type: 'attack', attack: 'Pierce' }, (p, st) => { prompts.push(p); return greedy(p, st) })
    expect(firstPrompt(prompts)).toEqual(['Discard', 'Choose'])
    expect(after.players[1].bench).toHaveLength(4)
  })

  it('the Bench is cut first when the only Tera Pokémon leaves the Active Spot (Compendium #2132)', () => {
    const s = setup({ turnPlayer: 1, stadium: AREA_ZERO, p0: { active: GOLDEEN }, p1: { ...side(), hand: ['TWM-162'] } })
    const prompts = promptsOf(s, 'TWM-162', answers([s.players[1].active!.id]))
    expect(firstPrompt(prompts).slice(-2)).toEqual(['Discard', 'Choose'])
  })
})

describe('Quaking Fist', () => {
  it('Compendium #2453: on tails, both Transformation Tome cards played together are discarded', () => {
    const outcomes = new Set<boolean>()
    for (let seed = 1; seed < 20; seed++) {
      let s = setup({ seed, p0: { active: { card: '30C-84', energy: [E.F] } }, p1: { active: GOLDEEN, hand: ['CRI-83', 'CRI-83'], discard: [MAKUHITA] } })
      s = drive(s, { type: 'attack', attack: 'Quaking Fist' })
      s = play(s, 'CRI-83')
      const heads = s.coins[s.coins.length - 1]
      expect(ids(s, s.players[1].hand).filter(id => id === 'CRI-83')).toEqual([])
      expect(ids(s, s.players[1].discard).filter(id => id === 'CRI-83')).toHaveLength(2)
      expect(ids(s, [s.players[1].active!.stack[0]])).toEqual([heads ? MAKUHITA : GOLDEEN])
      outcomes.add(heads)
    }
    expect(outcomes.size).toBe(2)
  })
})

describe('Deluxe Bomb', () => {
  it('Compendium #2028: the Bomb on a Pokémon Knocked Out for the last Prize still Knocks Out the attacker for its own last Prize', () => {
    const s = drive(setup({
      turnPlayer: 1,
      p0: { active: { card: GOLDEEN, damage: 50, tools: ['SCR-134'] }, bench: [GOLDEEN], prizes: 1 },
      p1: { active: { card: GOLDEEN, damage: 60, energy: [E.W, E.W] }, bench: [GOLDEEN], prizes: 1 },
    }), { type: 'attack', attack: 'Pierce' }, answers())
    expect(s.players.map(pl => pl.prizes.length)).toEqual([0, 0])
    expect(s.winner).toBe('draw')
  })
})
