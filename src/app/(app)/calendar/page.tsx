import Link from 'next/link'
import { CoachSetupCard } from '@/components/coach-setup-card'
import { cookies } from 'next/headers'
import { AddMenu, CalendarCard, Segments } from '@/components/calendar-card'
import { PageHeader } from '@/components/page'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { addDays } from '@/lib/time'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { weekStartOf } from '@/server/modules/calendar/coach'
import { RememberView } from './remember-view'

const WEEKS = 8
const WEB_WEEK_START = 0

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ view?: string; from?: string }> }) {
  const actor = await requireProviderPage()
  const run = runAs(actor)
  const params = await searchParams
  const saved = (await cookies()).get('calendar_view')?.value
  const view = (params.view ?? saved) === 'week' ? 'week' : 'day'
  const nav = await run('coach.nav', {})
  const setup = actor.providerId ? await run('coach.setup', {}) : null
  const header = (<>
    <PageHeader title="Calendar" actions={<>
      <Segments options={[
        { href: '/calendar?view=day', label: COACH_CALENDAR_COPY.todayAndTomorrow, active: view === 'day' },
        { href: '/calendar?view=week', label: COACH_CALENDAR_COPY.byWeek, active: view === 'week' },
      ]} />
      <AddMenu items={nav.add} />
    </>} />
    {setup && <CoachSetupCard setup={setup} />}
  </>)
  if (view === 'day') {
    const [{ days, today }, todo] = await Promise.all([run('calendar.days', { from: nav.today, to: addDays(nav.today, 1) }), run('coach.todo', {})])
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <RememberView view="day" />
        {header}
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
        {days.map((d) => (
          <section key={d.date}>
            <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{d.title}</h2>
            {d.items.length ? <div className="space-y-2">{d.items.map((i) => <CalendarCard key={i.id} item={i} />)}</div> : <p className="rounded-xl border border-dashed bg-white p-4 text-sm text-muted-foreground">{d.emptyText}</p>}
          </section>
        ))}
        <Link href={`/calendar/week/${weekStartOf(today, WEB_WEEK_START)}`} className="block text-center text-sm font-medium text-court-500 hover:underline">{COACH_CALENDAR_COPY.seeThisWeek} →</Link>
      </div>
    )
  }
  const from = params.from && /^\d{4}-\d{2}-\d{2}$/.test(params.from) && !Number.isNaN(Date.parse(params.from)) ? params.from : nav.today
  const { weeks } = await run('calendar.weeks', { from, count: WEEKS, weekStart: WEB_WEEK_START })
  const first = weeks[0].start
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <RememberView view="week" />
      {header}
      <Link href={`/calendar?view=week&from=${addDays(first, -7 * WEEKS)}`} className="block text-center text-sm font-medium text-court-500 hover:underline">↑ {COACH_CALENDAR_COPY.earlierWeeks}</Link>
      {weeks.map((w) => (
        <Link key={w.start} href={`/calendar/week/${w.start}`} className="block rounded-2xl border bg-white p-4 hover:border-gray-300">
          <div className="font-semibold">{w.title}</div>
          {w.emptyText ? <div className="text-sm text-muted-foreground">{w.emptyText}</div> : (
            <div className="mt-1 space-y-0.5 text-sm">
              {w.hours && <div className="font-medium">{w.hours}</div>}
              {w.counts && <div>{w.counts}</div>}
              {w.notBooked && <div className="text-muted-foreground">{w.notBooked}</div>}
              {w.events && <div className="text-muted-foreground">{w.events}</div>}
            </div>
          )}
        </Link>
      ))}
      <Link href={`/calendar?view=week&from=${addDays(first, 7 * WEEKS)}`} className="block text-center text-sm font-medium text-court-500 hover:underline">Later weeks ↓</Link>
    </div>
  )
}
