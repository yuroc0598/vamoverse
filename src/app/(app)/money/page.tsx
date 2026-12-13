import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { EP } from '@/components/emerald/styles'
import { PageHeader } from '@/components/page'
import { MONEY_PAGE_COPY, ME_TABS_COPY } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/server/auth/guards'
import type { ProviderActor } from '@/server/commands/define'
import { YouGetPaid } from './get-paid'
import { HowIGetPaidRow } from './how-i-get-paid-row'
import { LegacyHowForward } from './legacy-how-forward'
import { MoneyLedgerScreen } from './money-ledger-screen'
import { parseMoneyView } from '@/lib/return-origin'

export default async function MoneyPage({ searchParams }: { searchParams: Promise<{ month?: string; returned?: string; view?: string; focus?: string }> }) {
  const actor = await requireOnboarded()
  const [{ month, view, focus }, timeZone] = await Promise.all([searchParams, viewerTimeZone()])
  const isProvider = Boolean(actor.providerId)
  const report = isProvider && month !== undefined
  if (report) {
    return (
      <div className="mx-auto max-w-3xl space-y-8">
        <Link href="/money" className="text-sm font-medium text-primary">{MONEY_PAGE_COPY.title}</Link>
        <LegacyHowForward />
        <PageHeader title={MONEY_PAGE_COPY.title} />
        <HowIGetPaidRow actor={actor as ProviderActor} />
        <YouGetPaid actor={actor as ProviderActor} month={month || undefined} title={MONEY_PAGE_COPY.youGetPaid} />
      </div>
    )
  }
  const back = (
    <Link href="/me" aria-label={ME_TABS_COPY.me} data-log="money.back" className={EP.back}>
      <ChevronLeft className="h-6 w-6" aria-hidden />
    </Link>
  )
  return (
    <>
      {isProvider && <LegacyHowForward />}
      <MoneyLedgerScreen key={`${actor.userId}:${actor.providerId ?? ''}:${timeZone}`} timeZone={timeZone} isProvider={isProvider} initialView={parseMoneyView(view)} back={back} howIGetPaid={isProvider ? <HowIGetPaidRow actor={actor as ProviderActor} /> : null} focus={focus ?? null} />
    </>
  )
}
