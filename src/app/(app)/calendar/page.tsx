import { cookies, headers } from 'next/headers'
import { userAgent } from 'next/server'
import { CoachSetupCard } from '@/components/coach-setup-card'
import { CancelDay } from '@/components/cancel-day'
import { AddMenu, CalendarActions, CalendarCard, Segments, calendarItemHref } from '@/components/calendar-card'
import { EmeraldPage } from '@/components/emerald/page'
import { EP } from '@/components/emerald/styles'
import { DayStrip, Nav } from '@/components/calendar-day/date-nav'
import { CalendarGrid } from '@/components/calendar-grid/calendar-grid'
import { CalendarStatus } from '@/components/calendar-day/calendar-status'
import { DayScopeProvider, ScopedNode } from '@/components/calendar-day/day-scope'
import { CALENDAR_STATUS_COPY, mustRethrow } from '@/lib/calendar-status'
import { inScope, type DayScopeKey } from '@/lib/calendar-day-scope'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import { gridFrom, type SourceDay } from '@/lib/calendar-grid/read'
import { gridPermissions } from '@/lib/calendar-grid/permissions'
import { PlayerBookings } from '@/components/player-bookings'
import { AGENDA_SPAN } from '@/lib/calendar-agenda'
import { weekDatesOf } from '@/lib/calendar-days'
import { monthEnd, monthStart } from '@/lib/calendar-month'
import { todayOffScreen } from '@/lib/calendar-today'
import { scopeOf } from '@/lib/calendar-scope'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { calendarOrigin, originPath, originScope } from '@/lib/calendar-origin'
import { listOriginScope } from '@/lib/return-origin'
import { CALENDAR_VIEW_COOKIE, CALENDAR_VIEW_LABELS, WEEK_START, calendarHref, calendarState, inCalendarRange, type CalendarState, type CalendarView } from '@/lib/calendar-view'
import { addDays, nowMinutesIn, todayIn } from '@/lib/time'
import { cn } from '@/lib/utils'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { calendarScopeMarker } from '@/server/auth/calendar-scope'
import { businessNow } from '@/server/business-clock'
import { requireOnboarded, requireProviderPage } from '@/server/auth/guards'
import { resolveAuth } from '@/server/auth/session'
import { runAs } from '@/server/commands/run'
import { AppError } from '@/server/errors'
import type { AvailabilityRead } from '@/server/modules/availability/derive'
import type { calendarList } from '@/server/modules/calendar/list'
import { weekRangeText, weekStartOf } from '@/server/modules/calendar/coach'
import { RememberView } from './remember-view'

const PLAYER_VIEWS: readonly CalendarView[] = ['list', 'day', 'week', 'month']
const COACH_VIEWS: readonly CalendarView[] = ['list', 'day', 'week', 'month']

type Params = { view?: string; date?: string; who?: string; now?: string; later?: string }

const LATER_WEEKS = 3
const MAX_LATER = 3
const laterOf = (params: Params): number => {
  const n = Number(params.later ?? 0)
  return Number.isInteger(n) && n > 0 ? Math.min(n, MAX_LATER) : 0
}
const laterRange = (today: string, later: number) =>
  later > 0 ? { from: addDays(today, AGENDA_SPAN), to: addDays(today, AGENDA_SPAN + later * LATER_WEEKS * 7 - 1) } : null

