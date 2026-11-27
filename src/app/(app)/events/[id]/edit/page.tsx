import { redirect } from 'next/navigation'
import { PageHeader } from '@/components/page'
import { EventForm } from '@/components/events/event-form'
import { todayIn } from '@/lib/time'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

export default async function EditEventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [detail, defaults] = await Promise.all([orNotFound(run('events.get', { eventId: id })), run('events.newDefaults', {})])
  if (!detail.permissions.canEditEvent) redirect(`/events/${id}`)
  const { event, days, options } = detail
  const dateOf = new Map(days.map((d) => [d.id, d.date]))
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title={`Edit ${event.title}`} />
      <EventForm defaults={defaults} today={todayIn(event.timezone)} initial={{
        eventId: event.id, kind: event.kind, title: event.title, description: event.description, audience: event.audience, courtId: event.courtId,
        locationName: event.courtId ? null : event.locationName, locationNote: event.locationNote, methods: event.methods, capacity: event.capacity,
        ageMin: event.ageMin, ageMax: event.ageMax, level: event.level, signupDeadline: event.signupDeadline ? new Date(event.signupDeadline).toISOString() : null,
        refund: event.refund, listed: event.listed, days: days.map((d) => d.date),
        options: options.map((o) => ({ id: o.id, label: o.label, priceCents: o.priceCents, earlyPriceCents: o.earlyPriceCents, earlyUntil: o.earlyUntil, dates: o.dayIds.map((d) => dateOf.get(d)!).sort(),
          capacity: o.capacity === event.capacity && !o.division ? null : o.capacity, division: o.division })),
      }} />
    </div>
  )
}
