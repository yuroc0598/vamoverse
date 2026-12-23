import Link from 'next/link'
import { PageHeader } from '@/components/page'
import { MONEY_PAGE_COPY } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { listPayments } from '@/api/sdk.gen'
import type { Card, PaymentList, Receipt } from '@/api/types.gen'
import type { ListPaymentsResponse } from '@/api/types.gen'
import { YouPay } from '../../money/you-pay'

async function allReceipts(): Promise<Pick<PaymentList, 'card' | 'receipts'>> {
  const receipts: Receipt[] = []
  let card: Card | null = null
  let cursor: string | null = null
  for (;;) {
    const answer: ListPaymentsResponse = await ask(listPayments, { query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    card ??= answer.card
    receipts.push(...answer.receipts)
    cursor = answer.nextCursor
    if (!cursor) return { card, receipts }
  }
}

export default async function MyPaymentsPage() {
  await requireOnboarded()
  const [data, timeZone] = await Promise.all([allReceipts(), viewerTimeZone()])
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <Link href="/money" className="text-sm font-medium text-primary">{MONEY_PAGE_COPY.title}</Link>
      <PageHeader title={MONEY_PAGE_COPY.youPay} />
      <YouPay data={data} timeZone={timeZone} />
    </div>
  )
}
