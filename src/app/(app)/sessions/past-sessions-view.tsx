"use client"
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import Link from 'next/link'
import { FindStartLink } from '@/components/find/find-start-link'
import { FIND_STARTS } from '@/lib/find-start'
import { useRouter } from 'next/navigation'
import { Check, ChevronRight, PiggyBank } from 'lucide-react'
import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { epChip, EP } from '@/components/emerald/styles'
import { buttonVariants } from '@/components/ui/button'
import { TypeFilterMenu, TYPE_GLYPH } from '@/components/calendar-type-menu'
import type { CalendarTypeKey } from '@/lib/calendar-scope'
import { TYPE_FILL, TYPE_TEXT } from '@/lib/calendar-type-color'
import { ME_TABS_COPY, SESSIONS_COPY as C } from '@/lib/format'
import { withFrom } from '@/lib/back'
import { cn } from '@/lib/utils'
import type { HubRow, HubKind } from '@/lib/sessions-hub'

const KIND_TYPES: Record<HubKind, CalendarTypeKey> = { private: 'private', semi_private: 'group', group: 'group', hitting: 'hitting', camp: 'camp', tournament: 'tournament' }
const KIND_GLYPH = { private: TYPE_GLYPH.private, semi_private: TYPE_GLYPH.group, group: TYPE_GLYPH.group, hitting: TYPE_GLYPH.hitting, camp: TYPE_GLYPH.camp, tournament: TYPE_GLYPH.tournament } as const
const KIND_TONE = { private: 'lesson', semi_private: 'group', group: 'group', hitting: 'hitting', camp: 'camp', tournament: 'tournament' } as const

export interface PastSessionsFilters { kid: string; type: CalendarTypeKey; year: string; month: string }

