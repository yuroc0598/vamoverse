import Link from 'next/link'
import { redirect } from 'next/navigation'
import { PageHeader } from '@/components/page'
import { MONEY_PAGE_COPY } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { YouPay } from '../../money/you-pay'

export default async function MyPaymentsPage() {
  if (process.env.VAMO_MONEY_LEDGER_PREVIEW !== '1') redirect('/money')
  const actor = await requireOnboarded()
  const [data, timeZone] = await Promise.all([runAs(actor)('payments.mine', {}), viewerTimeZone()])
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <Link href="/money" className="text-sm font-medium text-primary">{MONEY_PAGE_COPY.title}</Link>
      <PageHeader title={MONEY_PAGE_COPY.youPay} />
      <YouPay data={{ ...data, toPay: null }} timeZone={timeZone} title={null} />
    </div>
  )
}
