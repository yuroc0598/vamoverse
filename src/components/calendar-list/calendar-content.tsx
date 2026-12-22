'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { call } from '@/lib/client/api'
import { Avatar } from '@/components/avatar'
import { useRef, useState, type ReactNode } from 'react'
import { EmeraldPage } from '@/components/emerald/page'
import { EP, epButton, epChip } from '@/components/emerald/styles'
import { EmptyState } from '@/components/page'
import { DayGrid } from '@/components/calendar-grid/day-grid'
import { ScrollToNow } from '@/components/calendar-day/scroll-to-now'
import { visibleRange } from '@/lib/calendar-grid/model'
import { LOOK } from '@/components/calendar-grid/look'
import { DayStrip, Nav } from '@/components/calendar-day/date-nav'
import { CollapseSecondary } from '@/components/calendar-day/collapse-controls'
import { TypeFilterMenu } from '@/components/calendar-type-menu'
import { agendaTitle, buildAgenda, isDashed } from '@/lib/calendar-agenda'
import { dayModelOf, weekDatesOf, weekRangeOf } from '@/lib/calendar-days'
import { gutterFor, lineTop } from '@/lib/calendar-grid/geometry'
import { hourLines } from '@/lib/calendar-grid/frame'
import { CALENDAR_LIST_COPY, COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { coachSeatsLabel, seatsLabel, formatMoney } from '@/lib/format'
import { monthModel, nextMonth, prevMonth } from '@/lib/calendar-month'
import { heldChip, holdChip, inScope, selectedKey, typeMatch, type CalendarScope, type CalendarTypeKey, type ScopeItem } from '@/lib/calendar-scope'
import { TYPE_BAR, TYPE_DOT, TYPE_EDGE, TYPE_FILL, TYPE_HOVER } from '@/lib/calendar-type-color'
import { todayOffScreen } from '@/lib/calendar-today'
import { calendarHref, inCalendarRange } from '@/lib/calendar-view'
import { addDays, formatTime } from '@/lib/time'
import { cn } from '@/lib/utils'

const clock = (at: string, zone: string) => formatTime(at, zone).replace(':00 ', ' ')
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export type CalendarMode = 'list' | 'day' | 'week' | 'month'

export interface CalendarFrame {
  actions?: ReactNode
  tabs: ReactNode
  above?: ReactNode
}

const PILL = cn(epChip({ surface: 'sheet', selected: false }), 'min-h-0 rounded-lg px-[7px] py-0.5 text-[11px]')

export const tonedBlock = (item: ScopeItem) => (isDashed(item) ? EP.pendingBlock : EP.block)

export function CalendarContent({ scope, mode, zone, date, hideToday = false, frame, after, nowMin = null, weekNowMin = null, laterHref = null }: { scope: CalendarScope; mode: CalendarMode; zone: string; date: string; hideToday?: boolean; frame: CalendarFrame; after?: ReactNode; nowMin?: number | null; weekNowMin?: number | null; laterHref?: string | null }) {
  const [picked, setPicked] = useState<{ signature: string; key: string } | null>(() => { const key = heldChip(scope.signature); return key ? { signature: scope.signature, key } : null })
  const selected = selectedKey(scope.chips, picked && picked.signature === scope.signature ? picked.key : null)
  const [type, setType] = useState<CalendarTypeKey>('all')
  const items = inScope(scope.items, selected)
  const shown = mode === 'list' ? items.filter((i) => typeMatch(i, type)) : items
  const typeButton = mode === 'list' && <TypeFilterMenu value={type} onChange={setType} />
  const chips = (scope.chips.length > 1 || mode === 'list') && (
    <div className="flex flex-wrap gap-2 max-md:gap-1.5" role="group" aria-label="Show">
      {scope.chips.length > 1 && scope.chips.map((c) => (
        <button key={c.key} type="button" aria-pressed={selected === c.key} onClick={() => { holdChip(scope.signature, c.key); setPicked({ signature: scope.signature, key: c.key }) }} className={epChip({ surface: 'green', selected: selected === c.key })}>
          {c.key !== 'all' && c.photoUrl != null ? <span className="flex items-center gap-1.5"><Avatar name={c.label} photoUrl={c.photoUrl} size={20} />{c.label}</span> : c.label}
        </button>
      ))}
      {typeButton}
    </div>
  )
  const nav = mode === 'day' ? <DayNav scope={scope} items={items} date={date} hideToday={hideToday} />
    : mode === 'week' ? <WeekNav scope={scope} date={date} hideToday={hideToday} />
      : mode === 'month' ? <MonthNav scope={scope} date={date} hideToday={hideToday} /> : null
  return (
    <EmeraldPage title="Calendar" size="calendar" actions={frame.actions} controls={<><CollapseSecondary>{frame.tabs}{chips}</CollapseSecondary>{nav}</>}>
      <div className="space-y-4">
        {frame.above}
        {mode === 'list' && <Agenda scope={scope} items={shown} zone={zone} />}
        {mode === 'list' && laterHref && (
          <Link href={laterHref} data-log="calendar.showLater" className={cn(EP.row, 'flex min-h-11 w-full items-center justify-center py-2.5 text-sm font-semibold', EP.text.title)}>
            {CALENDAR_LIST_COPY.showLater}
          </Link>
        )}
        {mode === 'day' && <Day scope={scope} items={items} zone={zone} date={date} nowMin={nowMin} />}
        {mode === 'week' && <Week scope={scope} items={items} zone={zone} date={date} weekNowMin={weekNowMin} />}
        {mode === 'month' && <Month scope={scope} items={items} date={date} zone={zone} />}
        {after}
      </div>
    </EmeraldPage>
  )
}

function Agenda({ scope, items, zone }: { scope: CalendarScope; items: ScopeItem[]; zone: string }) {
  if (scope.empty) return <EmptyState title={scope.empty.text} action={{ href: scope.empty.action.path, label: scope.empty.action.label }} />
  const days = buildAgenda(items, scope.today)
  return (
    <div className="space-y-4">
      {days.map((d) => (
        <section key={d.date} aria-label={d.title} id={d.date === scope.today ? 'today' : undefined}>
          <h2 className={cn('pb-1 text-[0.79rem] font-[670] tracking-[0.008em]', EP.text.title)}>{d.title}</h2>
          {d.emptyToday ? <p className={cn('text-sm', EP.text.secondary)}>{CALENDAR_LIST_COPY.nothingToday}</p>
            : <div>{d.items.map((i) => <AgendaRow key={i.id} item={i} zone={zone} />)}</div>}
        </section>
      ))}
    </div>
  )
}

// Locked §12: the who avatar is 20pt inline (6pt gap to the name), up to 3
// overlapping 20pt faces + '+N'; initials fall back on #E8EFEB / #4F7463.
const WHO_TONE = 'bg-[#E8EFEB] text-[#4F7463]'
// 74-6: coach-scope rows naming a student get an initials disc (never a
// photo: photo URLs stay privacy-gated); occupancy/count rows stay slot-free.
// The count shapes are GENERATED from the same builders that produce them —
// never hand-copied display copy — so copy tweaks can't desync the set.
const COUNT_WHO: Set<string> = (() => {
  const out = new Set<string>()
  out.add(COACH_CALENDAR_COPY.noOneBooked)
  for (let c = 0; c <= 40; c++) {
    out.add(`${c} signed up`)
    for (let t = 0; t <= 40; t++) out.add(`${t} of ${c}`)
    for (let t = 0; t <= c; t++) {
      out.add(seatsLabel(t, c))
      for (let w = 0; w <= 3; w++) {
        out.add(seatsLabel(t, c, w))
        for (let i = 0; i <= t; i++) out.add(coachSeatsLabel(t, c, w, i))
      }
    }
  }
  return out
})()
// Structural person rule: the who slot renders only for a positively named
// person — a gated face (photoUrl/whoPhotos) or a family-scope row (me/kid).
// Coach-scope (teach) rows are session slots/occupancy and never name a
// person, so unknown text defaults to NO avatar and no initials.
function WhoFaces({ name, photoUrl, whoPhotos, whoTotal }: { name: string; photoUrl?: string | null; whoPhotos?: string[] | null; whoTotal?: number | null }) {
  const mates = (whoPhotos ?? []).filter((p) => p != null && p !== photoUrl)
  const faces = [photoUrl, ...mates].filter((p): p is string => p != null).slice(0, 3)
  const extra = (whoTotal ?? mates.length) - mates.slice(0, 3).length
  if (faces.length === 0) return <Avatar name={name} photoUrl={null} size={20} className={WHO_TONE} />
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center">
      {faces.map((p, i) => (
        <span key={i} className={i > 0 ? '-ml-1.5 rounded-full ring-2 ring-white' : ''}>
          <Avatar name={name} photoUrl={p} size={20} className={WHO_TONE} />
        </span>
      ))}
      {extra > 0 && <span className="-ml-1.5 grid h-5 w-5 place-items-center rounded-full bg-emerald-pearl-pearl-white text-[10px] font-semibold text-emerald-pearl-readable ring-2 ring-white">+{extra}</span>}
    </span>
  )
}

