import { PageHeader } from '@/components/page'
import { BackToMe } from '@/components/back-to-me'
import { MONEY_PAGE_COPY } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/server/auth/guards'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'
import { YouGetPaid } from './get-paid'
import { HowIGetPaidRow } from './how-i-get-paid-row'
import { LegacyHowForward } from './legacy-how-forward'
import { MoneyLedgerScreen } from './money-ledger-screen'
import { YouPay, youPayData } from './you-pay'

export default async function MoneyPage({ searchParams }: { searchParams: Promise<{ month?: string; returned?: string }> }) {
  const actor = await requireOnboarded()
  const [{ month }, timeZone] = await Promise.all([searchParams, viewerTimeZone()])
  const getsPaid = Boolean(actor.providerId)
  const report = month && getsPaid ? month : null
  const pay = report ? await youPayData(runAs(actor)) : null
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <BackToMe />
      {getsPaid && <LegacyHowForward />}
      <PageHeader title={MONEY_PAGE_COPY.title} />
      {getsPaid && <HowIGetPaidRow actor={actor as ProviderActor} />}
      {report ? (
        <>
          {pay && (pay.toPay || pay.payments.length > 0 || pay.card) && <YouPay data={pay} timeZone={timeZone} title={MONEY_PAGE_COPY.youPay} />}
          <YouGetPaid actor={actor as ProviderActor} month={report} title={MONEY_PAGE_COPY.youGetPaid} />
        </>
      ) : <MoneyLedgerScreen key={`${actor.userId}:${timeZone}`} timeZone={timeZone} />}
    </div>
  )
}
