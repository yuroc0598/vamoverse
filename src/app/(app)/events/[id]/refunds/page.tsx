import { BackLink } from '@/components/back-to-me'
import { Avatar } from '@/components/avatar'
import { REFUNDS_COPY as R } from '@/lib/format'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getEventRefunds } from '@/api/sdk.gen'
import { RefundMarkSentButton } from './refund-mark-sent'

export default async function RefundsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  await requireOnboarded()
  const refunds = await orNotFound(ask(getEventRefunds, { path: { eventId: id } }))
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink href={`/events/${refunds.eventId}/signups`} label={R.signupsExports} />
      <div>
        <h1 className="text-3xl font-bold">{R.title}</h1>
        <p className="text-sm text-muted-foreground">{refunds.title}</p>
      </div>
      {refunds.days.map((day, index) => (
        <p key={day.dayId ?? `whole-${index}`} className="text-[15px] font-medium text-[#1D2124]">{day.headline}</p>
      ))}
      <ul className="divide-y overflow-hidden rounded-2xl border bg-white shadow-sm">
        {refunds.rows.map((row) => (
          <li key={row.registrationId} className="flex items-center gap-3 px-4 py-3">
            <Avatar name={row.playerName} photoUrl={row.photoUrl} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px] font-medium text-[#1D2124]">{row.playerName}</span>
              <span className="block break-words text-[13px] text-[#61686B]">{row.line}</span>
            </span>
            {row.markSent && (
              <span className="shrink-0">
                <RefundMarkSentButton mark={row.markSent} parentName={row.parentName} />
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
