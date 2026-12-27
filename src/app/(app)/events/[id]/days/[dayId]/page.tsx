import Link from 'next/link'
import { ChosenDay } from '@/components/chosen-day'
import { PageHeader } from '@/components/page'
import { formatDateTime, formatSessionRange } from '@/lib/time'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { getCoachSession, getEventAttendance, getHostedEvent, listEventRegistrations } from '@/api/sdk.gen'
import { EVENT_NOUNS } from '@/lib/events-format'
import { AllCameButton } from '@/components/all-came-button'
import { DayPlayerRow } from './day-player-row'
import { firstName } from '@/lib/move-format'
import { DayMoveButton } from './day-move-button'
import { DayCancelFlow, MoveAnswerSection } from '@/app/(app)/sessions/[id]/session-manage'
import { CampDayCancelFlow } from '../../signups'
import { clashOf } from '@/components/event-cards'
import { campDayNumberOf } from '@/lib/cancel-question'
import { originBack } from '@/lib/return-origin'

export default async function AttendancePage({ params, searchParams }: { params: Promise<{ id: string; dayId: string }>; searchParams: Promise<{ from?: string }> }) {
  const { id, dayId } = await params
  const { from } = await searchParams
  await requireOnboarded()
  const [detail, sheet, daySession] = await Promise.all([orNotFound(ask(getHostedEvent, { path: { eventId: id } })), orNotFound(ask(getEventAttendance, { path: { eventId: id, dayId } })), ask(getCoachSession, { path: { sessionId: dayId } }).catch(() => null)])
  const rows = detail.permissions.canViewSignups ? await everything(listEventRegistrations, { path: { eventId: id }, query: { dayId } as unknown as { optionId?: string; limit?: number; cursor?: string } }).catch(() => []) : []
  const now = new Date()
  const started = new Date(sheet.day.startsAt) <= now
  const bookerOf = (registrationId: string) => rows.find((r) => r.registrationId === registrationId)?.bookerName ?? ''
  const markPaidOf = (registrationId: string) => {
    const row = rows.find((r) => r.registrationId === registrationId)
    return row?.actions.markPaid && row.markPaidConfirm
      ? { confirm: row.markPaidConfirm, methods: row.markPaidMethods, preferred: row.markPaidMethod, label: row.markPaidLabel, seenCents: row.gotItCents }
      : null
  }
  const canTakeOff = (registrationId: string) => {
    const row = rows.find((r) => r.registrationId === registrationId)
    return detail.event.kind === 'camp' && Boolean(row?.actions.remove || row?.actions.withdraw)
  }
  const siblingsOf = (registrationId: string) => {
    const booker = bookerOf(registrationId)
    const onDay = new Set(sheet.rows.map((r) => r.registrationId))
    return rows.filter((r) => r.registrationId !== registrationId && !r.closed && r.bookerName === booker && onDay.has(r.registrationId)).map((r) => firstName(r.playerName))
  }
  const clash = clashOf(daySession)
  const event = { href: `/events/${id}`, label: `Back to the ${EVENT_NOUNS[detail.event.kind]}` }
  const origin = originBack(from, event)
  const back = origin === event ? event : { href: origin.href, label: `Back to ${origin.label}` }
  const day = detail.days.find((d) => d.id === dayId)
  const asked = detail.event.kind === 'camp' && day?.moveRequest?.state === 'open' ? day.moveRequest : null
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title={detail.event.title} description={formatSessionRange(sheet.day.startsAt, sheet.day.endsAt, detail.event.timezone)}
        actions={<div className="flex items-center gap-3">
          {sheet.rows.some((r) => r.status === null) && started && <AllCameButton target={{ eventId: id, dayId }} />}
          {detail.event.kind === 'camp' && !asked && sheet.day.status === 'scheduled' && (
            <DayMoveButton eventId={id} dayId={dayId} startsAt={sheet.day.startsAt} endsAt={sheet.day.endsAt}
              place={detail.event.locationName ?? ''} timezone={detail.event.timezone} />
          )}
          <Link href={back.href} className="text-sm underline">{back.label}</Link>
        </div>} />
      {sheet.day.status === 'cancelled' && <ChosenDay day={sheet.day} timeZone={detail.event.timezone} />}
      {clash && <p className="text-sm font-semibold text-emerald-pearl-alert-red">{clash}</p>}
      {asked && day && (
        <MoveAnswerSection key={asked.changeId} card={asked} sessionKind="camp"
          target={{ eventId: id, dayId, sessionKind: 'camp', current: { startsAt: day.startsAt.toISOString(), endsAt: day.endsAt.toISOString(), place: detail.event.locationName ?? '', timezone: detail.event.timezone }, repeats: false }} />
      )}
      {sheet.rows.length === 0 ? <p className="text-sm text-muted-foreground">No one is signed up for this day.</p> : (
        <ul className="divide-y rounded-xl border bg-white">
          {sheet.rows.map((r) => (
            <DayPlayerRow key={r.registrationId} registrationId={r.registrationId} playerName={r.playerName} playerFirst={firstName(r.playerName)}
              bookerFirst={firstName(bookerOf(r.registrationId)) || bookerOf(r.registrationId)} campTitle={detail.event.title} timeZone={detail.event.timezone} entryDayId={dayId}
              siblings={siblingsOf(r.registrationId)} noPhotos={r.noPhotos} status={r.status} canTakeOff={canTakeOff(r.registrationId)}
              canRemind={Boolean(rows.find((x) => x.registrationId === r.registrationId)?.actions.remind)} markPaid={markPaidOf(r.registrationId)} started={started} />
          ))}
        </ul>
      )}
      {detail.permissions.canCancel && sheet.day.status === 'scheduled' && (
        <details className="rounded-2xl border bg-white p-5 shadow-sm">
          <summary className="cursor-pointer font-semibold">Cancellation options</summary>
          <div className="mt-4 flex flex-wrap gap-2">
            <CampDayCancelFlow eventId={id} dayId={dayId} label="this camp day" title={detail.event.title} timeZone={detail.event.timezone} dayNumber={campDayNumberOf(detail.days, dayId, detail.event.timezone)} />
            <DayCancelFlow date={sheet.day.date} dayLabel={formatDateTime(sheet.day.startsAt, detail.event.timezone, { hour: undefined, minute: undefined })} timeZone={detail.event.timezone} />
          </div>
        </details>
      )}
    </div>
  )
}
