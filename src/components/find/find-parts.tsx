"use client"
import Link from 'next/link'
import { Check, ChevronDown, ChevronLeft, ChevronRight, SlidersHorizontal, Tent, Trophy, Users } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Avatar } from '@/components/avatar'
import { EpMintChip } from '@/components/emerald/controls'
import { EP, epMintChip, mintTap } from '@/components/emerald/styles'
import { Sheet } from '@/components/sheet'
import { TYPE_FILL, TYPE_TEXT } from '@/lib/calendar-type-color'
import { addCivilDays, cardHref, dateFilterLabel, daySheetHint, FIND_R4_COPY as C, monthGrid, monthLabel, playerHref, playerLine, sessionRow, shortDateLabel, weekendRange, WEEKDAY_SHORT, WHAT_MAIN, WHAT_MAIN_PHONE, WHAT_MAIN_PHONE_KEYS, WHAT_MORE, WHAT_MORE_PHONE, type Child, type FindCard, type FindPlayer, type FindRowIcon, type FindSide, type WhatKey } from '@/lib/find-r4'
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
    <div role="tablist" aria-label={C.title} className="inline-flex items-center gap-1 rounded-xl bg-[#B8DACB] p-1" onKeyDown={onKey}>
      {order.map((key) => (
        <button key={key} ref={(el) => { refs.current[key] = el }} type="button" role="tab" id={TAB_ID(key)} aria-selected={side === key} aria-controls={PANEL_ID}
          tabIndex={side === key ? 0 : -1} onClick={() => onSide(key)}
          className="flex min-h-11 min-w-11 items-center justify-center px-1">
          <span className={cn('flex h-[34px] items-center rounded-full px-3 text-[0.85rem]', side === key ? 'bg-white font-bold text-[#173E2B]' : 'font-semibold text-[#375749]')}>
            {key === 'sessions' ? C.sessions : C.players}
          </span>
        </button>
      ))}
    </div>
  )
}

export function tabLabelledBy(side: FindSide): string { return TAB_ID(side) }

export function sessionFilterCount(sf: { childId: string | null; audience: string | null; meOnly?: boolean; anyLevel: boolean; dateFrom: string | null; time: string | null; max: number | null }): number {
  return (sf.childId !== null || sf.audience !== null || sf.meOnly === true ? 1 : 0) + (!sf.anyLevel ? 1 : 0)
    + (sf.dateFrom !== null ? 1 : 0) + (sf.time !== null ? 1 : 0) + (sf.max !== null ? 1 : 0)
}

export function playerFilterCount(pf: { level: string | null; area: string | null }): number {
  return (pf.level !== null ? 1 : 0) + (pf.area !== null ? 1 : 0)
}

export function FiltersToggle({ open, count, onToggle }: { open: boolean; count: number; onToggle: () => void }) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className={cn(mintTap, 'shrink-0')}>
      <span className={epMintChip({ selected: open })}>
        <SlidersHorizontal className="h-4 w-4" aria-hidden />
        {open ? C.done : count > 0 ? C.filtersActive.replace('{n}', String(count)) : C.filters}
      </span>
    </button>
  )
}

export function Chip({ label, on, onPick }: { label: ReactNode; on: boolean; onPick: () => void }) {
  return <EpMintChip label={label} selected={on} onPick={onPick} />
}

export function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2.5">
      <div className="w-10 shrink-0 text-[13px] font-semibold text-[#61686B]" aria-hidden>{label}</div>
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
      <button ref={opener} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className={mintTap}>
        <span className={epMintChip({ selected: on })}>{label}</span>
      </button>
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

const ROW_ICON: Record<FindRowIcon, typeof Users> = { group: Users, camp: Tent, tournament: Trophy }

const ROW_FILL: Record<FindRowIcon, string> = { group: TYPE_FILL.group, camp: TYPE_FILL.camp, tournament: TYPE_FILL.tournament }

