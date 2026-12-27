'use client'

import Link from 'next/link'
import { FindStartLink } from '@/components/find/find-start-link'
import { FIND_STARTS } from '@/lib/find-start'
import { useRouter } from 'next/navigation'
import { ChevronRight, ChevronUp } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { useRef, useState, type ReactNode } from 'react'
import { EmeraldPage } from '@/components/emerald/page'
import { EP, epChip } from '@/components/emerald/styles'
import { EmptyState } from '@/components/page'
import { DayGrid, nowLabel } from '@/components/calendar-grid/day-grid'
import { ScrollToNow } from '@/components/calendar-day/scroll-to-now'
import { visibleRange } from '@/lib/calendar-grid/model'
import { LOOK } from '@/components/calendar-grid/look'
import { DayStrip, Nav } from '@/components/calendar-day/date-nav'
import { CollapseSecondary } from '@/components/calendar-day/collapse-controls'
import { TypeFilterMenu, TYPE_GLYPH } from '@/components/calendar-type-menu'
import { agendaTitle, buildAgenda, buildEarlier, isDashed, LATER_SPAN } from '@/lib/calendar-agenda'
import { dayModelOf, weekDatesOf, weekRangeOf } from '@/lib/calendar-days'
import { gutterFor, lineTop, WEEK_GUTTER_PX, WEEK_HOUR_PX } from '@/lib/calendar-grid/geometry'
import { hourLines } from '@/lib/calendar-grid/frame'
import { CALENDAR_LIST_COPY, compactHour } from '@/lib/calendar-format'
import { coachStateOf, commaNamesOf, isCountWho, payLabelOf, rowTitleOf } from '@/lib/calendar-row'
import { monthModel, nextMonth, prevMonth } from '@/lib/calendar-month'
import { heldChip, holdChip, inScope, mergeSessionItems, movesTime, selectedKey, typeMatch, type CalendarScope, type CalendarTypeKey, type ScopeItem } from '@/lib/calendar-scope'
import { GRID_FILL, TYPE_DOT, TYPE_EDGE, TYPE_FILL, TYPE_HOLLOW, TYPE_HOVER, TYPE_TEXT } from '@/lib/calendar-type-color'
import { todayOffScreen } from '@/lib/calendar-today'
import { calendarHref, inCalendarRange } from '@/lib/calendar-view'
import { saveCalendarScroll, withFromType } from '@/lib/calendar-back'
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

const KIND_GLYPH = { lesson: TYPE_GLYPH.private, group: TYPE_GLYPH.group, hitting: TYPE_GLYPH.hitting, camp: TYPE_GLYPH.camp, tournament: TYPE_GLYPH.tournament } as const

function FamilyEmpty() {
  return (
    <div className="rounded-2xl border border-dashed bg-white p-4">
      <p className="font-medium">{CALENDAR_LIST_COPY.emptyTitle}</p>
      <div className="mt-1 divide-y divide-muted">
        <FindStartLink href={FIND_STARTS.coaches} className="flex min-h-11 items-center gap-3 py-2">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{CALENDAR_LIST_COPY.findCoaches}</span>
            <span className="block text-sm text-muted-foreground">{CALENDAR_LIST_COPY.findCoachesSub}</span>
          </span>
          <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
        </FindStartLink>
        <FindStartLink href={FIND_STARTS.groups} className="flex min-h-11 items-center gap-3 py-2">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{CALENDAR_LIST_COPY.groupLessons}</span>
            <span className="block text-sm text-muted-foreground">{CALENDAR_LIST_COPY.groupLessonsSub}</span>
          </span>
          <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
        </FindStartLink>
      </div>
    </div>
  )
}

const emptyView = (scope: CalendarScope, familyNew: boolean) => {
  if (!scope.empty) return null
  if (familyNew) return <FamilyEmpty />
  return <EmptyState title={scope.empty.text} action={{ href: scope.empty.action.path, label: scope.empty.action.label }} />
}


