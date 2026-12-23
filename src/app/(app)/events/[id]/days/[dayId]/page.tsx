import Link from 'next/link'
import { PageHeader } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { formatSessionRange } from '@/lib/time'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getEventAttendance, getHostedEvent } from '@/api/sdk.gen'
import { AttendanceToggle } from '../../signups'
import { EVENT_NOUNS } from '@/lib/events-format'
import { AllCameButton } from '@/components/all-came-button'

export default async function AttendancePage({ params }: { params: Promise<{ id: string; dayId: string }> }) {
  const { id, dayId } = await params
  await requireOnboarded()
  const [detail, sheet] = await Promise.all([orNotFound(ask(getHostedEvent, { path: { eventId: id } })), orNotFound(ask(getEventAttendance, { path: { eventId: id, dayId } }))])
  const now = new Date()
  const started = new Date(sheet.day.startsAt) <= now
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title={detail.event.title} description={formatSessionRange(sheet.day.startsAt, sheet.day.endsAt, detail.event.timezone)}
        actions={<div className="flex items-center gap-3">
          {sheet.rows.some((r) => r.status === null) && started && <AllCameButton target={{ eventId: id, dayId }} />}
          <Link href={`/events/${id}`} className="text-sm underline">{`Back to the ${EVENT_NOUNS[detail.event.kind]}`}</Link>
        </div>} />
      {sheet.rows.length === 0 ? <p className="text-sm text-muted-foreground">No one is signed up for this day.</p> : (
        <ul className="divide-y rounded-xl border bg-white">
          {sheet.rows.map((r) => (
            <li key={r.registrationId} className="flex items-center justify-between gap-3 p-3 text-sm">
              <span>{r.playerName} {r.noPhotos && <Badge variant="error" className="ml-1">No photos</Badge>}</span>
              <AttendanceToggle registrationId={r.registrationId} dayId={dayId} status={r.status} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