async function scopeFor(userId: string, list: Awaited<ReturnType<typeof calendarList>>) {
  const auth = await resolveAuth()
  return scopeOf(list, auth ? calendarScopeMarker(auth.authSessionKey, userId, list.chips) : 'none')
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Params> }) {
  const actor = await requireOnboarded()
  const params = await searchParams
  const saved = (await cookies()).get(CALENDAR_VIEW_COOKIE)?.value
  if (actor.providerId) return <CoachCalendar params={params} saved={saved} />
  const zone = await viewerTimeZone()
  const today = todayIn(zone)
  const nowMin = params.now === '1' ? nowMinutesIn(zone) : null
  const weekNowMin = nowMinutesIn(zone, businessNow())
  const state = calendarState(params, { today, saved, fallback: 'list', available: PLAYER_VIEWS })
  const run = runAs(actor)
  const week = weekDatesOf(state.date)
  const range = state.view === 'list' ? { from: today, to: addDays(today, AGENDA_SPAN - 1) }
    : state.view === 'month' ? { from: monthStart(state.date), to: monthEnd(state.date) } : { from: week[0], to: week[6] }
  const later = state.view === 'list' ? laterOf(params) : 0
  const list = await run('calendar.list', { ...range, timezone: zone })
  const extra = state.view === 'list' ? laterRange(today, later) : null
  const full = extra
    ? { ...list, items: [...list.items, ...(await run('calendar.list', { ...extra, timezone: zone })).items] }
    : list
  const origin = calendarOrigin({ view: state.view, date: state.date, who: null })
  const scope = (state.view === 'list' ? listOriginScope : originScope)(await scopeFor(actor.userId, full), origin)
  const tabs = <Segments light full options={PLAYER_VIEWS.map((v) => ({ href: calendarHref({ view: v, date: v === 'list' ? undefined : state.date }), label: CALENDAR_VIEW_LABELS[v], active: v === state.view }))} />
  return (
    <>
      <RememberView view={state.view} />
      <CalendarContent key={scope.signature} scope={scope} mode={state.view} zone={zone} date={state.date} frame={{ tabs }} after={<PlayerBookings actor={actor} extrasOnly />} nowMin={nowMin} weekNowMin={weekNowMin} laterHref={state.view === 'list' && later < MAX_LATER ? calendarHref({ view: 'list', later: later + 1 }) : null} />
    </>
  )
}

