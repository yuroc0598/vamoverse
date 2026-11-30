import { Section } from '@/components/page'
import { PaymentRows } from '@/components/payment-rows'
import { ToPayList } from '@/components/to-pay'
import { PAY_COPY } from '@/lib/format'
import type { runAs } from '@/server/commands/run'

type YouPayData = Awaited<ReturnType<typeof youPayData>>

export function YouPay({ data, timeZone, title }: { data: YouPayData; timeZone: string; title: string | null }) {
  const { payments, card, toPay } = data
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
        <PaymentRows payments={payments} who={(p) => p.providerName} timeZone={timeZone} side="player" />
      </Section>
    </div>
  )
}

export async function youPayData(run: ReturnType<typeof runAs>) {
  const [{ payments, card }, toPay] = await Promise.all([run('payments.mine', {}), run('payments.toPay', {})])
  return { payments, card, toPay }
}
