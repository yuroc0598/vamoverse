import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { AddMenu, CalendarCard } from '@/components/calendar-card'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { addDays } from '@/lib/time'
import { cn } from '@/lib/utils'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

export default async function CalendarWeekPage({ params }: { params: Promise<{ start: string }> }) {
  const actor = await requireProviderPage()
  const { start } = await params
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(start))) notFound()
  const run = runAs(actor)
  const [{ title, days }, nav] = await Promise.all([run('calendar.days', { from: start, to: addDays(start, 6) }), run('coach.nav', {})])
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex items-center justify-between">
        <Link href={`/calendar/week/${addDays(start, -7)}`} className="rounded-lg p-2 hover:bg-gray-100" aria-label="Previous week"><ChevronLeft className="h-5 w-5" aria-hidden /></Link>
        <h1 className="text-2xl font-bold">{title}</h1>
        <Link href={`/calendar/week/${addDays(start, 7)}`} className="rounded-lg p-2 hover:bg-gray-100" aria-label="Next week"><ChevronRight className="h-5 w-5" aria-hidden /></Link>
      </div>
      {days.map((d) => (
        <section key={d.date} className={cn(d.isToday && 'rounded-2xl bg-clay-50 p-3')}>
          <div className="mb-2 flex items-center justify-between">
            <h2 className={cn('text-sm font-semibold', d.isToday ? 'text-clay-700' : 'text-muted-foreground')}>{d.title}</h2>
            {d.addStart && <AddMenu items={nav.add} start={d.addStart} small />}
          </div>
          {d.items.length ? <div className="space-y-2">{d.items.map((i) => <CalendarCard key={i.id} item={i} />)}</div> : <p className="text-sm text-muted-foreground">{COACH_CALENDAR_COPY.free}</p>}
        </section>
      ))}
    </div>
  )
}