export function CalendarContent({ scope, mode, zone, date, hideToday = false, frame, after, nowMin = null, weekNowMin = null, laterHref = null, later = 0, who = null, familyNew = false, entry = null, initialType = 'all' }: { scope: CalendarScope; mode: CalendarMode; zone: string; date: string; hideToday?: boolean; frame: CalendarFrame; after?: ReactNode; nowMin?: number | null; weekNowMin?: number | null; laterHref?: string | null; later?: number; who?: string | null; familyNew?: boolean; entry?: string | null; initialType?: CalendarTypeKey }) {
  const router = useRouter()
  const closeEntry = () => { if (entry != null) router.replace(mode === 'list' ? calendarHref({ view: 'list' }) : calendarHref({ view: mode, date }), { scroll: false }) }
  const whoKey = who ? (scope.chips.find((c) => c.key === who) ?? scope.chips.find((c) => c.label === who))?.key ?? null : null
  const [picked, setPicked] = useState<{ signature: string; key: string } | null>(() => {
    if (whoKey) { holdChip(scope.signature, whoKey); return { signature: scope.signature, key: whoKey } }
    const key = heldChip(scope.signature)
    return key ? { signature: scope.signature, key } : null
  })
  const selected = selectedKey(scope.chips, picked && picked.signature === scope.signature ? picked.key : null)
  const [type, setType] = useState<CalendarTypeKey>(initialType)
  const items = mergeSessionItems(inScope(scope.items, selected), scope.chips.map((c) => c.key))
  const shown = mode === 'list' ? items.filter((i) => typeMatch(i, type)) : items
  const newcomer = familyNew && scope.empty != null
  const typeButton = mode === 'list' && !newcomer && <TypeFilterMenu value={type} onChange={(t) => { closeEntry(); setType(t); router.replace(t === 'all' ? calendarHref({ view: 'list' }) : calendarHref({ view: 'list', type: t }), { scroll: false }) }} />
  const chips = (scope.chips.length > 1 || (mode === 'list' && !newcomer)) && (
    <div className="flex flex-wrap gap-2 max-md:gap-1.5" role="group" aria-label="Show">
      {scope.chips.length > 1 && scope.chips.map((c) => (
        <button key={c.key} type="button" aria-pressed={selected === c.key} onClick={() => { closeEntry(); holdChip(scope.signature, c.key); setPicked({ signature: scope.signature, key: c.key }) }} className={epChip({ surface: 'green', selected: selected === c.key, className: "relative after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']" })}>
          {c.key !== 'all' && c.photoUrl != null ? <span className="flex items-center gap-1.5"><Avatar name={c.label} photoUrl={c.photoUrl} size={20} />{c.label}</span> : c.label}
        </button>
      ))}
      {typeButton}
    </div>
  )
  const nav = mode === 'week' ? <WeekNav scope={scope} date={date} hideToday={hideToday} />
    : mode === 'month' ? <MonthNav scope={scope} date={date} hideToday={hideToday} /> : null
  return (
    <EmeraldPage title="Calendar" size="calendar" actions={frame.actions} controls={<>{mode === 'week' ? <>{frame.tabs}<CollapseSecondary>{chips}</CollapseSecondary></> : <CollapseSecondary>{frame.tabs}{chips}</CollapseSecondary>}{nav}</>}>
      <div className="space-y-4">
        {mode === 'day' && <DayNav scope={scope} items={items} date={date} />}
        {frame.above}
        {mode === 'list' && <Agenda scope={scope} items={shown} zone={zone} familyNew={familyNew} entry={entry} typeFiltered={type !== 'all'} extraDays={later * LATER_SPAN} type={type} />}
        {mode === 'list' && laterHref && !newcomer && (
          <Link href={laterHref} scroll={false} data-log="calendar.showLater" className={cn(EP.row, 'flex min-h-11 w-full items-center justify-center py-2.5 text-sm font-semibold', EP.text.title)}>
            {CALENDAR_LIST_COPY.showLater}
          </Link>
        )}
        {mode === 'day' && <Day scope={scope} items={items} zone={zone} date={date} nowMin={nowMin} familyNew={familyNew} entry={entry} />}
        {mode === 'week' && <Week scope={scope} items={items} zone={zone} date={date} weekNowMin={weekNowMin} familyNew={familyNew} entry={entry} />}
        {mode === 'month' && <Month scope={scope} items={items} date={date} zone={zone} entry={entry} />}
        {after}
      </div>
    </EmeraldPage>
  )
}

