import Link from 'next/link'
import { Section } from '@/components/page'
import { ToPayList } from '@/components/to-pay'
import { PAY_COPY } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import type { runAs } from '@/server/commands/run'

type YouPayData = Awaited<ReturnType<typeof youPayData>>

export function YouPay({ data, timeZone, title }: { data: YouPayData; timeZone: string; title: string | null }) {
  const { receipts, card, toPay } = data
  return (
    <div id="you-pay" className="scroll-mt-20 space-y-6">
      {title && <h2 className="text-xl font-bold">{title}</h2>}
      {toPay && (
        <Section title={toPay.title}>
          <ToPayList toPay={toPay} />
        </Section>
      )}
      <Section title={PAY_COPY.cardOnFileTitle} description={PAY_COPY.cardOnFileHelp}>
        <p className="text-sm">{card ? `${card.brand ?? 'Card'} •••• ${card.last4}` : 'No card saved yet. You’ll add one the first time you book a pay-after lesson.'}</p>
      </Section>
      <Section title="Receipts">
        {receipts.length === 0 ? <p className="text-sm text-muted-foreground">No payments yet.</p> : (
          <ul className="divide-y text-sm">
            {receipts.map((r) => (
              <li key={r.id}>
                <Link href={r.link} className="flex items-start justify-between gap-3 py-2 hover:underline">
                  <span>
                    {r.title}
                    <span className="block text-xs text-muted-foreground">{[formatDateTime(r.paidAt, timeZone, { hour: undefined, minute: undefined }), r.providerName, r.how].filter(Boolean).join(' · ')}</span>
                    {r.refundedText && <span className="block text-xs text-muted-foreground">{r.refundedText}</span>}
                  </span>
                  <span className="shrink-0 font-medium">{r.amountText}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}

export async function youPayData(run: ReturnType<typeof runAs>) {
  const [{ receipts, payments, card }, toPay] = await Promise.all([run('payments.mine', {}), run('payments.toPay', {})])
  return { receipts, payments, card, toPay }
}
