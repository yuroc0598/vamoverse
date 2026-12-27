import { cookies, headers } from 'next/headers'
import { userAgent } from 'next/server'
import { CoachSetupCard } from '@/components/coach-setup-card'
import { AddMenu, CalendarActions, CalendarCard, Segments, calendarItemHref } from '@/components/calendar-card'
import { EmeraldPage } from '@/components/emerald/page'
import { EP, epButton } from '@/components/emerald/styles'
import { DayStrip, Nav } from '@/components/calendar-day/date-nav'
import { TodayLink } from '@/components/calendar-day/today-link'
import { CalendarBackRestore } from '@/lib/calendar-back'
import { NarrowMenuWhileOpen } from '@/components/layout/narrow'
import { EntryTapHandler } from '@/components/calendar-day/entry-tap'
import { CalendarGrid } from '@/components/calendar-grid/calendar-grid'
import { CalendarStatus } from '@/components/calendar-day/calendar-status'
import { DayScopeProvider, ScopedNode } from '@/components/calendar-day/day-scope'
import { CALENDAR_STATUS_COPY, mustRethrow } from '@/lib/calendar-status'
import { inScope, type DayScopeKey } from '@/lib/calendar-day-scope'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import { gridFrom, type SourceDay } from '@/lib/calendar-grid/read'
import { gridPermissions } from '@/lib/calendar-grid/permissions'
import { AGENDA_SPAN, EARLIER_DAYS, LATER_SPAN } from '@/lib/calendar-agenda'
import { weekDatesOf } from '@/lib/calendar-days'
import { monthEnd, monthStart } from '@/lib/calendar-month'
import { TYPE_OPTIONS, opaqueKeyFor, scopeOf, validWho, type CalendarTypeKey, type PendingMoveInfo } from '@/lib/calendar-scope'
import { coachStateOf, commaNamesOf, rowTitleOf } from '@/lib/calendar-row'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { calendarOrigin, originPath } from '@/lib/calendar-origin'
import { listOriginScope } from '@/lib/return-origin'
import { CALENDAR_RETURN_COOKIE, CALENDAR_SCOPE_COOKIE, CALENDAR_VIEW_COOKIE, CALENDAR_VIEW_LABELS, WEEK_START, calendarHref, calendarState, inCalendarRange, type CalendarState, type CalendarView } from '@/lib/calendar-view'
import { addDays, nowMinutesIn, todayIn } from '@/lib/time'
import { cn } from '@/lib/utils'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { calendarScopeMarker } from '@/web/boundaries'
import { businessNow } from '@/web/config'
import { requireOnboarded, requireProviderPage } from '@/web/guards'
import { resolveAuth } from '@/web/session'
import { ask } from '@/web/ask'
import { getBooking, getCalendar, getCoachDays, getCoachNav, getCoachSetup, listAvailability } from '@/api/sdk.gen'
import type { MoveCard } from '@/lib/moves-api'
import type { ReactNode } from 'react'
import { BookingDetails } from '@/app/(public)/b/[id]/booking-details'
import type { Answer } from '@/lib/api'
import { AppError } from '@/web/errors'
import type { AvailabilityRead } from '@/api/types.gen'
import { weekRangeText, weekStartOf } from '@/web/schedule'
import { RememberView } from './remember-view'

const PLAYER_VIEWS: readonly CalendarView[] = ['list', 'day', 'week', 'month']
const COACH_VIEWS: readonly CalendarView[] = ['list', 'day', 'week', 'month']

type Params = { view?: string; date?: string; who?: string; now?: string; later?: string; entry?: string; player?: string; type?: string }

const TYPE_KEYS = TYPE_OPTIONS.map((o) => o.key)
const typeOf = (params: Params): CalendarTypeKey => TYPE_KEYS.includes(params.type as CalendarTypeKey) ? params.type as CalendarTypeKey : 'all'

const LATER_WEEKS = 3
const MAX_LATER = 3
const laterOf = (params: Params): number => {
  const n = Number(params.later ?? 0)
  return Number.isInteger(n) && n > 0 ? Math.min(n, MAX_LATER) : 0
}
const laterRange = (today: string, later: number) =>
  later > 0 ? { from: addDays(today, AGENDA_SPAN), to: addDays(today, AGENDA_SPAN + later * LATER_WEEKS * 7 - 1) } : null

