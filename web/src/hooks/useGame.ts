import { useCallback, useMemo, useReducer, useState } from 'react'
import { gameDb } from '@/game/db'
import { legalActions } from '@/game/engine/actions'
import { Game, type Input } from '@/game/engine/game'
import type { Action } from '@/game/engine/types'
import { toSaved, usableRecord, type Saved } from '@/game/saved'

function load(key: string, signatures: [string, string]): Game | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const record = usableRecord(JSON.parse(raw) as Saved, signatures)
    return record && new Game(gameDb, record)
  } catch {
    // Unreadable, or it no longer replays under the current rules.
    return null
  }
}

function save(key: string, signatures: [string, string], game: Game) {
  try {
    localStorage.setItem(key, JSON.stringify(toSaved(signatures, game.record)))
  } catch {
    // Storage full or unavailable: the game lasts until the page closes.
  }
}

const newSeed = () => Math.floor(Math.random() * 2 ** 32)

/** What produced the current state: board animations only play for 'input'. */
export type LastChange = 'input' | 'undo' | 'reset'

/**
 * A matchup in progress, saved under `key` after every input and replayed
 * on reload. Inputs that break the rules are refused with an error message.
 * `seed` fixes the first game when none is saved; new games are always random.
 */
export function useGame(key: string, signatures: [string, string], decks: [string[], string[]], seed?: number) {
  const [game, setGame] = useState<Game>(() => load(key, signatures) ?? new Game(gameDb, { seed: seed ?? newSeed(), decks }))
  const [version, bump] = useReducer((n: number) => n + 1, 0)
  const [error, setError] = useState<string | null>(null)
  // The saved game replays on load without animating.
  const [lastChange, setLastChange] = useState<LastChange>('reset')

  const commit = useCallback((g: Game, change: LastChange) => {
    save(key, signatures, g)
    setError(null)
    setLastChange(change)
    bump()
  }, [key, signatures])

  const dispatch = useCallback((input: Input) => {
    try {
      game.dispatch(input)
      commit(game, 'input')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [game, commit])

  const act = useCallback((action: Action) => dispatch({ action }), [dispatch])
  const answer = useCallback((a: number[]) => dispatch({ answer: a }), [dispatch])

  const undo = useCallback(() => {
    if (game.undo()) commit(game, 'undo')
  }, [game, commit])

  const newGame = useCallback(() => {
    const g = new Game(gameDb, { seed: newSeed(), decks })
    setGame(g)
    commit(g, 'reset')
  }, [decks, commit])

  const state = game.state
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const legal = useMemo(() => legalActions({ s: state, db: gameDb }), [state, version])

  return { state, version, lastChange, prompt: state.pendingPrompt, legal, act, answer, undo, newGame, error, canUndo: game.record.steps.length > 1 || (game.record.steps[0]?.answers.length ?? 0) > 0 }
}
