import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { BackLink } from '@/components/back-to-me'
import { REFUNDS_COPY as R, THREAD_COPY } from '@/lib/format'
import { signupListSubtitle } from '@/lib/camp-refunds'
import { detailsDaysText } from '@/lib/payment-details'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getEventRefunds, getHostedEvent } from '@/api/sdk.gen'
import { ExportCsvButton } from './export-button'

export default async function SignupsExportsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  await requireOnboarded()
  const d = await orNotFound(ask(getHostedEvent, { path: { eventId: id } }))
  if (!d.permissions.canViewSignups) notFound()
  const { event: e } = d
  const refunds = await ask(getEventRefunds, { path: { eventId: id } }).catch(() => null)
  const backLabel = e.kind === 'camp' ? R.campDetails : THREAD_COPY.eventDetails
  const daysText = d.days.length ? detailsDaysText(d.days, e.timezone) : null
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink href={`/events/${e.id}`} label={backLabel} />
      <div>
        <h1 className="text-3xl font-bold">{R.signupsExports}</h1>
        <p className="text-sm text-muted-foreground">{e.title}</p>
      </div>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-white shadow-sm">
        <li>
          <Link href={`/events/${e.id}/signups/list`} className="flex min-h-[64px] items-center justify-between gap-3 px-4 py-2">
            <span className="min-w-0">
              <span className="block truncate text-[16px] font-medium text-[#1D2124]">{R.signupList}</span>
              <span className="block truncate text-[13px] text-[#61686B]">{signupListSubtitle(d.counts.confirmed, daysText, e.kind)}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        </li>
        <li>
          <ExportCsvButton eventId={e.id} />
        </li>
        {refunds?.refundsLine && (
          <li>
            <Link href={`/events/${e.id}/refunds`} className="flex min-h-[64px] items-center justify-between gap-3 px-4 py-2">
              <span className="min-w-0">
                <span className="block truncate text-[16px] font-medium text-[#1D2124]">{R.title}</span>
                <span className="block truncate text-[13px] text-[#61686B]">{refunds.refundsLine}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        )}
      </ul>
    </div>
  )
}
