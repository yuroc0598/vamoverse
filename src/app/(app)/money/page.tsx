import { PageHeader } from '@/components/page'
import { MONEY_PAGE_COPY } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/server/auth/guards'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'
import { YouGetPaid } from './get-paid'
import { YouPay, youPayData } from './you-pay'

export default async function MoneyPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const actor = await requireOnboarded()
  const [{ month }, pay, timeZone] = await Promise.all([searchParams, youPayData(runAs(actor)), viewerTimeZone()])
  const getsPaid = Boolean(actor.providerId)
  const pays = !getsPaid || Boolean(pay.toPay) || pay.payments.length > 0 || Boolean(pay.card)
  const both = pays && getsPaid
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <PageHeader title={MONEY_PAGE_COPY.title} />
      {pays && <YouPay data={pay} timeZone={timeZone} title={both ? MONEY_PAGE_COPY.youPay : null} />}
      {getsPaid && <YouGetPaid actor={actor as ProviderActor} month={month} title={both ? MONEY_PAGE_COPY.youGetPaid : null} />}
    </div>
  )
}
