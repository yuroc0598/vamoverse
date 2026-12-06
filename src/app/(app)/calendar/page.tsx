import Link from 'next/link'
import { cookies, headers } from 'next/headers'
import { userAgent } from 'next/server'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { CoachSetupCard } from '@/components/coach-setup-card'
import { TodoStrip } from '@/components/todo-strip'
import { TODO_TITLE } from '@/lib/format'
import { CancelDay } from '@/components/cancel-day'
import { AddMenu, CalendarCard, CalendarHeader, Segments, calendarItemHref } from '@/components/calendar-card'
import { CalendarGrid } from '@/components/calendar-grid/calendar-grid'
import { CalendarStatus } from '@/components/calendar-day/calendar-status'
import { DayScopeProvider, ScopedNode } from '@/components/calendar-day/day-scope'
import { CALENDAR_STATUS_COPY, mustRethrow } from '@/lib/calendar-status'
import { inScope, type DayScopeKey } from '@/lib/calendar-day-scope'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import { gridFrom, type SourceDay } from '@/lib/calendar-grid/read'
import { gridPermissions } from '@/lib/calendar-grid/permissions'
import { PageHeader } from '@/components/page'
import { PlayerBookings } from '@/components/player-bookings'
import { AGENDA_SPAN } from '@/lib/calendar-agenda'
import { weekDatesOf } from '@/lib/calendar-days'
import { monthEnd, monthStart } from '@/lib/calendar-month'
import { todayOffScreen } from '@/lib/calendar-today'
import { scopeOf } from '@/lib/calendar-scope'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { calendarCourtsHref } from '@/lib/calendar-courts'
import { calendarGapHref } from '@/lib/calendar-gap'
import { calendarOrigin, originCards, originPath, originScope } from '@/lib/calendar-origin'
import { CALENDAR_VIEW_COOKIE, CALENDAR_VIEW_LABELS, WEEK_START, calendarHref, calendarState, inCalendarRange, type CalendarState, type CalendarView } from '@/lib/calendar-view'
import { addDays, todayIn } from '@/lib/time'
import { cn } from '@/lib/utils'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { calendarScopeMarker } from '@/server/auth/calendar-scope'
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

type Params = { view?: string; date?: string; who?: string }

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
  const state = calendarState(params, { today, saved, fallback: 'list', available: PLAYER_VIEWS })
  const run = runAs(actor)
  const week = weekDatesOf(state.date)
  const range = state.view === 'list' ? { from: today, to: addDays(today, AGENDA_SPAN - 1) }
    : state.view === 'month' ? { from: monthStart(state.date), to: monthEnd(state.date) } : { from: week[0], to: week[6] }
  const [todo, list] = await Promise.all([run('todo.list', {}), run('calendar.list', { ...range, timezone: zone })])
  const origin = calendarOrigin({ view: state.view, date: state.date, who: null })
  const scope = originScope(await scopeFor(actor.userId, list), origin)
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <RememberView view={state.view} />
      <PageHeader light title="Calendar" />
      {state.view === 'day' && <TodoStrip title={TODO_TITLE} cards={originCards(todo.cards, origin)} />}
      <Segments light full options={PLAYER_VIEWS.map((v) => ({ href: calendarHref({ view: v, date: v === 'list' ? undefined : state.date }), label: CALENDAR_VIEW_LABELS[v], active: v === state.view }))} />
      <CalendarContent key={scope.signature} scope={scope} mode={state.view} zone={zone} date={state.date} />
      <PlayerBookings actor={actor} extrasOnly />
    </div>
  )
}