async function scopeFor(userId: string, list: Answer<typeof getCalendar>) {
  const auth = await resolveAuth()
  return scopeOf(list, auth ? calendarScopeMarker(auth.authSessionKey, userId, list.chips) : 'none')
}

async function entryPane(entry: string | undefined, back: { href: string; label: string }): Promise<ReactNode> {
  if (!entry) return null
  const detail = await ask(getBooking, { path: { bookingId: entry } }).catch(() => null)
  if (!detail) return null
  const moveRequest = (detail as typeof detail & { moveRequest?: MoveCard | null }).moveRequest ?? null
  return (
    <div className="space-y-4 rounded-2xl border bg-white p-4">
      <NarrowMenuWhileOpen />
      <BookingDetails detail={{ ...detail, moveRequest }} token={null} back={back} />
    </div>
  )
}

function withEntryPane(calendar: ReactNode, pane: ReactNode): ReactNode {
  if (!pane) return calendar
  return (
    <div className="min-[891px]:flex min-[891px]:items-start">
      <div className="min-w-0 min-[891px]:flex-[55]">{calendar}</div>
      <div aria-hidden className="hidden shrink-0 self-stretch bg-[#D9E4DC] min-[891px]:block min-[891px]:w-px" />
      <div className="hidden min-w-0 min-[891px]:block min-[891px]:flex-[45]">
        <div className="min-[891px]:sticky min-[891px]:top-4 min-[891px]:max-h-[calc(100dvh-2rem)] min-[891px]:overflow-y-auto min-[891px]:p-4">{pane}</div>
      </div>
    </div>
  )
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Params> }) {
  const actor = await requireOnboarded()
  const params = await searchParams
  const jar = await cookies()
  const saved = jar.get(CALENDAR_VIEW_COOKIE)?.value
  const back = jar.get(CALENDAR_RETURN_COOKIE)?.value?.split('|') ?? []
  const savedDate = back[0] || null
  const savedWho = back[1] || null
  const savedScope = jar.get(CALENDAR_SCOPE_COOKIE)?.value ?? null
  if (actor.providerId) return <CoachCalendar params={params} saved={saved} savedDate={savedDate} savedWho={savedWho} savedScope={savedScope} />
  const zone = await viewerTimeZone()
  const today = todayIn(zone, businessNow())
  const weekNowMin = nowMinutesIn(zone, businessNow())
  const base = calendarState(params, { today, saved, savedDate, savedWho, fallback: 'list', available: PLAYER_VIEWS })
  const week = weekDatesOf(base.date)
  const range = base.view === 'list' ? { from: addDays(today, -EARLIER_DAYS), to: addDays(today, AGENDA_SPAN - 1) }
    : base.view === 'month' ? { from: monthStart(base.date), to: monthEnd(base.date) } : { from: week[0], to: week[6] }
  const later = base.view === 'list' ? laterOf(params) : 0
  const extra = base.view === 'list' ? laterRange(today, later) : null
  const full = await ask(getCalendar, { query: { from: range.from, to: extra?.to ?? range.to, timezone: zone } })
  const windowEnd = addDays(today, 20 + later * LATER_SPAN)
  const hasMore = full.items.some((i) => i.date > windowEnd) || full.nextDate != null
  const explicitWho = params.who?.trim() || null
  const hasPlayer = typeof params.player === 'string' && params.player.trim() !== ''
  const preWho = explicitWho ?? (hasPlayer ? opaqueKeyFor(full, params.player!.trim()) : base.who)
  const origin = calendarOrigin({ view: base.view, date: base.date, who: null })
  const scope = listOriginScope(await scopeFor(actor.userId, full), origin)
  const state = { ...base, who: validWho(scope.chips, preWho) }
  const type = typeOf(params)
  const nowMin = state.view === 'day' && state.date === today ? nowMinutesIn(zone, businessNow()) : null
  const tabs = <Segments light full options={PLAYER_VIEWS.map((v) => ({ href: calendarHref({ view: v, date: v === 'list' ? undefined : state.date, type: v === 'list' ? type : undefined }), label: CALENDAR_VIEW_LABELS[v], active: v === state.view }))} />
  const todayHref = state.view === 'list' ? `${calendarHref({ view: 'list', type })}#today`
    : state.view === 'day' && state.date === today ? '#now'
    : state.view === 'week' && weekStartOf(state.date, WEEK_START) === weekStartOf(today, WEEK_START) ? '#now'
    : state.view === 'week' ? calendarHref({ view: 'week', date: today })
    : state.view === 'month' ? calendarHref({ view: 'month', date: today })
    : calendarHref({ ...state, view: 'day', date: today, now: '1' })
  const actions = todayHref ? <TodayLink href={todayHref} className={cn(epButton({ surface: 'green', variant: 'secondary' }), 'px-3 text-sm')}>Today</TodayLink> : null
  const paneBack = { href: state.view === 'list' ? calendarHref({ view: 'list', type }) : calendarHref({ view: state.view, date: state.date }), label: 'Calendar' }
  const pane = await entryPane(params.entry, paneBack)
  const openEntry = pane ? params.entry ?? null : null
  return (
    <>
      <RememberView view={state.view} date={state.date} who={state.who} />
      <CalendarBackRestore />
      <EntryTapHandler>
        {withEntryPane(<CalendarContent key={`${scope.signature}|${type}`} scope={scope} mode={state.view} zone={zone} date={state.date} who={state.who} hideToday entry={openEntry} frame={{ tabs, actions }} nowMin={nowMin} weekNowMin={weekNowMin} laterHref={state.view === 'list' && later < MAX_LATER && hasMore ? calendarHref({ view: 'list', later: later + 1, type }) : null} later={later} familyNew initialType={type} />, pane)}
      </EntryTapHandler>
    </>
  )
}

