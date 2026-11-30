import { Section } from '@/components/page'
import { PAY_COPY } from '@/lib/format'
import { PaymentRows } from '@/components/payment-rows'
import { ToPayList } from '@/components/to-pay'
import { DEFAULT_TIME_ZONE } from '@/lib/time'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

export default async function MyPaymentsPage() {
  const actor = await requireOnboarded()
  const { payments, card } = await runAs(actor)('payments.mine', {})
  const toPay = await runAs(actor)('payments.toPay', {})
  return (
    <>
      {toPay && (
        <Section title={toPay.title}>
          <ToPayList toPay={toPay} />
        </Section>
      )}
      <Section title={PAY_COPY.cardOnFileTitle} description={PAY_COPY.cardOnFileHelp}>
        <p className="text-sm">{card ? `${card.brand ?? 'Card'} •••• ${card.last4}` : 'No card saved yet. You’ll add one the first time you book a pay-after lesson.'}</p>
      </Section>
      <Section title="Receipts">
        <PaymentRows payments={payments} who={(p) => p.providerName} timeZone={DEFAULT_TIME_ZONE} side="player" />
      </Section>
    </>
  )
}
