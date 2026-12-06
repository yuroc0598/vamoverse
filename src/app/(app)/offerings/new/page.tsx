import { BackLink } from '@/components/back-to-me'
import { OfferingForm } from '@/components/offering-form'
import { validCalendarOrigin } from '@/lib/calendar-origin'
import { studentOptions } from '@/lib/student-label'
import { ME_TABS_COPY, NEW_OFFERING_COPY, OFFERING_KINDS, type OfferingKind } from '@/lib/format'
import { PageHeader } from '@/components/page'
import { todayIn, zonedToUtc } from '@/lib/time'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

const startFor = (addStart: { date: string; time: string } | null, time: string | undefined, timeZone: string, fallback: { date: string; time: string }) => {
  if (!addStart) return fallback
  const wanted = time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null
  return { date: addStart.date, time: wanted && zonedToUtc(addStart.date, wanted, timeZone).getTime() > Date.now() ? wanted : addStart.time }
}

export default async function NewOfferingPage({ searchParams }: { searchParams: Promise<{ kind?: string; date?: string; time?: string; for?: string; from?: string }> }) {
  const actor = await requireProviderPage()
  const query = await searchParams
  const kind = query.kind
  const calendarBack = kind === 'hitting' ? validCalendarOrigin(query.from) : null
  const run = runAs(actor)
  const [settings, courts, clients] = await Promise.all([run('provider.settings', {}), run('courts.list', {}), run('clients.list', {})])
  const day = query.date && /^\d{4}-\d{2}-\d{2}$/.test(query.date) ? await run('calendar.days', { from: query.date, to: query.date }).catch(() => null) : null
  const dayStart = day?.days[0]?.addStart ?? null
  return (
    <div className="mx-auto max-w-2xl">
      {calendarBack && <div className="mb-3"><BackLink href={calendarBack} label={ME_TABS_COPY.calendar} /></div>}
      <PageHeader title={kind === 'hitting' ? NEW_OFFERING_COPY.hitting : NEW_OFFERING_COPY.lesson} description={kind === 'hitting' ? undefined : NEW_OFFERING_COPY.lessonHint} />
      <OfferingForm settings={settings} courts={courts} today={todayIn(settings.timezone)} start={startFor(dayStart, query.time, settings.timezone, settings.defaultStart)} students={studentOptions(clients)} initialPlayerId={query.for} initialKind={kind && (OFFERING_KINDS as readonly string[]).includes(kind) ? kind as OfferingKind : undefined} />
    </div>
  )
}