async function CoachCalendar({ params, saved }: { params: Params; saved: string | undefined }) {
  const actor = await requireProviderPage()
  const run = runAs(actor)
  const [nav, setup, todo, requestHeaders] = await Promise.all([run('coach.nav', {}), run('coach.setup', {}), run('todo.list', {}), headers()])
  const fallback = userAgent({ headers: requestHeaders }).device.type === 'mobile' ? 'day' : 'week'
  const state = calendarState(params, { today: nav.today, saved, fallback, available: COACH_VIEWS })
  const header = <CalendarHeader today={todayOffScreen(state.view, state.date, nav.today) ? calendarHref({ ...state, date: nav.today }) : null} addItems={nav.add} addOrigin={calendarOrigin(state)} moreItems={[{ href: calendarCourtsHref(state), label: COACH_CALENDAR_COPY.courts }, { href: calendarGapHref(state), label: COACH_CALENDAR_COPY.gap }]} moreLook="coach" />
  const tabs = (dayInView: string) => (
    <Segments light full options={COACH_VIEWS.map((v) => ({ href: calendarHref({ view: v, date: v === 'day' ? dayInView : state.date }), label: CALENDAR_VIEW_LABELS[v], active: v === state.view }))} />
  )
  if (state.view === 'list') {
    const zone = await viewerTimeZone()
    const today = todayIn(zone)
    const scope = originScope(await scopeFor(actor.userId, await run('calendar.list', { from: today, to: addDays(today, AGENDA_SPAN - 1), timezone: zone })), calendarOrigin(state))
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <RememberView view={state.view} />
        {header}
        {setup && <CoachSetupCard setup={setup} />}
        {tabs(state.date)}
        <CalendarContent key={scope.signature} scope={scope} mode="list" zone={zone} date={today} />
      </div>
    )
  }
  if (state.view === 'month') {
    const zone = await viewerTimeZone()
    const scope = originScope(await scopeFor(actor.userId, await run('calendar.list', { from: monthStart(state.date), to: monthEnd(state.date), timezone: zone })), calendarOrigin(state))
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <RememberView view={state.view} />
        {header}
        {setup && <CoachSetupCard setup={setup} />}
        {tabs(state.date)}
        <CalendarContent key={scope.signature} scope={scope} mode="month" zone={zone} date={state.date} hideToday />
      </div>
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
      <div className="mx-auto max-w-3xl space-y-6">
        <RememberView view={state.view} />
        {header}
        {setup && <CoachSetupCard setup={setup} />}
        {!week && <TodoStrip title={TODO_TITLE} cards={originCards(todo.cards, calendarOrigin(state))} />}
        {tabs(week ? (nav.today >= from && nav.today <= to ? nav.today : from) : state.date)}
        <DateNav state={state} today={nav.today} step={week ? 7 : 1} title={week ? weekRangeText(from, to) : state.date} />
        <CalendarStatus message={CALENDAR_STATUS_COPY.loadFailed} />
      </div>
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
  const step = week ? 7 : 1
  const dayInView = week ? (nav.today >= from && nav.today <= addDays(from, 6) ? nav.today : from) : state.date
  const listFor = (scope: DayScopeKey, availabilityKnown = true) => (
    <>
      {days.map((d) => {
        const items = d.items.filter((i) => inScope(scope, i.side))
        return (
          <section key={d.date} className={cn(week && d.isToday && 'rounded-2xl bg-clay-50 p-3')}>
            {week && (
              <div className="mb-2 flex items-center justify-between">
                <h2 className={cn('text-sm font-semibold', d.isToday ? 'text-clay-700' : 'text-muted-foreground')}>{d.title}</h2>
                {d.addStart && scope !== 'play' && availabilityKnown && <AddMenu items={nav.add} start={d.addStart} small />}
              </div>
            )}
            {items.length ? <div className="space-y-2">{items.map((i) => <CalendarCard key={i.id} item={i} origin={calendarOrigin(state)} />)}</div>
              : <p className={cn('text-sm text-muted-foreground', !week && 'rounded-xl border border-dashed bg-white p-4')}>{!availabilityKnown || scope !== 'all' ? CALENDAR_STATUS_COPY.nothingBooked : week ? COACH_CALENDAR_COPY.free : d.emptyText}</p>}
          </section>
        )
      })}
    </>
  )
  const scoped = scopes.length > 1
  const availabilityKnown = read !== null
  const list = scoped ? <ScopedNode nodes={{ all: listFor('all', availabilityKnown), teach: listFor('teach', availabilityKnown), play: listFor('play', availabilityKnown) }} /> : listFor('all', availabilityKnown)
  const grid = gridOk && read ? (
    <CalendarGrid key={`${state.view}:${from}`} view={week ? 'week' : 'day'} dates={dates} read={read} sources={sources} today={nav.today} fallback={list} dayHrefs={Object.fromEntries(dates.map((date) => [date, calendarHref({ ...state, view: 'day', date })]))} />
  ) : null
  const cancelDay = read !== null && !week && state.date >= nav.today && days[0]?.items.some((i) => !i.cancelled && !i.open)
    ? <div className="flex justify-end"><CancelDay date={state.date} size="sm" /></div> : null
  const bookings = <PlayerBookings actor={actor} compact />
  const auth = await resolveAuth()
  const marker = auth ? calendarScopeMarker(auth.authSessionKey, actor.userId, scopes) : null
  const body = (
    <>
      <DateNav state={state} today={nav.today} step={step} title={week ? title : days[0]?.title ?? title} />
      {scoped ? <ScopedNode nodes={{ all: cancelDay, teach: cancelDay, play: null }} /> : cancelDay}
      {read === null && <CalendarStatus message={CALENDAR_STATUS_COPY.availabilityFailed} />}
      {grid ?? list}
      {scoped ? <ScopedNode nodes={{ all: bookings, teach: null, play: null }} /> : bookings}
    </>
  )
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <RememberView view={state.view} />
      {header}
      {setup && <CoachSetupCard setup={setup} />}
      {!week && <TodoStrip title={TODO_TITLE} cards={originCards(todo.cards, calendarOrigin(state))} />}
      {tabs(dayInView)}
      {marker ? <DayScopeProvider key={marker} scopes={scopes} signature={marker}>{body}</DayScopeProvider> : body}
    </div>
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

function DateNav({ state, today, step, title }: { state: CalendarState; today: string; step: number; title: string }) {
  const prev = addDays(state.date, -step)
  const next = addDays(state.date, step)
  const arrow = 'flex h-11 w-11 items-center justify-center rounded-lg text-clay-500 hover:bg-gray-100'
  return (
    <div className="flex items-center justify-between gap-2">
      {inCalendarRange(prev, today)
        ? <Link href={calendarHref({ ...state, date: prev })} className={arrow} aria-label="Earlier"><ChevronLeft className="h-5 w-5" aria-hidden /></Link>
        : <span className={cn(arrow, 'opacity-30')} aria-hidden><ChevronLeft className="h-5 w-5" /></span>}
      <h2 className="text-center text-[1.06rem] font-bold tracking-[-0.02em] tabular-nums">{title}</h2>
      {inCalendarRange(next, today)
        ? <Link href={calendarHref({ ...state, date: next })} className={arrow} aria-label="Later"><ChevronRight className="h-5 w-5" aria-hidden /></Link>
        : <span className={cn(arrow, 'opacity-30')} aria-hidden><ChevronRight className="h-5 w-5" /></span>}
    </div>
  )
}