function InviteRowActions({ bookingId }: { bookingId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const act = async (fn: () => Promise<unknown>, after: (r: unknown) => void) => {
    setBusy(true)
    try {
      after(await fn())
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }
  const accept = () => act(
    () => call('bookings.acceptInvite', { bookingId, token: null, allInSeries: false }),
    (r) => {
      const url = (r as { checkoutUrl?: string | null })?.checkoutUrl
      if (url) window.location.assign(url)
      else router.refresh()
    },
  )
  const decline = () => act(
    () => call('bookings.declineInvite', { bookingId, token: null, allInSeries: false }),
    () => router.refresh(),
  )
  return (
    <div className="flex gap-2 pb-2.5">
      <button type="button" disabled={busy} onClick={accept} data-log="calendar.inviteAccept" className={cn(epButton({ surface: 'sheet', variant: 'primary' }), 'min-h-11 flex-1')}>{CALENDAR_LIST_COPY.accept}</button>
      <button type="button" disabled={busy} onClick={decline} data-log="calendar.inviteDecline" className={cn(epButton({ surface: 'sheet', variant: 'secondary' }), 'min-h-11 flex-1')}>{CALENDAR_LIST_COPY.decline}</button>
    </div>
  )
}

function AgendaRow({ item, zone }: { item: ScopeItem; zone: string }) {
  const dashed = isDashed(item)
  const cancelled = item.status?.key === 'cancelled'
  // Pinned one-lesson invite card: an unaccepted invite shows its own
  // Accept/Decline (Accept leads to Pay when priced) and no pre-Accept
  // pay pill; needs a booking to act on.
  const invite = item.status?.key === 'invited' && item.bookingId != null && !cancelled
  const priced = (item.priceCents ?? 0) > 0
  const inner = (<>
    <span aria-hidden className={cn('my-2 w-1 shrink-0 self-stretch rounded-[2px]', TYPE_BAR[item.kind])} />
          <div className={cn('w-[62px] flex-none text-xs tabular-nums', EP.text.secondary)}>
            <b className={cn('block text-[0.82rem]', EP.text.title)}>{clock(item.startsAt, zone)}</b>
            {clock(item.endsAt, zone)}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-start gap-1.5">
              <b className={cn('flex-1 text-sm font-semibold', EP.text.title)}>{item.title}</b>
              {item.pay && !invite && <span className={cn('self-start whitespace-nowrap', PILL)}>{item.pay.label}</span>}
              {invite && priced && <span className={cn('self-start whitespace-nowrap text-[13px] font-semibold', EP.text.title)}>{formatMoney(item.priceCents!)}</span>}
            </div>
            {(item.place || item.who) && (
              <small className={cn('text-xs', EP.text.secondary)}>
                {item.place}{item.place && item.who ? ' · ' : null}
                {item.who && (() => {
                  const family = item.whose.key !== 'teach'
                  const faces = item.photoUrl != null || (item.whoPhotos?.length ?? 0) > 0
                  // Family rows: gated faces or initials. Coach rows: initials disc
                  // only when the who names a student (never a photo); count shapes
                  // stay slot-free.
                  const teachNamed = !family && !COUNT_WHO.has(item.who!)
                  return (
                    <span className="inline-flex items-center gap-1.5 align-middle">
                      {(family || teachNamed) && (family && faces
                        ? <WhoFaces name={item.who!} photoUrl={item.photoUrl} whoPhotos={item.whoPhotos} whoTotal={item.whoTotal} />
                        : <Avatar name={item.who!} photoUrl={null} size={20} className={WHO_TONE} />)}{item.who}
                    </span>
                  )
                })()}
              </small>
            )}
            {item.zoneNote && <small className={cn('text-xs', EP.text.secondary)}>{item.zoneNote}</small>}
            {item.status && <div className={cn('text-xs font-medium', EP.text.title)}>{item.status.label}</div>}
            {item.clash && <div className={cn('text-xs font-semibold', EP.text.title)}>{item.clash}</div>}
          </div>
  </>)
  if (!invite) return (
    <Link href={item.path} className={cn('flex w-full items-start gap-2.5 py-2.5 tabular-nums', !dashed && !cancelled && TYPE_FILL[item.kind], TYPE_HOVER[item.kind], dashed ? cn('my-1 px-3', EP.pendingBlock) : cn(EP.row, 'last:border-b'), cancelled && 'line-through')}>
      {inner}
    </Link>
  )
  return (
    <div className={cn('my-1 px-3', EP.pendingBlock)}>
      <Link href={item.path} className="flex w-full items-start gap-2.5 py-2.5 tabular-nums" aria-label={item.title}>
        {inner}
      </Link>
      <InviteRowActions bookingId={item.bookingId!} />
    </div>
  )
}


function MonthNav({ scope, date, hideToday }: { scope: CalendarScope; date: string; hideToday: boolean }) {
  const model = monthModel(date, scope.today, [])
  const prev = prevMonth(date)
  const next = nextMonth(date)
  return (
    <Nav title={model.title} prev={inCalendarRange(prev, scope.today) ? calendarHref({ view: 'month', date: prev }) : null} next={inCalendarRange(next, scope.today) ? calendarHref({ view: 'month', date: next }) : null}
      today={!hideToday && todayOffScreen('month', date, scope.today) ? calendarHref({ view: 'month', date: scope.today }) : null} />
  )
}

function MonthDetails({ scope, items, date, zone, onBack }: { scope: CalendarScope; items: ScopeItem[]; date: string; zone: string; onBack: () => void }) {
  const rows = items.filter((i) => i.date === date && i.status?.key !== 'cancelled')
  return (
    <div className={cn('mt-3 rounded-2xl p-3', EP.block)}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className={cn('text-sm font-bold', EP.text.title)}>{agendaTitle(date, scope.today)}</h2>
        <button type="button" onClick={onBack} className={cn(epChip({ surface: 'green', selected: false }), 'min-h-11 px-3 text-sm')}>{CALENDAR_LIST_COPY.backToMonth}</button>
      </div>
      {rows.length ? <div>{rows.map((i) => <AgendaRow key={i.id} item={i} zone={zone} />)}</div>
        : <p className={cn('text-sm', EP.text.secondary)}>{CALENDAR_LIST_COPY.nothingOnDay}</p>}
    </div>
  )
}

function Month({ scope, items, date, zone }: { scope: CalendarScope; items: ScopeItem[]; date: string; zone: string }) {
  const model = monthModel(date, scope.today, items)
  const [open, setOpen] = useState<string | null>(null)
  return (
    <>
      <div className="grid grid-cols-7 gap-0.5 text-center" role="grid" aria-label={model.title}>
        {WEEKDAYS.map((w) => <div key={w} role="columnheader" className={cn('py-1 text-[11px] font-semibold', EP.text.secondary)}>{w}</div>)}
        {model.weeks.flat().map((cell, i) => cell === null
          ? <div key={`blank-${i}`} role="gridcell" aria-hidden />
          : (
            <button key={cell.date} type="button" role="gridcell" data-date={cell.date} onClick={() => setOpen(cell.date)}
              aria-label={`${cell.date}${cell.items ? `, ${cell.items} ${cell.items === 1 ? 'item' : 'items'}` : ''}`} aria-current={cell.isToday ? 'date' : undefined} aria-pressed={open === cell.date}
              className={cn('flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-1 rounded-lg text-[13px]', EP.text.title, cell.isToday ? EP.cellSelected : LOOK.hover)}>
              {cell.day}
              <span className="flex h-1.5 gap-0.5" aria-hidden>
                {cell.marks.map((m) => <i key={m} className={cn(TYPE_DOT[m])} />)}
              </span>
            </button>
          ))}
      </div>
      {open && <MonthDetails scope={scope} items={items} date={open} zone={zone} onBack={() => setOpen(null)} />}
    </>
  )
}

const shortDay = (date: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${date}T00:00:00Z`))

function DayNav({ scope, items, date, hideToday }: { scope: CalendarScope; items: ScopeItem[]; date: string; hideToday: boolean }) {
  const hop = (to: string) => (inCalendarRange(to, scope.today) ? calendarHref({ view: 'day', date: to }) : null)
  const marked = new Set(items.filter((x) => x.status?.key !== 'cancelled').map((x) => x.date))
  return (
    <div className="space-y-2">
      <DayStrip date={date} today={scope.today} marked={marked} />
      <Nav title={agendaTitle(date, scope.today)} prev={hop(addDays(date, -1))} next={hop(addDays(date, 1))} tabular
        today={!hideToday && todayOffScreen('day', date, scope.today) ? calendarHref({ view: 'day', date: scope.today, now: '1' }) : null} />
    </div>
  )
}

function Day({ scope, items, zone, date, nowMin = null }: { scope: CalendarScope; items: ScopeItem[]; zone: string; date: string; nowMin?: number | null }) {
  const dayItems = items.filter((i) => i.date === date)
  const model = dayModelOf(date, zone, dayItems)
  const live = dayItems.filter((i) => i.status?.key !== 'cancelled')
  return scope.empty ? <EmptyState title={scope.empty.text} action={{ href: scope.empty.action.path, label: scope.empty.action.label }} />
    : !live.length ? <p className={cn('text-sm', EP.text.secondary)}>{CALENDAR_LIST_COPY.nothingOnDay}</p>
      : model.status === 'ok' ? <><DayGrid model={model} toneOf={toneOf(dayItems)} />{nowMin != null && date === scope.today && <ScrollToNow date={date} nowMin={nowMin} {...visibleRange(model.frame, [...model.items.filter((i) => !i.cancelled), ...model.busy.filter((i) => !i.cancelled), ...model.availability.spans])} />}</>
        : <div>{dayItems.map((i) => <AgendaRow key={i.id} item={i} zone={zone} />)}</div>
}

function toneOf(items: ScopeItem[]): (item: { id: string }) => string | null {
  const byId = new Map(items.map((i) => [i.id, i]))
  return (item) => {
    const source = byId.get(item.id)
    if (!source) return null
    if (isDashed(source)) return cn(EP.pendingBlock, TYPE_EDGE[source.kind])
    if (source.status?.key === 'cancelled') return cn(EP.block, TYPE_EDGE[source.kind])
    return cn(TYPE_FILL[source.kind], TYPE_EDGE[source.kind])
  }
}

function WeekNav({ scope, date, hideToday }: { scope: CalendarScope; date: string; hideToday: boolean }) {
  const dates = weekDatesOf(date)
  const hop = (to: string) => (inCalendarRange(to, scope.today) ? calendarHref({ view: 'week', date: to }) : null)
  return (
    <Nav title={`${shortDay(dates[0])} – ${shortDay(dates[6])}`} prev={hop(addDays(date, -7))} next={hop(addDays(date, 7))} tabular
      today={!hideToday && todayOffScreen('week', date, scope.today) ? calendarHref({ view: 'week', date: scope.today }) : null} />
  )
}

function Week({ scope, items, zone, date, weekNowMin = null }: { scope: CalendarScope; items: ScopeItem[]; zone: string; date: string; weekNowMin?: number | null }) {
  const router = useRouter()
  const touch = useRef<{ x: number; y: number } | null>(null)
  const dates = weekDatesOf(date)
  const models = dates.map((d) => dayModelOf(d, zone, items.filter((i) => i.date === d)))
  const range = weekRangeOf(models)
  const anchor = models.find((m) => m.status === 'ok' && m.frame.lengthMin === 24 * 60)
  const lines = anchor && range ? hourLines(anchor.frame, range.fromMin, range.toMin) : []
  const gutter = gutterFor(lines.map((l) => l.label))
  const tone = toneOf(items)
  const anyLive = items.some((i) => dates.includes(i.date) && i.status?.key !== 'cancelled')
  return (
    <div className="space-y-3">
      {scope.empty && <EmptyState title={scope.empty.text} action={{ href: scope.empty.action.path, label: scope.empty.action.label }} />}
      <div className={cn('flex overflow-hidden rounded-[7px] border', EP.hairline)} role="group" aria-label={`${shortDay(dates[0])} – ${shortDay(dates[6])}`}
        onTouchStart={(e) => { const t = e.touches[0]; touch.current = t ? { x: t.clientX, y: t.clientY } : null }}
        onTouchEnd={(e) => {
          const start = touch.current
          touch.current = null
          if (!start) return
          const t = e.changedTouches[0]
          if (!t) return
          const dx = t.clientX - start.x
          const dy = t.clientY - start.y
          if (Math.abs(dx) <= 35 || Math.abs(dx) <= Math.abs(dy)) return
          const to = addDays(date, dx < 0 ? 7 : -7)
          if (inCalendarRange(to, scope.today)) router.push(calendarHref({ view: 'week', date: to }))
        }}>
        {range && lines.length > 0 && (
          <div className="shrink-0" style={{ width: gutter }} aria-hidden="true">
            <div className="h-11" />
            <div className="relative" style={{ height: lineTop(range.fromMin, range.toMin) }}>
              {lines.map((line) => line.label && <div key={line.key} className={cn('absolute left-0 text-[10px] leading-tight', EP.text.secondary)} style={{ top: lineTop(range.fromMin, line.atMin) + 2 }}>{line.label}</div>)}
            </div>
          </div>
        )}
        <div className="grid min-w-0 flex-1 grid-cols-7">
          {dates.map((d, i) => (
            <section key={d} className={cn('min-w-0 px-px', d === scope.today && cn('rounded-lg', EP.block))} aria-label={agendaTitle(d, scope.today)}>
              <Link href={calendarHref({ view: 'day', date: d })} data-date={d} className="flex h-11 flex-col items-center justify-center text-center">
                <small className={cn('text-[10px]', EP.text.secondary)}>{WEEKDAYS[i]}</small>
                <b className={cn('text-sm', d === scope.today ? EP.text.link : EP.text.title)}>{Number(d.slice(8))}</b>
              </Link>
              {range && models[i].status === 'ok' && models[i].frame.lengthMin === 24 * 60 && <DayGrid model={models[i]} bare range={range} toneOf={tone} overlay={d === scope.today && weekNowMin != null && weekNowMin >= range.fromMin && weekNowMin < range.toMin ? ({ fromMin }) => <div aria-hidden="true" data-now-line={scope.today} className="pointer-events-none absolute left-0 right-0 bg-emerald-pearl-emerald-green" style={{ top: lineTop(fromMin, weekNowMin), height: 2 }} /> : undefined} />}
            </section>
          ))}
        </div>
      </div>
      {!anyLive && !scope.empty && <p className={cn('text-sm', EP.text.secondary)}>{CALENDAR_LIST_COPY.nothingThisWeek}</p>}
    </div>
  )
}