function FilterMenu({ label, allLabel, value, options, onChange }: { label: string; allLabel: string; value: string; options: { key: string; label: string }[]; onChange: (key: string) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([])
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])
  const current = options.find((o) => o.key === value) ?? { key: 'all', label: allLabel }
  const onItemsKey = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const btns = btnRefs.current.filter((b): b is HTMLButtonElement => !!b)
    if (!btns.length) return
    const at = btns.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'ArrowDown' ? (at + 1) % btns.length : e.key === 'ArrowUp' ? (at - 1 + btns.length) % btns.length : e.key === 'Home' ? 0 : btns.length - 1
    btns[next].focus()
  }
  return (
    <div ref={ref} className="relative min-w-0 flex-1 basis-0">
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`${label}: ${current.label}`} onClick={() => setOpen((o) => !o)}
        className={cn(epChip({ surface: 'green', selected: value !== 'all' }), 'min-h-11 w-full max-md:px-2 max-md:text-[13px]')}>
        <span className="min-w-0 flex-1 truncate">{current.label}</span><span aria-hidden> ▾</span>
      </button>
      {open && (
        <div className="absolute left-0 z-30 mt-2 w-48 max-w-[calc(100vw-2rem)]">
          <ul className="overflow-hidden rounded-xl border bg-white shadow-lg" role="menu" aria-label={label} onKeyDown={onItemsKey}>
            {[{ key: 'all', label: allLabel }, ...options].map((o, i) => (
              <li key={o.key}>
                <button ref={(el) => { btnRefs.current[i] = el }} type="button" role="menuitemradio" aria-checked={value === o.key} onClick={() => { onChange(o.key); setOpen(false) }}
                  className={cn('flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm', EP.text.title, value === o.key ? 'font-semibold' : 'hover:bg-emerald-pearl-pearl-white')}>
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {value === o.key && <Check aria-hidden className="h-4 w-4 shrink-0" />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function FlowBadge({ row }: { row: HubRow }) {
  if (!row.flow) return null
  const base = row.flow === 'in' ? 'Income' : 'Expense'
  const label = row.due ? `${C.pendingPayment} · ${base}` : base
  return (
    <span role="img" aria-label={label} title={label}
      className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-[10px]', row.due && 'border border-dashed border-emerald-pearl-secondary-text-on-white')}>
      {row.flow === 'in'
        ? <PiggyBank className="h-5 w-5 text-emerald-pearl-emerald-green" aria-hidden />
        : <span aria-hidden className="text-[18px] leading-none">💸</span>}
    </span>
  )
}

function Row({ row, query }: { row: HubRow; query: string }) {
  const origin = `/sessions${query ? `?${query.slice(1)}` : ''}`
  const href = row.registrationId
    ? withFrom(`/r/${row.registrationId}`, origin)
    : row.side === 'offer' && (row.kind === 'camp' || row.kind === 'tournament')
      ? withFrom(`/events/${row.sessionId}`, origin)
    : row.side === 'offer'
      ? `/sessions/detail?side=offer&session=${row.sessionId}${query}`
      : `/sessions/detail?side=play&session=${row.sessionId}&booking=${row.bookingId}${query}`
  const Glyph = KIND_GLYPH[row.kind]
  const tone = KIND_TONE[row.kind]
  return (
    <li>
      <Link href={href} onClick={() => { try { sessionStorage.setItem('vv-past-scroll', JSON.stringify({ key: window.location.search, y: window.scrollY })) } catch { /* private mode */ } }} className={cn(EP.row, 'flex min-h-[62px] w-full items-center gap-3 px-1 py-2 text-left')}>
        <span aria-hidden className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-full', TYPE_FILL[tone])}>
          <Glyph className={cn('h-5 w-5', TYPE_TEXT[tone])} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[0.95rem] font-semibold', EP.text.title, row.cancelled && 'line-through')}>{row.title}</span>
          <span className={cn('block break-words text-sm', EP.text.secondary)}>{row.sub}</span>
        </span>
        <FlowBadge row={row} />
        <ChevronRight aria-hidden className={cn('h-5 w-5 shrink-0', EP.text.secondary)} />
      </Link>
    </li>
  )
}

export function PastSessionsView({ rows, kids, months, years, initial, fresh, coach }: { rows: HubRow[]; kids: { key: string; label: string }[]; months: { key: string; label: string }[]; years: { key: string; label: string }[]; initial: PastSessionsFilters; fresh: boolean; coach: boolean }) {
  const router = useRouter()
  const [f, setF] = useState<PastSessionsFilters>(initial)
  const set = (patch: Partial<PastSessionsFilters>) => {
    const next = { ...f, ...patch }
    if (patch.year && next.month !== 'all' && !next.month.startsWith(patch.year)) next.month = 'all'
    setF(next)
    const q = new URLSearchParams()
    if (next.kid !== 'all') q.set('kid', next.kid)
    if (next.type !== 'all') q.set('type', next.type)
    if (next.year !== 'all') q.set('year', next.year)
    if (next.month !== 'all') q.set('month', next.month)
    const text = q.toString()
    router.replace(text ? `/sessions?${text}` : '/sessions', { scroll: false })
  }
  const yearMonths = f.year === 'all' ? months : months.filter((m) => m.key.startsWith(f.year))
  const query = ['kid', 'type', 'year', 'month'].map((k) => f[k as keyof PastSessionsFilters] === 'all' ? '' : `&${k}=${encodeURIComponent(f[k as keyof PastSessionsFilters])}`).join('')
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('vv-past-scroll') ?? 'null') as { key: string; y: number } | null
      if (saved && saved.key === window.location.search) window.scrollTo(0, saved.y)
    } catch { /* private mode */ }
  }, [])
  const listed = rows
    .filter((r) => f.type === 'all' || KIND_TYPES[r.kind] === f.type)
    .filter((r) => f.kid === 'all' || r.side === 'offer' || r.kid === f.kid || r.kids.some((k) => k.key === f.kid))
    .filter((r) => f.year === 'all' || r.monthKey.startsWith(f.year))
    .filter((r) => f.month === 'all' || r.monthKey === f.month)
  const groups: { key: string; label: string; rows: HubRow[] }[] = []
  for (const r of listed) {
    const last = groups[groups.length - 1]
    if (last && last.key === r.monthKey) last.rows.push(r)
    else groups.push({ key: r.monthKey, label: r.monthLabel, rows: [r] })
  }
  return (
    <EmeraldPage title={C.title} size="default" titleSize="default" back={<EpBack href="/me" label={ME_TABS_COPY.me} />}
      controls={
        <div className="space-y-2">
          {kids.length > 1 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label={C.allKids}>
              <button type="button" aria-pressed={f.kid === 'all'} onClick={() => set({ kid: 'all' })}
                className={epChip({ surface: 'green', selected: f.kid === 'all' })}>
                {C.all}
              </button>
              {kids.map((k) => (
                <button key={k.key} type="button" aria-pressed={f.kid === k.key}
                  onClick={() => set({ kid: f.kid === k.key ? 'all' : k.key })}
                  className={epChip({ surface: 'green', selected: f.kid === k.key })}>
                  {k.label}
                </button>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <TypeFilterMenu value={f.type} onChange={(type) => set({ type })} />
            <FilterMenu label="Year" allLabel="All years" value={f.year} options={years} onChange={(year) => set({ year })} />
            <FilterMenu label="Month" allLabel="All months" value={f.month} options={yearMonths} onChange={(month) => set({ month })} />
          </div>
        </div>
      }>
      {groups.length ? (
        <div className="space-y-4">
          {groups.map((g) => (
            <section key={g.key} aria-label={g.label}>
              <h2 className={cn('pb-1 text-[0.79rem] font-[670] tracking-[0.008em]', EP.text.title)}>{g.label}</h2>
              <ul>{g.rows.map((r) => <Row key={r.key} row={r} query={query} />)}</ul>
            </section>
          ))}
        </div>
      ) : rows.length === 0 && fresh ? (
        <div className="space-y-3 py-6 text-center">
          <p className={cn('text-sm', EP.text.secondary)}>{C.emptyFresh}</p>
          {coach
            ? <Link href="/me/share" className={buttonVariants({ size: 'sm' })}>{C.shareProfile}</Link>
            : <FindStartLink href={FIND_STARTS.coaches} className={buttonVariants({ size: 'sm' })}>{C.findCoaches}</FindStartLink>}
        </div>
      ) : (
        <p className={cn('py-6 text-center text-sm', EP.text.secondary)}>{C.noMatch}</p>
      )}
    </EmeraldPage>
  )
}
