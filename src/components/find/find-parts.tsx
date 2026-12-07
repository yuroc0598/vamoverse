"use client"
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Avatar } from '@/components/avatar'
import { EpTag } from '@/components/emerald/controls'
import { EP, epChip } from '@/components/emerald/styles'
import { Sheet } from '@/components/sheet'
import { cardHref, cardLines, FIND_R4_COPY as C, playerHref, playerLine, type FindCard, type FindPlayer, type FindSide } from '@/lib/find-r4'
import { cn } from '@/lib/utils'

const TAB_ID = (side: FindSide) => `find-tab-${side}`
export const PANEL_ID = 'find-panel'

export function FindTabs({ side, onSide }: { side: FindSide; onSide: (side: FindSide) => void }) {
  const order: FindSide[] = ['sessions', 'players']
  const refs = useRef<Record<FindSide, HTMLButtonElement | null>>({ sessions: null, players: null })
  const move = (to: FindSide) => { onSide(to); refs.current[to]?.focus() }
  const onKey = (e: KeyboardEvent) => {
    const at = order.indexOf(side)
    if (e.key === 'ArrowRight') { e.preventDefault(); move(order[(at + 1) % order.length]) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); move(order[(at + order.length - 1) % order.length]) }
    else if (e.key === 'Home') { e.preventDefault(); move(order[0]) }
    else if (e.key === 'End') { e.preventDefault(); move(order[order.length - 1]) }
  }
  return (
    <div role="tablist" aria-label={C.title} className="grid grid-cols-2 gap-1 rounded-xl border border-white/30 p-0.5" onKeyDown={onKey}>
      {order.map((key) => (
        <button key={key} ref={(el) => { refs.current[key] = el }} type="button" role="tab" id={TAB_ID(key)} aria-selected={side === key} aria-controls={PANEL_ID}
          tabIndex={side === key ? 0 : -1} onClick={() => onSide(key)}
          className={cn(epChip({ surface: 'green', selected: side === key }), 'min-h-11 flex-1 rounded-[9px] text-[0.85rem]')}>
          {key === 'sessions' ? C.sessions : C.players}
        </button>
      ))}
    </div>
  )
}

export function tabLabelledBy(side: FindSide): string { return TAB_ID(side) }

const chipClass = (on: boolean) => cn('min-h-11 rounded-lg border px-[9px] py-1.5 text-[12.5px] font-semibold', on ? 'border-clay-500 bg-[#fff2e9] font-bold text-clay-500' : 'border-[#d5d5d9] bg-white text-foreground')

const greenChip = (on: boolean) => epChip({ surface: 'green', selected: on })

export function Chip({ label, on, onPick, surface }: { label: string; on: boolean; onPick: () => void; surface?: 'green' }) {
  return <button type="button" aria-pressed={on} onClick={onPick} className={surface === 'green' ? greenChip(on) : chipClass(on)}>{label}</button>
}

export function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2.5">
      <div className={cn('w-10 shrink-0 text-[13px] font-semibold', EP.text.onGreenSub)} aria-hidden>{label}</div>
      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">{children}</div>
    </div>
  )
}

export function PickChip({ label, title, on, options, onPick }: { label: string; title: string; on: boolean; options: { label: string; selected: boolean; value: string | null }[]; onPick: (value: string | null) => void }) {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const close = () => { setOpen(false); opener.current?.focus() }
  return (
    <>
      <button ref={opener} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className={greenChip(on)}>{label}</button>
      <Sheet title={title} open={open} onClose={close}>
        <div className="flex flex-col gap-2.5" role="group" aria-label={title}>
          {options.map((o) => (
            <button key={o.label} type="button" aria-pressed={o.selected} autoFocus={o.selected} onClick={() => { onPick(o.value); close() }}
              className={cn('flex min-h-12 w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left text-base text-emerald-pearl-text-on-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
                o.selected ? 'border-emerald-pearl-emerald-green bg-emerald-pearl-pearl-white font-semibold' : 'border-emerald-pearl-jade-mint')}>
              <span aria-hidden className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] text-[13px] font-bold leading-none',
                o.selected ? 'border-emerald-pearl-emerald-green bg-emerald-pearl-emerald-green text-white' : 'border-emerald-pearl-secondary-text-on-white')}>{o.selected ? '✓' : ''}</span>
              <span>{o.label}</span>
            </button>
          ))}
        </div>
      </Sheet>
    </>
  )
}

const rowClass = cn(EP.row, 'flex min-h-[62px] items-start gap-3 py-2.5 text-left')

export function SessionRows({ cards, onLeave }: { cards: readonly FindCard[]; onLeave?: () => void }) {
  return (
    <ul>
      {cards.map((card, i) => {
        const lines = cardLines(card)
        const href = cardHref(card)
        const body = (
          <>
            <Avatar name={card.providerName} photoUrl={card.providerPhotoUrl} size={42} shape="square" className="bg-emerald-pearl-pearl-white text-emerald-pearl-readable" />
            <div className="min-w-0 flex-1">
              <div className={cn('font-bold', EP.text.title)}>{lines.title}{lines.kidsOnly && <>{' '}<EpTag>{C.kidsOnly}</EpTag></>}</div>
              <div className={cn('text-sm font-semibold', EP.text.secondary)}>{lines.type}</div>
              {lines.facts && <div className={cn('text-sm', EP.text.secondary)}>{lines.facts}</div>}
              {lines.extra && <div className={cn('text-sm', EP.text.secondary)}>{lines.extra}</div>}
              {lines.needsOk && <div className={cn('text-sm', EP.text.secondary)}>{lines.needsOk}</div>}
            </div>
            {href && <ChevronRight className={cn('h-4 w-4 shrink-0 self-center', EP.text.secondary)} aria-hidden />}
          </>
        )
        return (
          <li key={`${card.target.kind}:${card.target.id}:${i}`}>
            {href ? <Link href={href} prefetch={false} onClick={onLeave} className={cn(rowClass, 'transition-colors')}>{body}</Link> : <div className={rowClass}>{body}</div>}
          </li>
        )
      })}
    </ul>
  )
}

export function PlayerRows({ players, onLeave }: { players: readonly FindPlayer[]; onLeave?: () => void }) {
  return (
    <ul>
      {players.map((p) => {
        const href = playerHref(p)
        const body = (
          <>
            <Avatar name={p.name} photoUrl={p.photoUrl} size={42} shape="square" />
            <div className="min-w-0 flex-1">
              <div className={cn('truncate font-bold', EP.text.title)}>{p.name}</div>
              <div className={cn('truncate text-sm', EP.text.secondary)}>{playerLine(p)}</div>
            </div>
            {href && <ChevronRight className={cn('mt-3 h-4 w-4 shrink-0', EP.text.secondary)} aria-hidden />}
          </>
        )
        return (
          <li key={p.userId}>
            {href ? <Link href={href} prefetch={false} onClick={onLeave} className={cn(rowClass, 'transition-colors')}>{body}</Link> : <div className={rowClass}>{body}</div>}
          </li>
        )
      })}
    </ul>
  )
}