async function CoachCalendar({ params, saved, savedDate, savedWho, savedScope }: { params: Params; saved: string | undefined; savedDate: string | null; savedWho: string | null; savedScope: string | null }) {
  const actor = await requireProviderPage()
  const [nav, setup, requestHeaders] = await Promise.all([ask(getCoachNav), ask(getCoachSetup), headers()])
  const fallback = userAgent({ headers: requestHeaders }).device.type === 'mobile' ? 'list' : 'week'
  const state = calendarState(params, { today: nav.today, saved, savedDate, savedWho, fallback, available: COACH_VIEWS })
  const nowMin = state.view === 'day' && state.date === nav.today ? nowMinutesIn(await viewerTimeZone(), businessNow()) : null
  const weekNowMin = state.view === 'week' ? nowMinutesIn(await viewerTimeZone(), businessNow()) : null
  const type = typeOf(params)
  // Today never switches views: List scrolls to today, Day jumps, Week stays in the current week, Month in the current month.
  const todayHref = state.view === 'list' ? `${calendarHref({ view: 'list', now: '1', type })}#today`
    : state.view === 'day' && state.date === nav.today ? '#now'
    : state.view === 'week' && weekStartOf(state.date, WEEK_START) === weekStartOf(nav.today, WEEK_START) ? '#now'
    : state.view === 'week' ? calendarHref({ view: 'week', date: nav.today })
    : state.view === 'month' ? calendarHref({ view: 'month', date: nav.today })
    : calendarHref({ ...state, view: 'day', date: nav.today, now: '1' })
  const header = <CalendarActions today={todayHref} addItems={nav.add} addOrigin={calendarOrigin(state)} moreItems={[]} />
  const tabs = (dayInView: string) => (
    <Segments light full options={COACH_VIEWS.map((v) => ({ href: calendarHref({ view: v, date: v === 'day' ? dayInView : state.date, type: v === 'list' ? type : undefined }), label: CALENDAR_VIEW_LABELS[v], active: v === state.view }))} />
  )
  if (state.view === 'list') {
    const zone = await viewerTimeZone()
    const today = todayIn(zone, businessNow())
    const later = laterOf(params)
    const extra = laterRange(today, later)
    const full = await ask(getCalendar, { query: { from: addDays(today, -EARLIER_DAYS), to: extra?.to ?? addDays(today, AGENDA_SPAN - 1), timezone: zone } })
    const windowEnd = addDays(today, 20 + later * LATER_SPAN)
    const hasMore = full.items.some((i) => i.date > windowEnd) || full.nextDate != null
    const scope = listOriginScope(await scopeFor(actor.userId, full), calendarOrigin(state))
    const who = validWho(scope.chips, state.who)
    const paneBack = { href: calendarHref({ view: 'list', type }), label: 'Calendar' }
    const pane = await entryPane(params.entry, paneBack)
    const openEntry = pane ? params.entry ?? null : null
    return (
      <>
        <RememberView view={state.view} date={state.date} who={who} />
        <CalendarBackRestore />
        <EntryTapHandler>
          {withEntryPane(<CalendarContent key={`${scope.signature}|${type}`} scope={scope} mode="list" zone={zone} date={today} who={who} entry={openEntry} frame={{ actions: header, tabs: tabs(state.date), above: setup && <CoachSetupCard setup={setup} /> }} laterHref={later < MAX_LATER && hasMore ? calendarHref({ view: 'list', later: later + 1, type }) : null} later={later} initialType={type} />, pane)}
        </EntryTapHandler>
      </>
    )
  }
  if (state.view === 'month') {
    const zone = await viewerTimeZone()
    const scope = listOriginScope(await scopeFor(actor.userId, await ask(getCalendar, { query: { from: monthStart(state.date), to: monthEnd(state.date), timezone: zone } })), calendarOrigin(state))
    const who = validWho(scope.chips, state.who)
    const paneBack = { href: calendarHref({ view: 'month', date: state.date }), label: 'Calendar' }
    const pane = await entryPane(params.entry, paneBack)
    const openEntry = pane ? params.entry ?? null : null
    return (
      <>
        <RememberView view={state.view} date={state.date} who={who} />
        <CalendarBackRestore />
        <EntryTapHandler>
          {withEntryPane(<CalendarContent key={scope.signature} scope={scope} mode="month" zone={zone} date={state.date} who={who} hideToday entry={openEntry} frame={{ actions: header, tabs: tabs(state.date), above: setup && <CoachSetupCard setup={setup} /> }} />, pane)}
        </EntryTapHandler>
      </>
    )
  }
  const week = state.view === 'week'
  const from = week ? weekStartOf(state.date, WEEK_START) : state.date
  const range = await ask(getCoachDays, { query: { from, to: week ? addDays(from, 6) : from } }).catch((error: unknown) => {
    if (mustRethrow(error)) throw error
    return null
  })
  if (!range) {
    const to = week ? addDays(from, 6) : from
    return (
      <>
        <RememberView view={state.view} date={state.date} who={state.who} />
      <CalendarBackRestore />
        <EmeraldPage title="Calendar" size="calendar" actions={header}
          controls={<>{tabs(week ? (nav.today >= from && nav.today <= to ? nav.today : from) : state.date)}{dateControls(state, nav.today, week, week ? weekRangeText(from, to) : state.date, new Set())}</>}>
          <div className="space-y-4">
            {setup && <CoachSetupCard setup={setup} />}
            <CalendarStatus message={CALENDAR_STATUS_COPY.loadFailed} />
          </div>
        </EmeraldPage>
      </>
    )
  }
  const { days, title, scopes } = range
  const dates = Array.from({ length: week ? 7 : 1 }, (_, i) => addDays(from, i))
  const read = await readAvailability(from, dates[dates.length - 1])
  const sources: SourceDay[] = days.map((d) => ({
    date: d.date, title: d.title, isToday: d.isToday,
    items: d.items.map((i) => ({ id: i.id, kind: i.side === 'teach' && i.kind === 'lesson' && commaNamesOf(i.who).length >= 2 ? 'group_lesson' : i.kind, title: i.side === 'teach' ? rowTitleOf({ title: i.title, kind: i.kind, who: i.who, teach: true }) : i.title, startsAt: i.startsAt, endsAt: i.endsAt, cancelled: i.cancelled, statusLabel: i.statusLabel, side: i.side, state: i.state, pay: coachStateOf({ kind: i.kind, who: i.who, payTagText: i.payTag?.text ?? null, payTagKind: i.payTag?.kind ?? null, notPaid: i.notPaid }), entryId: i.link.bookingId ?? null, pendingMove: (i as unknown as { pendingMove?: PendingMoveInfo | null }).pendingMove ?? null, href: originPath(calendarItemHref(i), calendarOrigin(state)) })),
  }))
  const ready = read !== null && typeof read.revision === 'number' && gridFrom({ read, days: sources, dates })
  const gridOk = ready !== false && ready.ok && gridPermissions(ready.meta).mountable
  const dayInView = week ? (nav.today >= from && nav.today <= addDays(from, 6) ? nav.today : from) : state.date
  const listFor = (scope: DayScopeKey, availabilityKnown = true) => (
    <>
      {days.map((d) => {
        const items = d.items.filter((i) => inScope(scope, i.side))
        return (
          <section key={d.date} className={cn(week && d.isToday && cn('rounded-2xl p-3', EP.block))}>
            {week && (
              <div className="mb-2 flex items-center justify-between">
                <h2 className={cn('text-sm font-bold', d.isToday ? EP.text.link : EP.text.secondary)}>{d.title}</h2>
                {d.addStart && scope !== 'play' && availabilityKnown && <AddMenu items={nav.add} start={d.addStart} small />}
              </div>
            )}
            {items.length ? <div className="space-y-2">{items.map((i) => <CalendarCard key={i.id} item={i} origin={calendarOrigin(state)} />)}</div>
              : <p className={cn('text-sm', EP.text.secondary, !week && cn('p-4', EP.pendingBlock, EP.text.secondary))}>{!availabilityKnown || scope !== 'all' ? CALENDAR_STATUS_COPY.nothingBooked : week ? COACH_CALENDAR_COPY.free : d.emptyText}</p>}
          </section>
        )
      })}
    </>
  )
  const scoped = scopes.length > 1
  const availabilityKnown = read !== null
  const list = scoped ? <ScopedNode nodes={{ all: listFor('all', availabilityKnown), teach: listFor('teach', availabilityKnown), play: listFor('play', availabilityKnown) }} /> : listFor('all', availabilityKnown)
  const paneBack = { href: calendarHref({ view: state.view, date: state.date }), label: 'Calendar' }
  const pane = await entryPane(params.entry, paneBack)
  const openEntry = pane ? params.entry ?? null : null
  const grid = gridOk && read ? (
    <CalendarGrid key={`${state.view}:${from}`} view={week ? 'week' : 'day'} dates={dates} read={read} sources={sources} today={nav.today} fallback={list} selectedEntry={openEntry} nowMin={nowMin} weekNowMin={weekNowMin} dayHrefs={Object.fromEntries(dates.map((date) => [date, calendarHref({ ...state, view: 'day', date })]))} />
  ) : null
  const auth = await resolveAuth()
  const marker = auth ? calendarScopeMarker(auth.authSessionKey, actor.userId, scopes) : null
  const hasItems = !week && days[0]?.items.some((i) => !i.cancelled)
  const navEl = dateControls(state, nav.today, week, week ? title : days[0]?.title ?? title, new Set(hasItems ? [state.date] : []))
  const body = (
    <div className="space-y-4">
      {setup && <CoachSetupCard setup={setup} />}
      {!week && (setup ? navEl : <div className="sticky top-0 z-20 -mt-[15px]">{navEl}</div>)}
      {read === null && <CalendarStatus message={CALENDAR_STATUS_COPY.availabilityFailed} />}
      {grid ?? list}
    </div>
  )
  const frame = { actions: header, tabs: tabs(dayInView), nav: week ? navEl : null }
  const calendar = marker
    ? <DayScopeProvider key={marker} scopes={scopes} signature={marker} frame={frame} initial={savedScope}>{body}</DayScopeProvider>
    : <EmeraldPage title="Calendar" size="calendar" actions={frame.actions} controls={<>{frame.tabs}{frame.nav}</>}>{body}</EmeraldPage>
  return (
    <>
      <RememberView view={state.view} date={state.date} who={state.who} />
      <CalendarBackRestore />
      <EntryTapHandler>{withEntryPane(calendar, pane)}</EntryTapHandler>
    </>
  )
}

async function readAvailability(from: string, to: string): Promise<AvailabilityRead | null> {
  try {
    return await ask(listAvailability, { query: { from, to, role: 'private' } })
  } catch (error) {
    if (!(error instanceof AppError) || (error.details as { reason?: string } | undefined)?.reason !== 'role_not_offered') return null
  }
  try {
    return await ask(listAvailability, { query: { from, to } })
  } catch {
    return null
  }
}

function dateControls(state: CalendarState, today: string, week: boolean, title: string, marked: ReadonlySet<string>) {
  const step = week ? 7 : 1
  const hop = (to: string) => (inCalendarRange(to, today) ? calendarHref({ ...state, date: to }) : null)
  const nav = <Nav title={title} prev={hop(addDays(state.date, -step))} next={hop(addDays(state.date, step))} today={null} tabular />
  return week ? nav : <div className="sticky top-0 z-20 -mx-4 bg-ep-hero px-4 pb-1 pt-[15px]"><div className="space-y-2"><DayStrip date={state.date} marked={marked} />{nav}</div></div>
}
