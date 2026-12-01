import { notFound } from 'next/navigation'
import { CenteredPage } from '@/components/brand'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FEE_COPY, formatMoney } from '@/lib/format'
import { devPaymentsEnabled } from '@/server/config'
import { db } from '@/server/db'
import { getPayment } from '@/server/modules/payments/core'
import { cardSetupText } from '@/server/modules/bookings/checkout'
import { requireBooking } from '@/server/modules/bookings/engine'
import { requireSession } from '@/server/modules/schedule/sessions'
import { SimulateButtons } from './simulate-buttons'

const TITLES = {
  checkout: 'Test checkout',
  connect: 'Test payout setup',
  subscribe: 'Test Pro subscription',
  cancel_subscription: 'Test subscription management',
} as const

export default async function SimulatePage({ searchParams }: { searchParams: Promise<{ action?: string; id?: string }> }) {
  const { action, id } = await searchParams
  if (!devPaymentsEnabled()) notFound()
  if (!action || !id || !(action in TITLES)) notFound()
  const payment = action === 'checkout' ? await getPayment(db, id) : null
  const setupBooking = payment?.purpose === 'card_setup' && payment.bookingId ? await requireBooking(db, payment.bookingId) : null
  const setupText = setupBooking ? await cardSetupText(db, setupBooking, await requireSession(db, setupBooking.sessionId)) : null
  const description = action === 'checkout'
    ? payment?.purpose === 'card_setup' ? `${setupText ?? 'Save your card. Nothing is charged now.'} (Test card: Visa •••• 4242.)` : `${payment?.processingFeeCents ? FEE_COPY.payWithFee.replace('{total}', formatMoney(payment.totalCents)).replace('{amount}', formatMoney(payment.amountCents)).replace('{fee}', formatMoney(payment.processingFeeCents)) : `Pay ${formatMoney(payment?.amountCents ?? 0)}`} with a test card (Visa •••• 4242).`
    : action === 'connect' ? 'Pretend you completed Stripe’s payout onboarding.'
      : action === 'subscribe' ? 'Start Pro at $39/month (test).' : 'Cancel Pro and return to the Free plan (test).'
  return (
    <CenteredPage>
      <Card>
        <CardHeader>
          <CardTitle>{TITLES[action as keyof typeof TITLES]}</CardTitle>
          <CardDescription>Development mode: no real money moves. In production this is Stripe.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm">{description}</p>
          <SimulateButtons action={action} id={id} />
        </CardContent>
      </Card>
    </CenteredPage>
  )
}
