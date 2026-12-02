import type { CSSProperties, KeyboardEvent } from 'react'
import { maxHp, remainingHp, slotName } from '@/game/engine/rules'
import type { Slot } from '@/game/engine/types'
import { markClasses, useBoard } from './board'
import Card from './Card'
import { useView } from './view'
import marks from './marks.module.css'
import styles from './PokemonInPlay.module.css'

const CONDITION: Record<string, string> = {
  asleep: 'Asleep', confused: 'Confused', paralyzed: 'Paralyzed', poisoned: 'Poisoned', burned: 'Burned',
}

interface Props {
  slot: Slot
  active: boolean
}

/** A Pokémon in play: its evolution stack, HP, attachments and conditions. */
export default function PokemonInPlay({ slot, active }: Props) {
  const v = useView()
  const hit = useBoard().slot(slot.id)
  const top = slot.stack[slot.stack.length - 1]
  const lower = slot.stack.slice(0, -1)
  const hp = maxHp(v.ctx, slot)
  const left = remainingHp(v.ctx, slot)
  const effects = v.state.markers.filter(m => m.slot === slot.id)
  const conditions = [slot.rotation, slot.poisoned && 'poisoned', slot.burned && 'burned'].filter(Boolean) as string[]
  const name = slotName(v.ctx, slot)
  const abilities = hit.abilities ?? []
  const label = `${name}, ${left} of ${hp} HP${slot.energy.length ? `, ${slot.energy.length} Energy` : ''}${conditions.length ? `, ${conditions.map(c => CONDITION[c]).join(', ')}` : ''}${abilities.map(a => `, ${a.name} ${a.state === 'ready' ? 'ready' : 'used this turn'}`).join('')}`

  const click = hit.onClick
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (click && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      click(e.currentTarget)
    }
  }

  return (
    <div
      className={`${styles.slot} ${active ? styles.active : styles.bench} ${markClasses(hit, marks)} ${click ? styles.clickable : ''}`}
      data-drop={`slot:${slot.id}`}
      data-slot={slot.id}
      data-glow={hit.glow || undefined}
      onClick={click ? e => { e.stopPropagation(); click(e.currentTarget) } : undefined}
      onPointerDown={hit.onPointerDown}
      onKeyDown={onKey}
      role={click ? 'button' : 'group'}
      tabIndex={click ? 0 : undefined}
      aria-label={label}
      aria-pressed={click && (hit.selected || hit.picked) ? true : undefined}
    >
      <div
        className={`${styles.cards} ${slot.rotation ? styles[slot.rotation] : ''}`}
        style={{ '--n': slot.energy.length } as CSSProperties}
      >
        {/* Last attached first in the DOM, so it's drawn furthest back. */}
        {slot.energy.map((uid, i) => (
          <Card key={uid} uid={uid} className={styles.energy} title={v.card(uid).name} style={{ '--depth': i + 1 } as CSSProperties} />
        )).reverse()}
        {lower.map((uid, i) => (
          <Card key={uid} uid={uid} className={styles.under} style={{ '--depth': lower.length - i } as CSSProperties} />
        ))}
        {slot.tools.map(uid => <Card key={uid} uid={uid} className={styles.tool} title={`Tool: ${v.card(uid).name}`} />)}
        <Card uid={top} className={styles.top} title={name} />
      </div>

      <span className={`${styles.hp} ${slot.damage > 0 ? styles.hurt : ''}`} title={`${left} / ${hp} HP`}>
        {left}<small>HP</small>
      </span>
      {slot.damage > 0 && <span className={styles.damage} title={`${slot.damage / 10} damage counters`}>{slot.damage}</span>}

      {(conditions.length > 0 || effects.length > 0) && (
        <div className={styles.tokens}>
          {conditions.map(c => <span key={c} className={`${styles.token} ${styles[`t_${c}`]}`} title={CONDITION[c]}>{CONDITION[c]}</span>)}
          {effects.length > 0 && (
            <span className={styles.effect} title={`Effects: ${[...new Set(effects.map(m => m.kind))].join(', ')}`} aria-label="Has effects" />
          )}
        </div>
      )}

      {abilities.length > 0 && (
        <div className={styles.abilities} aria-hidden>
          {abilities.map(a => (
            <span
              key={a.name}
              className={`${styles.ability} ${a.state === 'ready' ? styles.abilityReady : styles.abilityUsed}`}
              title={a.state === 'ready' ? `${a.name}: ready` : `${a.name}: used this turn`}
            >
              {a.state === 'used' && '✓ '}{a.name}
            </span>
          ))}
        </div>
      )}

      {hit.picked && <span className={styles.check} aria-hidden>✓</span>}
      {hit.badge && <span className={styles.badge}>{hit.badge}</span>}
      {hit.stepper && (
        <div className={styles.stepper} onClick={e => e.stopPropagation()}>
          <button type="button" onClick={hit.stepper.dec} disabled={!hit.stepper.dec} aria-label={`Fewer on ${name}`}>−</button>
          <span>{hit.stepper.value}</span>
          <button type="button" onClick={hit.stepper.inc} disabled={!hit.stepper.inc} aria-label={`More on ${name}`}>+</button>
        </div>
      )}
    </div>
  )
}