async function CoachCalendar({ params, saved }: { params: Params; saved: string | undefined }) {
  const actor = await requireProviderPage()
  const run = runAs(actor)
  const [nav, setup, requestHeaders] = await Promise.all([run('coach.nav', {}), run('coach.setup', {}), headers()])
  const fallback = userAgent({ headers: requestHeaders }).device.type === 'mobile' ? 'day' : 'week'
  const state = calendarState(params, { today: nav.today, saved, fallback, available: COACH_VIEWS })
  const nowMin = params.now === '1' ? nowMinutesIn(await viewerTimeZone()) : null
  // Today never switches views: List scrolls to today, Day jumps, Week stays in the current week, Month in the current month.
  const todayHref = state.view === 'list' ? `${calendarHref({ view: 'list', now: '1' })}#today`
    : !todayOffScreen(state.view, state.date, nav.today) ? null
    : state.view === 'week' ? calendarHref({ view: 'week', date: nav.today })
    : state.view === 'month' ? calendarHref({ view: 'month', date: nav.today })
    : calendarHref({ ...state, view: 'day', date: nav.today, now: '1' })
  const header = <CalendarActions today={todayHref} addItems={nav.add} addOrigin={calendarOrigin(state)} moreItems={[]} />
  const tabs = (dayInView: string) => (
    <Segments light full options={COACH_VIEWS.map((v) => ({ href: calendarHref({ view: v, date: v === 'day' ? dayInView : state.date }), label: CALENDAR_VIEW_LABELS[v], active: v === state.view }))} />
  )
  if (state.view === 'list') {
    const zone = await viewerTimeZone()
    const today = todayIn(zone)
    const later = laterOf(params)
    const base = await run('calendar.list', { from: today, to: addDays(today, AGENDA_SPAN - 1), timezone: zone })
    const extra = laterRange(today, later)
    const full = extra
      ? { ...base, items: [...base.items, ...(await run('calendar.list', { ...extra, timezone: zone })).items] }
      : base
    const scope = listOriginScope(await scopeFor(actor.userId, full), calendarOrigin(state))
    return (
      <>
        <RememberView view={state.view} />
        <CalendarContent key={scope.signature} scope={scope} mode="list" zone={zone} date={today} frame={{ actions: header, tabs: tabs(state.date), above: setup && <CoachSetupCard setup={setup} /> }} laterHref={later < MAX_LATER ? calendarHref({ view: 'list', later: later + 1 }) : null} />
      </>
    )
  }
  if (state.view === 'month') {
    const zone = await viewerTimeZone()
    const scope = originScope(await scopeFor(actor.userId, await run('calendar.list', { from: monthStart(state.date), to: monthEnd(state.date), timezone: zone })), calendarOrigin(state))
    return (
      <>
        <RememberView view={state.view} />
        <CalendarContent key={scope.signature} scope={scope} mode="month" zone={zone} date={state.date} hideToday frame={{ actions: header, tabs: tabs(state.date), above: setup && <CoachSetupCard setup={setup} /> }} />
      </>
    )
  }
  const week = state.view === 'week'
  const from = week ? weekStartOf(state.date, WEEK_START) : state.date
  const range = await run('calendar.days', { from, to: week ? addDays(from, 6) : from }).catch((error: unknown) => {
    if (mustRethrow(error)) throw error
    return null
  })
  if (!range) {
    const to = week ? addDays(from, 6) : from
    return (
      <>
        <RememberView view={state.view} />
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
  const read = await readAvailability(run, from, dates[dates.length - 1])
  const sources: SourceDay[] = days.map((d) => ({
    date: d.date, title: d.title, isToday: d.isToday,
    items: d.items.map((i) => ({ id: i.id, kind: i.kind, title: i.title, startsAt: i.startsAt, endsAt: i.endsAt, cancelled: i.cancelled, statusLabel: i.statusLabel, side: i.side, state: i.state, href: originPath(calendarItemHref(i), calendarOrigin(state)) })),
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
  const grid = gridOk && read ? (
    <CalendarGrid key={`${state.view}:${from}`} view={week ? 'week' : 'day'} dates={dates} read={read} sources={sources} today={nav.today} fallback={list} nowMin={nowMin} dayHrefs={Object.fromEntries(dates.map((date) => [date, calendarHref({ ...state, view: 'day', date })]))} />
  ) : null
  const cancelDay = read !== null && !week && state.date >= nav.today && days[0]?.items.some((i) => !i.cancelled && !i.open)
    ? <div className="flex justify-end"><CancelDay date={state.date} size="sm" /></div> : null
  const bookings = <PlayerBookings actor={actor} compact />
  const auth = await resolveAuth()
  const marker = auth ? calendarScopeMarker(auth.authSessionKey, actor.userId, scopes) : null
  const body = (
    <div className="space-y-4">
      {setup && <CoachSetupCard setup={setup} />}
      {scoped ? <ScopedNode nodes={{ all: cancelDay, teach: cancelDay, play: null }} /> : cancelDay}
      {read === null && <CalendarStatus message={CALENDAR_STATUS_COPY.availabilityFailed} />}
      {grid ?? list}
      {scoped ? <ScopedNode nodes={{ all: bookings, teach: null, play: null }} /> : bookings}
    </div>
  )
  const hasItems = !week && days[0]?.items.some((i) => !i.cancelled)
  const frame = { actions: header, tabs: tabs(dayInView), nav: dateControls(state, nav.today, week, week ? title : days[0]?.title ?? title, new Set(hasItems ? [state.date] : [])) }
  return (
    <>
      <RememberView view={state.view} />
      {marker
        ? <DayScopeProvider key={marker} scopes={scopes} signature={marker} frame={frame}>{body}</DayScopeProvider>
        : <EmeraldPage title="Calendar" size="calendar" actions={frame.actions} controls={<>{frame.tabs}{frame.nav}</>}>{body}</EmeraldPage>}
    </>
  )
}

type Run = ReturnType<typeof runAs>

async function readAvailability(run: Run, from: string, to: string): Promise<(AvailabilityRead & { revision?: number }) | null> {
  try {
    return await run('availability.days', { from, to, role: 'private' })
  } catch (error) {
    if (!(error instanceof AppError) || (error.details as { reason?: string } | undefined)?.reason !== 'role_not_offered') return null
  }
  try {
    return await run('availability.days', { from, to })
  } catch {
    return null
  }
}

function dateControls(state: CalendarState, today: string, week: boolean, title: string, marked: ReadonlySet<string>) {
  const step = week ? 7 : 1
  const hop = (to: string) => (inCalendarRange(to, today) ? calendarHref({ ...state, date: to }) : null)
  const nav = <Nav title={title} prev={hop(addDays(state.date, -step))} next={hop(addDays(state.date, step))} today={null} tabular />
  return week ? nav : <div className="space-y-2"><DayStrip date={state.date} today={today} marked={marked} />{nav}</div>
}