function Agenda({ scope, items, zone, familyNew, entry, typeFiltered = false, extraDays = 0, type = 'all' }: { scope: CalendarScope; items: ScopeItem[]; zone: string; familyNew: boolean; entry: string | null; typeFiltered?: boolean; extraDays?: number; type?: CalendarTypeKey }) {
  const [open, setOpen] = useState(false)
  const empty = emptyView(scope, familyNew)
  if (empty) return empty
  const days = buildAgenda(items, scope.today, { extraDays, skipEmptyToday: typeFiltered, extend: typeFiltered || extraDays > 0 })
  const earlier = buildEarlier(items, scope.today)
  return (
    <div className="space-y-4">
      {earlier.length > 0 && (
        <div className="flex justify-center">
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={open ? CALENDAR_LIST_COPY.earlierHide : CALENDAR_LIST_COPY.earlierShow}
            className={cn('grid h-11 w-11 place-items-center rounded-full', EP.text.title)}>
            <ChevronUp aria-hidden className={cn('h-5 w-5', open && 'rotate-180')} />
          </button>
        </div>
      )}
      {open && earlier.map((d) => (
        <section key={d.date} aria-label={d.title}>
          <h2 className={cn('pb-1 text-[0.79rem] font-[670] tracking-[0.008em]', EP.text.title)}>{d.title}</h2>
          <div className="space-y-[5px]">{d.items.map((i) => <AgendaRow key={i.id} item={i} zone={zone} entry={entry} type={type} />)}</div>
        </section>
      ))}
      {days.map((d) => (
        <section key={d.date} aria-label={d.title} id={d.date === scope.today ? 'today' : undefined}>
          <h2 className={cn('pb-1 text-[0.79rem] font-[670] tracking-[0.008em]', EP.text.title)}>{d.title}</h2>
          {d.emptyToday ? <p className={cn('text-sm', EP.text.secondary)}>{CALENDAR_LIST_COPY.nothingToday}</p>
            : <div className="space-y-[5px]">{d.items.map((i) => <AgendaRow key={i.id} item={i} zone={zone} entry={entry} type={type} />)}</div>}
        </section>
      ))}
    </div>
  )
}

const WHO_TONE = 'bg-[#E8EFEB] text-[#4F7463]'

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

