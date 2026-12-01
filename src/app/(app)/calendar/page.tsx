import Link from 'next/link'
import { cookies, headers } from 'next/headers'
import { userAgent } from 'next/server'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { CoachSetupCard } from '@/components/coach-setup-card'
import { CancelDay } from '@/components/cancel-day'
import { AddMenu, CalendarCard, Segments } from '@/components/calendar-card'
import { PageHeader } from '@/components/page'
import { PlayerBookings } from '@/components/player-bookings'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { CALENDAR_VIEW_COOKIE, CALENDAR_VIEW_LABELS, WEEK_START, calendarHref, calendarState, inCalendarRange, type CalendarState, type CalendarView } from '@/lib/calendar-view'
import { addDays, todayIn } from '@/lib/time'
import { cn } from '@/lib/utils'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded, requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { weekStartOf } from '@/server/modules/calendar/coach'
import { RememberView } from './remember-view'

const PLAYER_VIEWS: readonly CalendarView[] = ['list']
const COACH_VIEWS: readonly CalendarView[] = ['day', 'week']

type Params = { view?: string; date?: string; who?: string }

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Params> }) {
  const actor = await requireOnboarded()
  const params = await searchParams
  const saved = (await cookies()).get(CALENDAR_VIEW_COOKIE)?.value
  if (actor.providerId) return <CoachCalendar params={params} saved={saved} />
  const state = calendarState(params, { today: todayIn(await viewerTimeZone()), saved, fallback: 'list', available: PLAYER_VIEWS })
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <RememberView view={state.view} />
      <PageHeader title="Calendar" />
      <PlayerBookings actor={actor} />
    </div>
  )
}

async function CoachCalendar({ params, saved }: { params: Params; saved: string | undefined }) {
  const actor = await requireProviderPage()
  const run = runAs(actor)
  const [nav, setup, todo, requestHeaders] = await Promise.all([run('coach.nav', {}), run('coach.setup', {}), run('coach.todo', {}), headers()])
  const fallback = userAgent({ headers: requestHeaders }).device.type === 'mobile' ? 'day' : 'week'
  const state = calendarState(params, { today: nav.today, saved, fallback, available: COACH_VIEWS })
  const week = state.view === 'week'
  const from = week ? weekStartOf(state.date, WEEK_START) : state.date
  const { days, title } = await run('calendar.days', { from, to: week ? addDays(from, 6) : from })
  const step = week ? 7 : 1
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <RememberView view={state.view} />
      <PageHeader title="Calendar" actions={<>
        <Segments options={COACH_VIEWS.map((v) => ({ href: calendarHref({ ...state, view: v }), label: CALENDAR_VIEW_LABELS[v], active: v === state.view }))} />
        <AddMenu items={nav.add} />
      </>} />
      {setup && <CoachSetupCard setup={setup} />}
      {todo && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{todo.title}</h2>
          <ul className="space-y-2">
            {todo.rows.map((r, i) => (
              <li key={`${r.kind}-${r.bookingId ?? r.registrationId ?? i}`}>
                <Link href={r.href} className="flex items-center justify-between gap-3 rounded-xl border bg-white p-3 text-sm hover:border-clay-500">
                  <span>{r.text}</span>
                  {r.actionLabel && <span className="shrink-0 font-medium text-court-500">{r.actionLabel}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <DateNav state={state} today={nav.today} step={step} title={week ? title : days[0]?.title ?? title} />
      {!week && state.date >= nav.today && days[0]?.items.some((i) => !i.cancelled && !i.open) && <div className="flex justify-end"><CancelDay date={state.date} size="sm" /></div>}
      {days.map((d) => (
        <section key={d.date} className={cn(week && d.isToday && 'rounded-2xl bg-clay-50 p-3')}>
          {week && (
            <div className="mb-2 flex items-center justify-between">
              <h2 className={cn('text-sm font-semibold', d.isToday ? 'text-clay-700' : 'text-muted-foreground')}>{d.title}</h2>
              {d.addStart && <AddMenu items={nav.add} start={d.addStart} small />}
            </div>
          )}
          {d.items.length ? <div className="space-y-2">{d.items.map((i) => <CalendarCard key={i.id} item={i} />)}</div>
            : <p className={cn('text-sm text-muted-foreground', !week && 'rounded-xl border border-dashed bg-white p-4')}>{week ? COACH_CALENDAR_COPY.free : d.emptyText}</p>}
        </section>
      ))}
    </div>
  )
}

function DateNav({ state, today, step, title }: { state: CalendarState; today: string; step: number; title: string }) {
  const prev = addDays(state.date, -step)
  const next = addDays(state.date, step)
  const arrow = 'rounded-lg p-2 hover:bg-gray-100'
  return (
    <div className="flex items-center justify-between gap-2">
      {inCalendarRange(prev, today)
        ? <Link href={calendarHref({ ...state, date: prev })} className={arrow} aria-label="Earlier"><ChevronLeft className="h-5 w-5" aria-hidden /></Link>
        : <span className={cn(arrow, 'opacity-30')} aria-hidden><ChevronLeft className="h-5 w-5" /></span>}
      <h2 className="text-center text-lg font-semibold">{title}</h2>
      <div className="flex items-center gap-1">
        <Link href={calendarHref({ ...state, date: today })} className="rounded-lg px-3 py-1.5 text-sm font-medium text-court-500 hover:bg-gray-100">Today</Link>
        {inCalendarRange(next, today)
          ? <Link href={calendarHref({ ...state, date: next })} className={arrow} aria-label="Later"><ChevronRight className="h-5 w-5" aria-hidden /></Link>
          : <span className={cn(arrow, 'opacity-30')} aria-hidden><ChevronRight className="h-5 w-5" /></span>}
      </div>
    </div>
  )
}
