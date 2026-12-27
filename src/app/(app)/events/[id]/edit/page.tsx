import { redirect } from 'next/navigation'
import { BackLink } from '@/components/back-to-me'
import { EventForm } from '@/components/events/event-form'
import { timePart24, todayIn } from '@/lib/time'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getEventDefaults, getHostedEvent } from '@/api/sdk.gen'

export default async function EditEventPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ missing?: string; keys?: string }> }) {
  const { id } = await params
  const { missing, keys } = await searchParams
  await requireOnboarded()
  const [detail, defaults] = await Promise.all([orNotFound(ask(getHostedEvent, { path: { eventId: id } })), ask(getEventDefaults)])
  if (!detail.permissions.canEditEvent) redirect(`/events/${id}`)
  const { event, days, options } = detail
  const dateOf = new Map(days.map((d) => [d.id, d.date]))
  const timePart = (d: Date) => timePart24(d, event.timezone)
  const pricing = event.pricing.mode === 'options' ? null : {
    mode: event.pricing.mode,
    figureCents: event.pricing.mode === 'full' ? (options[0]?.currentPriceCents ?? 0) : (event.pricing.pricePerDayCents ?? 0),
  }
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <BackLink href={`/events/${event.id}`} label={event.title} round />
        <div>
          <h1 className="text-lg font-bold">{event.status === 'draft' ? (event.kind === 'match' ? 'New tournament' : 'New camp') : 'Edit'}</h1>
          <p className="text-sm text-muted-foreground">{event.status === 'draft' ? (event.kind === 'match' ? 'Draft · not visible to players' : 'Draft · not visible to families') : event.title}</p>
        </div>
      </div>
      <EventForm defaults={defaults} today={todayIn(event.timezone)} missing={missing ?? null} missingKeys={keys ? keys.split(',') : null} signedUpCount={detail.counts?.confirmed ?? 0} initial={{
        eventId: event.id, timezone: event.timezone, kind: event.kind, title: event.title, description: event.description, audience: event.audience, courtId: event.courtId,
        locationName: event.courtId ? null : event.locationName, locationNote: event.locationNote, methods: event.methods, capacity: event.capacity,
        ageMin: event.ageMin, ageMax: event.ageMax, level: event.level, signupDeadline: event.signupDeadline ? new Date(event.signupDeadline).toISOString() : null,
        refund: event.refund, listed: event.listed, days: days.map((d) => d.date),
        startTime: days[0] ? timePart(days[0].startsAt) : '', endTime: days[0] ? timePart(days[0].endsAt) : '',
        bring: event.bring, pricing,
        options: options.map((o) => ({ id: o.id, label: o.label, priceCents: o.priceCents, earlyPriceCents: o.earlyPriceCents, earlyUntil: o.earlyUntil, dates: o.dayIds.map((d) => dateOf.get(d)!).sort(),
          capacity: o.groupCapacity, division: o.division })),
        status: event.status,
      }} />
    </div>
  )
}
