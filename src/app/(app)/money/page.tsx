import Link from 'next/link'
import { PageHeader } from '@/components/page'
import { BackToMe } from '@/components/back-to-me'
import { MONEY_LINE_LABELS, MONEY_PAGE_COPY } from '@/lib/format'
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
  const isProvider = Boolean(actor.providerId)
  const ledgerPreview = process.env.VAMO_MONEY_LEDGER_PREVIEW === '1' && month === undefined
  const pay = ledgerPreview ? null : await youPayData(runAs(actor))
  const showsPay = pay && (!isProvider || Boolean(pay.toPay) || pay.payments.length > 0 || Boolean(pay.card))
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <BackToMe />
      {isProvider && <LegacyHowForward />}
      <PageHeader title={MONEY_PAGE_COPY.title} />
      {isProvider && <HowIGetPaidRow actor={actor as ProviderActor} />}
      {ledgerPreview ? (
        <>
          <MoneyLedgerScreen key={`${actor.userId}:${actor.providerId ?? ''}:${timeZone}`} timeZone={timeZone} isProvider={isProvider} />
          <div className="flex gap-4 px-4 text-sm font-medium text-primary">
            {isProvider && <Link href="/money?month=">{MONEY_LINE_LABELS.last30Days}</Link>}
            <Link href="/settings/payments">Receipts</Link>
          </div>
        </>
      ) : (
        <>
          {showsPay && <YouPay data={pay} timeZone={timeZone} title={isProvider ? MONEY_PAGE_COPY.youPay : null} />}
          {isProvider && <YouGetPaid actor={actor as ProviderActor} month={month || undefined} title={MONEY_PAGE_COPY.youGetPaid} />}
        </>
      )}
    </div>
  )
}
