import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { decksApi } from '@/api/decks'
import DeckCover from '@/components/deck/DeckCover'
import { useDeckCovers } from '@/hooks/useDeckCovers'
import { useDecks } from '@/hooks/useDecks'
import { useTitle } from '@/hooks/useTitle'
import type { Deck, DeckSummary } from '@/types/deck'
import { resolveDeck } from './resolveDeck'
import ui from './ui.module.css'
import styles from './MatchupSetup.module.css'

interface Props {
  initialA: string | null
  onStart: (a: string, b: string) => void
}

type Side = 0 | 1

/**
 * Pick two of your decks: two player slots above a grid of decks. A click on
 * a deck fills the active slot, then moves on to the other one if it's empty.
 * Each slot says whether the simulator supports its deck.
 */
export default function MatchupSetup({ initialA, onStart }: Props) {
  useTitle('Play a matchup')
  const { decks, loading } = useDecks()
  const [picks, setPicks] = useState<[string, string]>([initialA ?? '', ''])
  const [active, setActive] = useState<Side>(initialA ? 1 : 0)
  const support: [Support, Support] = [useSupport(picks[0]), useSupport(picks[1])]

  if (loading) return <p className={ui.muted}>Loading decks…</p>
  if (decks.length === 0) {
    return (
      <div className={styles.setup}>
        <h1 className={styles.title}>Play a matchup</h1>
        <p className={ui.muted}>
          You don't have any decks yet. <Link to="/?import=1">Import a decklist</Link> to play a matchup.
        </p>
      </div>
    )
  }

  const byId = new Map(decks.map(d => [d.id, d]))
  const choose = (id: string) => {
    const next: [string, string] = [...picks]
    next[active] = id
    setPicks(next)
    const otherSide: Side = active === 0 ? 1 : 0
    if (!next[otherSide]) setActive(otherSide)
    // Both chosen: bring the slots and Start back into view.
    else if (window.scrollY > 0) {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
    }
  }
  const swap = () => {
    setPicks([picks[1], picks[0]])
    setActive(active === 0 ? 1 : 0)
  }
  const ready = support[0].state === 'ok' && support[1].state === 'ok'
  const slot = (side: Side) => (
    <PlayerSlot
      side={side}
      deck={byId.get(picks[side])}
      active={active === side}
      status={support[side]}
      onActivate={() => setActive(side)}
    />
  )

  return (
    <div className={styles.setup}>
      <div>
        <h1 className={styles.title}>Play a matchup</h1>
        <p className={ui.muted}>
          Play both sides on one screen, with every rule and card effect automated.
          The card pool is LAIC 2026–27 São Paulo and the Standard events since.
        </p>
      </div>

      <div className={styles.slots}>
        {slot(0)}
        <button
          type="button"
          className={`${ui.secondary} ${styles.swap}`}
          onClick={swap}
          disabled={!picks[0] && !picks[1]}
          aria-label="Swap players"
          title="Swap players"
        >
          ⇄
        </button>
        {slot(1)}
      </div>

      <div className={styles.start}>
        <button className={`${ui.primary} ${styles.startBtn}`} disabled={!ready} onClick={() => onStart(picks[0], picks[1])}>
          Start
        </button>
        {!ready && <span className={ui.muted}>{hint(picks, support)}</span>}
      </div>

      <section>
        <h2 className={styles.pickTitle}>Choose a deck for Player {active + 1}</h2>
        <div className={styles.grid}>
          {decks.map(d => (
            <DeckChoice key={d.id} deck={d} sides={sidesOf(d.id, picks)} onChoose={() => choose(d.id)} />
          ))}
        </div>
      </section>
    </div>
  )
}

function hint(picks: [string, string], support: [Support, Support]): string {
  if (!picks[0] || !picks[1]) return 'Choose a deck for each player.'
  if (support.some(s => s.state === 'loading')) return 'Checking the decks…'
  return 'One of the decks can\'t be played yet.'
}

