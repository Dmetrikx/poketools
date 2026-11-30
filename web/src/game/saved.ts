import { RULES_VERSION, type GameRecord } from './engine/game'

/** A matchup as kept in localStorage. */
export interface Saved {
  /** Missing in games saved before rules had versions. */
  rules?: number
  /** Each deck's contents. */
  signatures: [string, string]
  record: GameRecord
}

export function toSaved(signatures: [string, string], record: GameRecord): Saved {
  return { rules: RULES_VERSION, signatures, record }
}

/** The saved game's record, or null if it's from other rules or another version of either deck. */
export function usableRecord(saved: Saved, signatures: [string, string]): GameRecord | null {
  if (saved.rules !== RULES_VERSION) return null
  if (saved.signatures[0] !== signatures[0] || saved.signatures[1] !== signatures[1]) return null
  return saved.record
}