const ROW_TEXT: Record<FindRowIcon, string> = { group: TYPE_TEXT.group, camp: TYPE_TEXT.camp, tournament: TYPE_TEXT.tournament }

function RowIcon({ icon }: { icon: FindRowIcon }) {
  const Glyph = ROW_ICON[icon]
  return (
    <span aria-hidden className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', ROW_FILL[icon], ROW_TEXT[icon])}>
      <Glyph className="h-4 w-4" />
    </span>
  )
}

const rowClass = 'flex min-h-[62px] items-start gap-3 py-2.5 text-left transition-colors hover:bg-emerald-pearl-pearl-white focus-visible:bg-emerald-pearl-pearl-white'

const rowDivider = cn('border-b last:border-b-0', EP.hairline)

export function SessionRows({ cards, childIds = [], forPlayerId = null, onLeave }: { cards: readonly FindCard[]; childIds?: readonly string[]; forPlayerId?: string | null; onLeave?: () => void }) {
  return (
    <ul>
      {cards.map((card, i) => {
        const row = sessionRow(card, childIds)
        const href = cardHref(card, forPlayerId)
        const body = (
          <>
            <div className="w-[62px] shrink-0" aria-hidden>
              {row.timeStart && <div className={cn('text-[13px] font-bold tabular-nums', EP.text.title)}>{row.timeStart}</div>}
              {row.timeEnd && <div className="text-[13px] tabular-nums text-[#61686B]">{row.timeEnd}</div>}
            </div>
            {row.icon ? <RowIcon icon={row.icon} /> : <Avatar name={card.providerName} photoUrl={card.providerPhotoUrl} size={32} shape="round" className="bg-emerald-pearl-pearl-white text-emerald-pearl-readable" />}
            <div className="min-w-0 flex-1">
              <div className={cn('text-[13px] font-bold', EP.text.title)}>{row.title}</div>
              {row.lines.map((line) => <div key={line} className="text-[13px] text-[#61686B]">{line}</div>)}
            </div>
            <div className="max-w-[124px] shrink-0 text-balance text-right text-[13px] font-[650] text-[#61686B]">{row.status}</div>
          </>
        )
        return (
          <li key={`${card.target.kind}:${card.target.id}:${i}`} className={rowDivider}>
            {href ? <Link href={href} prefetch={false} onClick={onLeave} className={rowClass}>{body}</Link> : <div className={rowClass}>{body}</div>}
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
            <Avatar name={p.name} photoUrl={p.photoUrl} size={32} shape="round" className="bg-emerald-pearl-pearl-white text-emerald-pearl-readable" />
            <div className="min-w-0 flex-1">
              <div className={cn('truncate font-bold', EP.text.title)}>{p.name}</div>
              <div className={cn('truncate text-sm', EP.text.secondary)}>{playerLine(p)}</div>
            </div>
            {href && <ChevronRight className={cn('mt-3 h-4 w-4 shrink-0', EP.text.secondary)} aria-hidden />}
          </>
        )
        return (
          <li key={p.userId} className={rowDivider}>
            {href ? <Link href={href} prefetch={false} onClick={onLeave} className={rowClass}>{body}</Link> : <div className={rowClass}>{body}</div>}
          </li>
        )
      })}
    </ul>
  )
}

export function DayChip({ from, to, today, onPick }: { from: string | null; to: string | null; today: string; onPick: (from: string | null, to: string | null) => void }) {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const close = () => { setOpen(false); opener.current?.focus() }
  return (
    <>
      <button ref={opener} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className={mintTap}>
        <span className={epMintChip({ selected: from !== null })}>{dateFilterLabel(from, to)}</span>
      </button>
      <Sheet title={C.day} open={open} onClose={close}>
        {open && <DaySheetBody from={from} to={to} today={today} onPick={(f, t) => { onPick(f, t); close() }} />}
      </Sheet>
    </>
  )
}

function monthOf(civil: string): { y: number; m: number } {
  const [y, m] = civil.split('-').map(Number)
  return { y, m: m - 1 }
}

