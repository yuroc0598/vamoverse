"use client"
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Avatar } from '@/components/avatar'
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
    <div role="tablist" aria-label={C.title} className="flex border-b" onKeyDown={onKey}>
      {order.map((key) => (
        <button key={key} ref={(el) => { refs.current[key] = el }} type="button" role="tab" id={TAB_ID(key)} aria-selected={side === key} aria-controls={PANEL_ID}
          tabIndex={side === key ? 0 : -1} onClick={() => onSide(key)}
          className={cn('flex min-h-11 flex-1 items-center justify-center border-b-2 px-3 text-[0.85rem] font-semibold', side === key ? 'border-clay-500 font-bold text-clay-500' : 'border-transparent text-muted-foreground hover:text-foreground')}>
          {key === 'sessions' ? C.sessions : C.players}
        </button>
      ))}
    </div>
  )
}

export function tabLabelledBy(side: FindSide): string { return TAB_ID(side) }

const chipClass = (on: boolean) => cn('min-h-11 rounded-lg border px-[9px] py-1.5 text-[12.5px] font-semibold', on ? 'border-clay-500 bg-[#fff2e9] font-bold text-clay-500' : 'border-[#d5d5d9] bg-white text-foreground')

export function Chip({ label, on, onPick }: { label: string; on: boolean; onPick: () => void }) {
  return <button type="button" aria-pressed={on} onClick={onPick} className={chipClass(on)}>{label}</button>
}

export function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2.5">
      <div className="w-10 shrink-0 text-[13px] font-semibold text-muted-foreground" aria-hidden>{label}</div>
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
      <button ref={opener} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className={chipClass(on)}>{label}</button>
      <Sheet title={title} open={open} onClose={close}>
        <div className="flex flex-col" role="group" aria-label={title}>
          {options.map((o) => (
            <button key={o.label} type="button" aria-pressed={o.selected} autoFocus={o.selected} onClick={() => { onPick(o.value); close() }}
              className={cn('flex min-h-12 items-center justify-between border-b px-1 text-left text-base last:border-b-0', o.selected && 'font-semibold text-clay-500')}>
              <span>{o.label}</span>
              {o.selected && <span aria-hidden>✓</span>}
            </button>
          ))}
        </div>
      </Sheet>
    </>
  )
}

const rowClass = 'relative flex min-h-[62px] items-start gap-3 px-4 py-2.5 text-left after:pointer-events-none after:absolute after:bottom-0 after:left-4 after:right-0 after:h-px after:bg-border last:after:hidden'

export function SessionRows({ cards, onLeave }: { cards: readonly FindCard[]; onLeave?: () => void }) {
  return (
    <ul className="border-y bg-white">
      {cards.map((card, i) => {
        const lines = cardLines(card)
        const href = cardHref(card)
        const body = (
          <>
            <Avatar name={card.providerName} photoUrl={card.providerPhotoUrl} size={42} shape="square" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{lines.title}{lines.kidsOnly && <>{' '}<span className="rounded px-1.5 py-0.5 align-middle text-[11px] font-semibold" style={{ background: '#efe1fb', color: '#581c87' }}>{C.kidsOnly}</span></>}</div>
              <div className="text-sm font-semibold text-muted-foreground">{lines.type}</div>
              {lines.facts && <div className="text-sm text-muted-foreground">{lines.facts}</div>}
              {lines.extra && <div className="text-sm text-muted-foreground">{lines.extra}</div>}
              {lines.needsOk && <div className="text-sm text-muted-foreground">{lines.needsOk}</div>}
            </div>
          </>
        )
        return (
          <li key={`${card.target.kind}:${card.target.id}:${i}`}>
            {href ? <Link href={href} prefetch={false} onClick={onLeave} className={cn(rowClass, 'transition-colors hover:bg-[#fafafa]')}>{body}</Link> : <div className={rowClass}>{body}</div>}
          </li>
        )
      })}
    </ul>
  )
}

export function PlayerRows({ players, onLeave }: { players: readonly FindPlayer[]; onLeave?: () => void }) {
  return (
    <ul className="border-y bg-white">
      {players.map((p) => {
        const href = playerHref(p)
        const body = (
          <>
            <Avatar name={p.name} photoUrl={p.photoUrl} size={42} shape="square" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">{p.name}</div>
              <div className="truncate text-sm text-muted-foreground">{playerLine(p)}</div>
            </div>
            {href && <ChevronRight className="mt-3 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
          </>
        )
        return (
          <li key={p.userId}>
            {href ? <Link href={href} prefetch={false} onClick={onLeave} className={cn(rowClass, 'transition-colors hover:bg-[#fafafa]')}>{body}</Link> : <div className={rowClass}>{body}</div>}
          </li>
        )
      })}
    </ul>
  )
}