const sidesOf = (id: string, picks: [string, string]): Side[] =>
  ([0, 1] as const).filter(side => picks[side] === id)

interface SlotProps {
  side: Side
  deck: DeckSummary | undefined
  active: boolean
  status: Support
  onActivate: () => void
}

function PlayerSlot({ side, deck, active, status, onActivate }: SlotProps) {
  const label = `Player ${side + 1}`
  return (
    <div className={`${styles.slot} ${active ? styles.slotActive : ''}`}>
      <button
        type="button"
        className={styles.slotPick}
        onClick={onActivate}
        aria-pressed={active}
        aria-label={deck ? `${label}: ${deck.name}` : `${label}: no deck`}
      >
        <span className={styles.slotLabel}>{label}</span>
        {deck ? <Covers key={deck.id} deck={deck} size="small" /> : <span className={styles.slotEmpty}>?</span>}
        <span className={styles.slotName}>{deck ? deck.name : 'Choose a deck below'}</span>
      </button>
      <SupportNote status={status} />
    </div>
  )
}

function DeckChoice({ deck, sides, onChoose }: { deck: DeckSummary; sides: Side[]; onChoose: () => void }) {
  return (
    <button
      type="button"
      className={`${styles.choice} ${sides.length ? styles.chosen : ''}`}
      onClick={onChoose}
      aria-label={deck.name}
    >
      {sides.length > 0 && (
        <span className={styles.badges}>
          {sides.map(s => <span key={s} className={styles.badge}>P{s + 1}</span>)}
        </span>
      )}
      <Covers deck={deck} size="small" />
      <span className={styles.choiceName}>{deck.name}</span>
    </button>
  )
}

function Covers({ deck, size }: { deck: DeckSummary; size: 'small' | 'large' }) {
  const { covers, loading } = useDeckCovers(deck.id, deck.covers)
  return <DeckCover covers={covers} loading={loading} size={size} />
}

type Support =
  | { state: 'none' }
  | { state: 'loading' }
  | { state: 'ok'; pending: string[] }
  | { state: 'bad'; reason: string; cards?: string[] }

function useSupport(id: string): Support {
  const [s, setS] = useState<Support>({ state: 'none' })
  useEffect(() => {
    if (!id) { setS({ state: 'none' }); return }
    let live = true
    setS({ state: 'loading' })
    decksApi.get(id).then((deck: Deck) => {
      if (!live) return
      const r = resolveDeck(deck.entries ?? [])
      if (r.unsupported.length) setS({ state: 'bad', reason: 'Cards the simulator doesn\'t know yet:', cards: r.unsupported.map(e => `${e.name} ${e.setCode} ${e.number}`) })
      else if (r.count !== 60) setS({ state: 'bad', reason: `The deck has ${r.count} cards, not 60.` })
      else setS({ state: 'ok', pending: r.pendingNames })
    }).catch(() => live && setS({ state: 'bad', reason: 'Couldn\'t load the deck.' }))
    return () => { live = false }
  }, [id])
  return s
}

function SupportNote({ status }: { status: Support }) {
  if (status.state === 'none') return null
  if (status.state === 'loading') return <p className={ui.muted}>Checking…</p>
  if (status.state === 'bad') {
    return (
      <div className={styles.bad}>
        <p>{status.reason}</p>
        {status.cards && <ul>{status.cards.map(c => <li key={c}>{c}</li>)}</ul>}
      </div>
    )
  }
  return (
    <div className={styles.ok}>
      <p>Every card is in the pool.</p>
      {status.pending.length > 0 && (
        <details>
          <summary>{status.pending.length} cards' effects aren't automated yet</summary>
          <p className={ui.muted}>They play with their printed damage only; use Judge to apply the rest.</p>
          <ul>{status.pending.map(n => <li key={n}>{n}</li>)}</ul>
        </details>
      )}
    </div>
  )
}