function DaySheetBody({ from, to, today, onPick }: { from: string | null; to: string | null; today: string; onPick: (from: string | null, to: string | null) => void }) {
  const [pending, setPending] = useState<{ from: string; to: string } | null>(() => (from && to ? { from, to } : null))
  const [view, setView] = useState(() => monthOf(from ?? today))
  const shift = (n: number) => setView((v) => ({ y: v.m + n < 0 ? v.y - 1 : v.m + n > 11 ? v.y + 1 : v.y, m: (v.m + n + 12) % 12 }))
  const tapDay = (d: string) => {
    if (d < today) return
    setPending((p) => {
      if (!p || d < p.from || p.to !== p.from) return { from: d, to: d }
      if (d === p.from) return p
      return { from: p.from, to: d }
    })
  }
  const quickToday = () => setPending({ from: today, to: today })
  const quickTomorrow = () => { const t = addCivilDays(today, 1); if (t) setPending({ from: t, to: t }) }
  const quickWeekend = () => { const w = weekendRange(today); if (w) setPending(w) }
  const cells = monthGrid(view.y, view.m)
  const hint = daySheetHint(pending)
  const tomorrow = addCivilDays(today, 1)
  const weekend = weekendRange(today)
  const quick = (label: string, selected: boolean, onClick: () => void) => (
    <button key={label} type="button" aria-pressed={selected} onClick={onClick}
      className={cn('flex h-[42px] items-center justify-center whitespace-nowrap rounded-lg border px-2 text-sm font-bold',
        selected ? 'border-transparent bg-[#456E59] text-white' : 'border-[#E3E8E6] text-[#1D2124]')}>
      {label}
    </button>
  )
  return (
    <div className="space-y-4">
      <div className="flex gap-1.5" role="group" aria-label={C.day}>
        {quick(C.anyDay, pending === null, () => onPick(null, null))}
        {quick(C.dayToday, pending?.from === today && pending?.to === today, quickToday)}
        {quick(C.dayTomorrow, pending?.from === tomorrow && pending?.to === tomorrow, quickTomorrow)}
        {quick(C.dayWeekend, Boolean(pending && weekend && pending.from === weekend.from && pending.to === weekend.to), quickWeekend)}
      </div>
      <div>
        <div className="flex items-center justify-between">
          <button type="button" aria-label="Previous month" onClick={() => shift(-1)} className="flex h-11 w-11 items-center justify-center text-emerald-pearl-text-on-white"><ChevronLeft className="h-5 w-5" aria-hidden /></button>
          <p className="text-[17px] font-bold text-[#1D2124]" aria-live="polite">{monthLabel(view.y, view.m)}</p>
          <button type="button" aria-label="Next month" onClick={() => shift(1)} className="flex h-11 w-11 items-center justify-center text-emerald-pearl-text-on-white"><ChevronRight className="h-5 w-5" aria-hidden /></button>
        </div>
        <div className="grid grid-cols-7 gap-y-1" role="grid" aria-label={monthLabel(view.y, view.m)}>
          {WEEKDAY_SHORT.map((w) => <span key={w} className="py-1 text-center text-[13px] font-medium text-[#61686B]" aria-hidden>{w}</span>)}
          {cells.map(({ d, outside }) => {
            const past = d < today
            const off = past || outside
            const isEnd = !off && pending !== null && (d === pending.from || d === pending.to)
            const inside = !off && pending !== null && d > pending.from && d < pending.to
            return (
              <button key={d} type="button" aria-pressed={isEnd} aria-label={shortDateLabel(d) ?? d} disabled={off} onClick={() => tapDay(d)}
                className={cn('mx-auto flex h-[34px] w-[46px] items-center justify-center rounded-lg text-[15px]',
                  off ? 'text-[#B9BFC2]' : isEnd ? 'bg-[#456E59] font-semibold text-white' : inside ? 'bg-[#E8F0EB] text-[#1D2124]' : 'text-[#1D2124]',
                  d === today && !isEnd && !off && 'ring-1 ring-[#456E59]')}>
                {Number(d.slice(8))}
              </button>
            )
          })}
        </div>
      </div>
      <p className="text-[13px] text-[#646B6F]" aria-live="polite">{hint}</p>
      <button type="button" disabled={pending === null} onClick={() => pending && onPick(pending.from, pending.to)}
        className="flex h-12 w-full items-center justify-center rounded-xl bg-[#456E59] text-[16px] font-semibold text-white disabled:opacity-40">
        {C.applyDates}
      </button>
    </div>
  )
}

