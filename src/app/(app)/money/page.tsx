import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { PageHeader } from '@/components/page'
import { MONEY_LINE_LABELS, MONEY_PAGE_COPY, ME_TABS_COPY } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/server/auth/guards'
import type { ProviderActor } from '@/server/commands/define'
import { YouGetPaid } from './get-paid'
import { HowIGetPaidRow } from './how-i-get-paid-row'
import { LegacyHowForward } from './legacy-how-forward'
import { MoneyLedgerScreen } from './money-ledger-screen'

export default async function MoneyPage({ searchParams }: { searchParams: Promise<{ month?: string; returned?: string }> }) {
  const actor = await requireOnboarded()
  const [{ month }, timeZone] = await Promise.all([searchParams, viewerTimeZone()])
  const isProvider = Boolean(actor.providerId)
  const report = isProvider && month !== undefined
  return (
    <div className={report ? 'mx-auto max-w-3xl space-y-8' : 'mx-auto max-w-3xl space-y-3'}>
      {report ? <Link href="/money" className="text-sm font-medium text-primary">{MONEY_PAGE_COPY.title}</Link> : null}
      {isProvider && <LegacyHowForward />}
      {report ? <PageHeader title={MONEY_PAGE_COPY.title} /> : (
        <div className="flex min-h-11 items-center gap-1.5">
          <Link href="/me" aria-label={ME_TABS_COPY.me} data-log="money.back" className="flex h-11 w-9 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700">
            <ChevronLeft className="h-6 w-6" aria-hidden />
          </Link>
          <h1 className="min-w-0 truncate text-[17px] font-bold">{MONEY_PAGE_COPY.title}</h1>
        </div>
      )}
      {isProvider && <HowIGetPaidRow actor={actor as ProviderActor} />}
      {report ? <YouGetPaid actor={actor as ProviderActor} month={month || undefined} title={MONEY_PAGE_COPY.youGetPaid} /> : (
        <>
          <MoneyLedgerScreen key={`${actor.userId}:${actor.providerId ?? ''}:${timeZone}`} timeZone={timeZone} isProvider={isProvider} />
          <div className="flex gap-4 px-4 text-sm font-medium text-primary">
            {isProvider && <Link href="/money?month=">{MONEY_LINE_LABELS.last30Days}</Link>}
            <Link href="/settings/payments">Receipts</Link>
          </div>
        </>
      )}
    </div>
  )
}
