import { describe, expect, it } from 'vitest'
import { RULES_VERSION, type GameRecord } from './engine/game'
import { toSaved, usableRecord, type Saved } from './saved'

const record: GameRecord = { seed: 1, decks: [['a'], ['b']], steps: [] }
const reload = (s: Saved) => JSON.parse(JSON.stringify(s)) as Saved

describe('saved games', () => {
  it('come back under the same rules and decks', () => {
    expect(usableRecord(reload(toSaved(['x', 'y'], record)), ['x', 'y'])).toEqual(record)
  })

  it('are dropped when saved before rules had versions, or under other rules', () => {
    expect(usableRecord({ signatures: ['x', 'y'], record }, ['x', 'y'])).toBeNull()
    expect(usableRecord({ rules: RULES_VERSION - 1, signatures: ['x', 'y'], record }, ['x', 'y'])).toBeNull()
  })

  it('are dropped when either deck changed', () => {
    const saved = toSaved(['x', 'y'], record)
    expect(usableRecord(saved, ['z', 'y'])).toBeNull()
    expect(usableRecord(saved, ['x', 'z'])).toBeNull()
  })
})