export function MoreMenu<T extends string>({ options, value, onPick, initialOpen, className }: { options: readonly { key: T; label: string }[]; value: T | null; onPick: (key: T) => void; initialOpen?: boolean; className?: string }) {
  const [open, setOpen] = useState(initialOpen ?? false)
  const box = useRef<HTMLDivElement | null>(null)
  const selected = options.some((o) => o.key === value)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div ref={box} className={cn('relative', className)}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={mintTap}>
        <span className={epMintChip({ selected })}>
          {C.more}
          <ChevronDown className={cn('h-4 w-4', open && 'rotate-180')} aria-hidden />
        </span>
      </button>
      {open && (
        <div role="menu" aria-label={C.more} className={cn(EP.menu.panel, 'absolute left-0 top-full mt-1')}>
          {options.map((o) => (
            <button key={o.key} type="button" role="menuitemradio" aria-checked={value === o.key} onClick={() => { onPick(o.key); setOpen(false) }} className={cn(EP.menu.item, 'w-full')}>
              <span className="min-w-0 flex-1 text-left">{o.label}</span>
              {value === o.key && <Check className="h-4 w-4 shrink-0" aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function WhatChips({ value, onPick }: { value: WhatKey; onPick: (key: WhatKey) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={C.what}>
      {WHAT_MAIN_PHONE.map((o) => <Chip key={o.key} label={o.label} on={value === o.key} onPick={() => onPick(o.key)} />)}
      <span className="hidden md:contents">
        {WHAT_MAIN.filter((o) => !WHAT_MAIN_PHONE_KEYS.includes(o.key)).map((o) => <Chip key={o.key} label={o.label} on={value === o.key} onPick={() => onPick(o.key)} />)}
      </span>
      <MoreMenu options={WHAT_MORE_PHONE} value={value} onPick={onPick} className="md:hidden" />
      <MoreMenu options={WHAT_MORE} value={value} onPick={onPick} className="hidden md:block" />
    </div>
  )
}

export function WhoRow({ kids, meOnly, childId, onMe, onChild }: { kids: readonly Child[]; meOnly: boolean; childId: string | null; onMe: () => void; onChild: (id: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={C.for}>
      <span className={cn('text-[13px] font-bold', EP.text.title)}>{C.who}</span>
      <button type="button" aria-pressed={meOnly} onClick={onMe} className="flex min-h-11 items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#254A38]">
        {meOnly
          ? <span className={epMintChip({ selected: true })}>{C.me}</span>
          : <span className="text-[13px] font-medium text-emerald-pearl-text-on-white">{C.me}</span>}
      </button>
      {kids.map((c) => {
        const on = !meOnly && childId === c.id
        return (
          <button key={c.id} type="button" aria-pressed={on} onClick={() => onChild(c.id)} className="flex min-h-11 items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#254A38]">
            {on
              ? <span className={cn(epMintChip({ selected: true }), 'gap-2 pl-2')}><Avatar name={c.name} photoUrl={c.photoUrl} size={20} shape="round" />{c.name}</span>
              : <span className="inline-flex items-center gap-1.5"><Avatar name={c.name} photoUrl={c.photoUrl} size={20} shape="round" /><span className="text-[13px] font-medium text-emerald-pearl-text-on-white">{c.name}</span></span>}
          </button>
        )
      })}
    </div>
  )
}
