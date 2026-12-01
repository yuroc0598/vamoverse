import { redirect } from 'next/navigation'
import { PageHeader } from '@/components/page'
import { EventForm } from '@/components/events/event-form'
import { addDays, laterDate, todayIn } from '@/lib/time'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

export default async function NewEventPage({ searchParams }: { searchParams: Promise<{ kind?: string; date?: string }> }) {
  const query = await searchParams
  const kind = query.kind === 'match' ? 'match' : 'camp'
  const actor = await requireOnboarded()
  const defaults = await runAs(actor)('events.newDefaults', {})
  if (!defaults.canCreate) redirect('/events')
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title={kind === 'match' ? 'New tournament' : 'New camp'} description="Saved as a draft; publish it when it’s ready." />
      <EventForm defaults={defaults} today={todayIn(defaults.timezone)} kind={kind} startOn={laterDate(query.date, addDays(todayIn(defaults.timezone), -1))} />
    </div>
  )
}
