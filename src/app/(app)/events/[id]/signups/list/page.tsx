import { notFound } from 'next/navigation'
import { BackLink } from '@/components/back-to-me'
import { EVENT_OPTION_NOUNS, eventYear } from '@/lib/events-format'
import { REFUNDS_COPY as R } from '@/lib/format'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { getHostedEvent, listEventRegistrations } from '@/api/sdk.gen'
import { Signups } from '../../signups'

export default async function SignupListPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  await requireOnboarded()
  const d = await orNotFound(ask(getHostedEvent, { path: { eventId: id } }))
  if (!d.permissions.canViewSignups) notFound()
  const signups = await everything(listEventRegistrations, { path: { eventId: id }, query: {} })
  const { event: e } = d
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink href={`/events/${e.id}/signups`} label={R.signupsExports} />
      <div>
        <h1 className="text-3xl font-bold">{R.signupList}</h1>
        <p className="text-sm text-muted-foreground">{e.title}</p>
      </div>
      <Signups eventId={e.id} optionNoun={EVENT_OPTION_NOUNS[e.kind]} rows={signups} canExport={d.permissions.canExport} canMessage={d.permissions.canMessage} timeZone={e.timezone} eventKind={e.kind} eventYear={eventYear(e.startDate)} optionDays={e.kind === 'camp' ? Object.fromEntries(d.options.map((o) => [o.id, o.dayIds.length])) : undefined} />
    </div>
  )
}
