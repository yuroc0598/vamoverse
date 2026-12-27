import { redirect } from 'next/navigation'
import { BackLink } from '@/components/back-to-me'
import { EventForm } from '@/components/events/event-form'
import { addDays, laterDate, todayIn } from '@/lib/time'
import { isCivilDate } from '@/lib/calendar-origin'
import { ME_TABS_COPY } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getEventDefaults, listHostedEvents } from '@/api/sdk.gen'

export default async function NewEventPage({ searchParams }: { searchParams: Promise<{ kind?: string; date?: string }> }) {
  const query = await searchParams
  const kind = query.kind === 'match' ? 'match' : 'camp'
  await requireOnboarded()
  const defaults = await ask(getEventDefaults)
  if (!defaults.canCreate) redirect('/events')
  const drafts = await ask(listHostedEvents, { query: { scope: 'drafts', kind } })
  const draft = drafts.items.find((e) => e.role !== 'cohost')
  if (draft) redirect(`/events/${draft.id}/edit`)
  const back = query.date && isCivilDate(query.date) ? `/calendar?date=${query.date}` : '/calendar'
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <BackLink href={back} label={ME_TABS_COPY.calendar} round />
        <h1 className="text-lg font-bold">{kind === 'match' ? 'New tournament' : 'New camp'}</h1>
      </div>
      <EventForm defaults={defaults} today={todayIn(defaults.timezone)} kind={kind} startOn={laterDate(query.date, addDays(todayIn(defaults.timezone), -1))} cancelHref={back} />
    </div>
  )
}
