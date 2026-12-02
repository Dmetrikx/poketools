import { useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import MatchupSetup from '@/components/game/MatchupSetup'
import { resolveDeck } from '@/components/game/resolveDeck'
import Table from '@/components/game/Table'
import setupStyles from '@/components/game/MatchupSetup.module.css'
import ui from '@/components/game/ui.module.css'
import { useDeck } from '@/hooks/useDeck'
import { useTitle } from '@/hooks/useTitle'
import type { Deck } from '@/types/deck'

/** `?seed=` as the engine takes it: an unsigned 32-bit integer. Anything else is ignored. */
function parseSeed(raw: string | null): number | undefined {
  if (!raw || !/^\d+$/.test(raw)) return undefined
  const n = Number(raw)
  return n < 2 ** 32 ? n : undefined
}

export default function PlayPage() {
  const [params, setParams] = useSearchParams()
  const a = params.get('a')
  const b = params.get('b')
  if (!a || !b) return <MatchupSetup initialA={a} onStart={(x, y) => setParams({ a: x, b: y })} />
  return <Loader key={`${a}:${b}`} a={a} b={b} seed={parseSeed(params.get('seed'))} />
}

function Loader({ a, b, seed }: { a: string; b: string; seed?: number }) {
  useTitle('Play a matchup')
  const deckA = useDeck(a)
  const deckB = useDeck(b)
  if (deckA.loading || deckB.loading) return <p className={ui.muted}>Loading decks…</p>
  if (!deckA.deck || !deckB.deck) return <p className={ui.muted}>Couldn't load both decks.</p>
  return <Ready a={deckA.deck} b={deckB.deck} seed={seed} />
}

function Ready({ a, b, seed }: { a: Deck; b: Deck; seed?: number }) {
  const navigate = useNavigate()
  useTitle(`${a.name} vs ${b.name}`)
  const ra = useMemo(() => resolveDeck(a.entries ?? []), [a])
  const rb = useMemo(() => resolveDeck(b.entries ?? []), [b])
  if (ra.unsupported.length || rb.unsupported.length) {
    const names = [...new Set([...ra.unsupported, ...rb.unsupported].map(e => `${e.name} ${e.setCode} ${e.number}`))]
    return (
      <div className={setupStyles.setup}>
        <p>The simulator doesn't know these cards yet:</p>
        <ul>{names.map(n => <li key={n}>{n}</li>)}</ul>
        <button className={ui.secondary} onClick={() => navigate('/play')}>Choose other decks</button>
      </div>
    )
  }
  return <Table a={a} b={b} ra={ra} rb={rb} seed={seed} />
}