function AgendaRow({ item, zone, entry = null, type = 'all' }: { item: ScopeItem; zone: string; entry?: string | null; type?: CalendarTypeKey }) {
  const dashed = isDashed(item)
  const cancelled = item.status?.key === 'cancelled'
  const offClass = item.status?.key === 'off_class'
  const struck = cancelled || offClass
  // Pinned one-lesson invite card: an unaccepted invite opens its detail for
  // Accept/Decline and shows no buttons in the list; needs a booking to act on.
  const invite = item.status?.key === 'invited' && item.bookingId != null && !cancelled
  const family = item.whose.key !== 'teach'
  const segs = (item.who ?? '').split('·').map((s) => s.trim()).filter(Boolean)
  const count = item.who != null && isCountWho(item.who)
  const soloNames = commaNamesOf(item.who)
  const kind = !family && item.kind === 'lesson' && soloNames.length >= 2 ? 'group' : item.kind
  const Glyph = KIND_GLYPH[kind]
  const move = movesTime(item.pendingMove) ? item.pendingMove : null
  const whichLabel = move ? (move.which === 'current' ? CALENDAR_LIST_COPY.currentTime : CALENDAR_LIST_COPY.newTime) : null
  const pending = !move ? null : move.yourTurn ? CALENDAR_LIST_COPY.answerNeeded
    : move.waitingFor ? CALENDAR_LIST_COPY.waitingFor.replace('{name}', move.waitingFor)
    : move.counts ? CALENDAR_LIST_COPY.acceptedOf.replace('{accepted}', String(move.counts.accepted)).replace('{total}', String(move.counts.total)) : null
  const coachFirst = !family || segs.length < 2 ? null : segs[segs.length - 1].split(/\s+/)[0] || null
  const title = rowTitleOf({ title: item.title, kind: item.kind, who: item.who, teach: !family, capacity: item.capacity })
  const coachState = !family ? coachStateOf({ kind: item.kind, who: item.who, payTagText: item.payTagText, payTagKind: item.payTagKind, notPaid: item.notPaid }) : null
  const payLabel = payLabelOf(item.pay)
  const faces = item.photoUrl != null || (item.whoPhotos?.length ?? 0) > 0
  const person = item.who != null && (family || !count) ? item.who : null
  const facelessKid = family && item.whose.key !== 'me' && !faces
  const whoSlot = !family || person == null || facelessKid ? null : faces
    ? <WhoFaces name={person} photoUrl={item.photoUrl} whoPhotos={item.whoPhotos} whoTotal={item.whoTotal} />
    : <Avatar name={person} photoUrl={null} size={20} className={WHO_TONE} />
  const second = family
    ? [item.place, coachFirst ? CALENDAR_LIST_COPY.coachX.replace('{name}', coachFirst) : null].filter(Boolean).join(' · ')
    : (item.kind === 'camp' || item.kind === 'tournament') ? [item.place, item.who].filter(Boolean).join(' · ') : item.place
  const inner = (<>
          <div className={cn('w-[62px] flex-none text-xs tabular-nums', EP.text.secondary)}>
            <b className={cn('block text-[0.82rem]', EP.text.title)}>{clock(item.startsAt, zone)}</b>
            {clock(item.endsAt, zone)}
          </div>
          <span aria-hidden className={cn('grid h-8 w-8 shrink-0 place-items-center self-start rounded-full bg-white')}>
            <Glyph className={cn('h-5 w-5', TYPE_TEXT[kind])} />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-start gap-1.5">
              {whoSlot}
              <b className={cn('flex-1 break-words text-sm font-semibold', struck ? 'text-[#61686B]' : EP.text.title, struck && 'line-through')}>{title}</b>
            </div>
            {(whichLabel || second) && (
              <small className={cn('text-xs', EP.text.secondary)}>
                {whichLabel}{whichLabel && second ? ' · ' : null}
                {second}
              </small>
            )}
            {item.zoneNote && <small className={cn('text-xs', EP.text.secondary)}>{item.zoneNote}</small>}
            {item.clash && <div className={cn('text-xs font-semibold', EP.text.title)}>{item.clash}</div>}
          </div>
          {(pending || item.status || coachState || (item.pay && !invite && !cancelled)) && (
            <div className={cn('ml-auto flex w-[76px] shrink-0 flex-col items-end gap-0.5 text-right')}>
              {pending && <span className={cn('text-xs font-semibold break-words', EP.text.secondary)}>{pending}</span>}
              {item.status && <span className={cn('break-words', struck ? 'text-[13px] font-[650] text-[#A7202D]' : 'text-xs font-medium', !struck && EP.text.secondary)}>{item.status.label}</span>}
              {cancelled && item.cancelReason && <span className={cn('break-words text-[13px] font-[650] text-[#A7202D]')}>{item.cancelReason}</span>}
              {coachState && <span className={cn('break-words text-xs font-semibold', EP.text.secondary)}>{coachState}</span>}
              {payLabel && !invite && !cancelled && <span className={cn('break-words text-xs font-semibold', EP.text.secondary)}>{payLabel}</span>}
            </div>
          )}
  </>)
  const open = entry != null && (item.bookingIds ?? [item.bookingId]).includes(entry)
  const href = withFromType(item.path, type)
  if (!invite) return (
    <Link href={href} onClick={saveCalendarScroll} data-entry={item.bookingId ?? undefined} className={cn('flex w-full flex-wrap items-start gap-2 rounded-xl p-2.5 tabular-nums', !dashed && !cancelled && TYPE_FILL[kind], TYPE_HOVER[kind], dashed ? cn(EP.pendingBlock, 'rounded-xl') : cn(EP.row, 'last:border-b'), open && 'bg-[#E8F6EF] focus-visible:bg-[#E8F6EF]')}>
      {inner}
    </Link>
  )
  return (
    <div className={cn(EP.pendingBlock, TYPE_FILL[kind], 'rounded-xl p-2.5', open && 'bg-[#E8F6EF] focus-visible:bg-[#E8F6EF]')}>
      <Link href={href} onClick={saveCalendarScroll} data-entry={item.bookingId ?? undefined} className="flex w-full flex-wrap items-start gap-2 tabular-nums" aria-label={title}>
        {inner}
      </Link>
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

function MonthDetails({ scope, items, date, zone, entry }: { scope: CalendarScope; items: ScopeItem[]; date: string; zone: string; entry: string | null }) {
  const rows = items.filter((i) => i.date === date && i.status?.key !== 'cancelled' && i.status?.key !== 'off_class')
  return (
    <section aria-label={agendaTitle(date, scope.today)}>
      <h2 className={cn('pb-1 text-[0.79rem] font-[670] tracking-[0.008em]', EP.text.title)}>{agendaTitle(date, scope.today)}</h2>
      {rows.length ? <div className="space-y-[5px]">{rows.map((i) => <AgendaRow key={i.id} item={i} zone={zone} entry={entry} />)}</div>
        : <p className={cn('text-sm', EP.text.secondary)}>{date === scope.today ? CALENDAR_LIST_COPY.nothingToday : CALENDAR_LIST_COPY.noEventsOnDay}</p>}
    </section>
  )
}

function Month({ scope, items, date, zone, entry }: { scope: CalendarScope; items: ScopeItem[]; date: string; zone: string; entry: string | null }) {
  const model = monthModel(date, scope.today, items)
  return (
    <>
      <div className="grid grid-cols-7 gap-0.5 text-center" role="grid" aria-label={model.title}>
        {WEEKDAYS.map((w) => <div key={w} role="columnheader" className={cn('py-1 text-[11px] font-semibold', EP.text.secondary)}>{w}</div>)}
        {model.weeks.flat().map((cell, i) => cell === null
          ? <div key={`blank-${i}`} role="gridcell" aria-hidden />
          : (
            <Link key={cell.date} href={calendarHref({ view: 'month', date: cell.date })} scroll={false} role="gridcell" data-date={cell.date}
              aria-label={`${cell.date}${cell.items ? `, ${cell.items} ${cell.items === 1 ? 'item' : 'items'}` : ''}`} aria-current={cell.isToday ? 'date' : undefined} aria-selected={date === cell.date}
              className={cn('flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-1 rounded-lg text-[13px]', EP.text.title, date === cell.date ? 'bg-[#4F7463] text-white' : cell.isToday ? EP.cellSelected : LOOK.hover)}>
              {cell.day}
              <span className="flex h-1.5 gap-0.5" aria-hidden>
                {cell.marks.map((m) => <i key={m} className={cn(cell.hollow.includes(m) ? TYPE_HOLLOW[m] : TYPE_DOT[m])} />)}
              </span>
            </Link>
          ))}
      </div>
      <MonthDetails scope={scope} items={items} date={date} zone={zone} entry={entry} />
    </>
  )
}

const shortDay = (date: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${date}T00:00:00Z`))

function DayNav({ scope, items, date }: { scope: CalendarScope; items: ScopeItem[]; date: string }) {
  const hop = (to: string) => (inCalendarRange(to, scope.today) ? calendarHref({ view: 'day', date: to }) : null)
  const marked = new Set(items.filter((x) => x.status?.key !== 'cancelled' && x.status?.key !== 'off_class').map((x) => x.date))
  return (
    <div className="sticky top-0 z-20 -mx-4 -mt-[15px] bg-ep-hero px-4 pb-1 pt-[15px]">
      <div className="space-y-2">
        <DayStrip date={date} marked={marked} />
        <Nav title={agendaTitle(date, scope.today)} prev={hop(addDays(date, -1))} next={hop(addDays(date, 1))} tabular today={null} />
      </div>
    </div>
  )
}

function Day({ scope, items, zone, date, nowMin = null, familyNew, entry }: { scope: CalendarScope; items: ScopeItem[]; zone: string; date: string; nowMin?: number | null; familyNew: boolean; entry: string | null }) {
  const dayItems = items.filter((i) => i.date === date)
  const model = dayModelOf(date, zone, dayItems)
  const live = dayItems.filter((i) => i.status?.key !== 'cancelled')
  const empty = emptyView(scope, familyNew)
  if (empty) return empty
  if (!live.length) return <p className={cn('text-sm', EP.text.secondary)}>{CALENDAR_LIST_COPY.nothingOnDay}</p>
  if (model.status !== 'ok') return <div>{dayItems.map((i) => <AgendaRow key={i.id} item={i} zone={zone} entry={entry} />)}</div>
  const span = [...model.items.filter((i) => !i.cancelled), ...model.busy.filter((i) => !i.cancelled), ...model.availability.spans]
  const firstMin = model.items.filter((i) => !i.cancelled).map((i) => i.startMin).reduce<number | null>((acc, m) => (acc === null || m < acc ? m : acc), null)
  const vr = visibleRange(model.frame, span)
  const range = date === scope.today || firstMin == null ? vr : { ...vr, fromMin: Math.floor(firstMin / 60) * 60 }
  return <><DayGrid model={model} range={range} toneOf={toneOf(dayItems)} selectedEntry={entry} nowLine={date === scope.today && nowMin != null ? { min: nowMin, label: nowLabel(nowMin) } : null} />{date === scope.today && nowMin != null && <ScrollToNow date={date} nowMin={nowMin} {...range} />}</>
}

function toneOf(items: ScopeItem[], edge = true): (item: { id: string }) => string | null {
  const byId = new Map(items.map((i) => [i.id, i]))
  return (item) => {
    const source = byId.get(item.id)
    if (!source) return null
    if (isDashed(source)) return cn(EP.pendingBlock, edge && TYPE_EDGE[source.kind])
    if (source.status?.key === 'cancelled') return cn(EP.block, edge && TYPE_EDGE[source.kind])
    return cn(GRID_FILL[source.kind], edge && TYPE_EDGE[source.kind])
  }
}

function WeekNav({ scope, date, hideToday }: { scope: CalendarScope; date: string; hideToday: boolean }) {
  const dates = weekDatesOf(date)
  const hop = (to: string) => (inCalendarRange(to, scope.today) ? calendarHref({ view: 'week', date: to }) : null)
  return (
    <Nav title={`${shortDay(dates[0])} – ${shortDay(dates[6])}`} prev={hop(addDays(date, -7))} next={hop(addDays(date, 7))} tabular
      today={!hideToday ? (dates.includes(scope.today) ? '#now' : calendarHref({ view: 'week', date: scope.today })) : null} />
  )
}

function Week({ scope, items, zone, date, weekNowMin = null, familyNew, entry }: { scope: CalendarScope; items: ScopeItem[]; zone: string; date: string; weekNowMin?: number | null; familyNew: boolean; entry: string | null }) {
  const router = useRouter()
  const touch = useRef<{ x: number; y: number } | null>(null)
  const dates = weekDatesOf(date)
  const models = dates.map((d) => dayModelOf(d, zone, items.filter((i) => i.date === d)))
  const range = weekRangeOf(models)
  const anchor = models.find((m) => m.status === 'ok' && m.frame.lengthMin === 24 * 60)
  const lines = anchor && range ? hourLines(anchor.frame, range.fromMin, range.toMin) : []
  const gutter = gutterFor(lines.map((l) => compactHour(l.label)), WEEK_GUTTER_PX)
  const tone = toneOf(items, false)
  const anyLive = items.some((i) => dates.includes(i.date) && i.status?.key !== 'cancelled')
  return (
    <div className="space-y-3">
      {emptyView(scope, familyNew)}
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
            <div className="relative" style={{ height: lineTop(range.fromMin, range.toMin, WEEK_HOUR_PX) }}>
              {lines.map((line) => line.label && <div key={line.key} className={cn('absolute left-0 text-[10px] leading-tight', EP.text.secondary)} style={{ top: lineTop(range.fromMin, line.atMin, WEEK_HOUR_PX) + 2 }}>{compactHour(line.label)}</div>)}
            </div>
          </div>
        )}
        <div className="grid min-w-0 flex-1 grid-cols-7">
          {dates.map((d, i) => (
            <section key={d} className="min-w-0 px-px" aria-label={agendaTitle(d, scope.today)}>
              <Link href={calendarHref({ view: 'day', date: d })} data-date={d} className={cn('flex h-11 flex-col items-center justify-center rounded-lg text-center', d === scope.today && 'bg-[#4F7463]')}>
                <small className={cn('text-[10px]', d === scope.today ? 'text-white' : EP.text.secondary)}>{WEEKDAYS[i]}</small>
                <b className={cn('text-sm', d === scope.today ? 'text-white' : EP.text.title)}>{Number(d.slice(8))}</b>
              </Link>
              {range && models[i].status === 'ok' && models[i].frame.lengthMin === 24 * 60 && <DayGrid model={models[i]} bare hourPx={WEEK_HOUR_PX} range={range} toneOf={tone} selectedEntry={entry} dayHref={calendarHref({ view: 'day', date: d })} overlay={d === scope.today && weekNowMin != null && weekNowMin >= range.fromMin && weekNowMin < range.toMin ? ({ fromMin }) => <div id="now" aria-hidden="true" data-now-line={scope.today} className="pointer-events-none absolute left-0 right-0 bg-emerald-pearl-emerald-green" style={{ top: lineTop(fromMin, weekNowMin, WEEK_HOUR_PX), height: 2 }} /> : undefined} />}
            </section>
          ))}
        </div>
      </div>
      {!anyLive && !scope.empty && <p className={cn('text-sm', EP.text.secondary)}>{CALENDAR_LIST_COPY.nothingThisWeek}</p>}
    </div>
  )
}
