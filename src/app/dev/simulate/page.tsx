import { notFound } from 'next/navigation'
import { CenteredPage } from '@/components/brand'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FEE_COPY, formatMoney, nameList } from '@/lib/format'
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
  const group = payment && payment.purpose !== 'card_setup'
    ? (await db.query<{ amount: number; fee: number; names: string[] }>(
      `SELECT COALESCE(sum(p.amount_cents), 0)::int AS amount, COALESCE(sum(p.processing_fee_cents), 0)::int AS fee,
         array_remove(array_agg(DISTINCT COALESCE(b.player_name, r.player_name)), NULL) AS names
       FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN event_registrations r ON r.id = p.registration_id
       WHERE p.id = $1 OR p.checkout_lead_id = $1`, [payment.id]))[0]
    : null
  const amount = group?.amount ?? payment?.amountCents ?? 0
  const fee = group?.fee ?? payment?.processingFeeCents ?? 0
  const forWhom = group && group.names.length > 1 ? ` for ${nameList(group.names)}` : ''
  const setupBooking = payment?.purpose === 'card_setup' && payment.bookingId ? await requireBooking(db, payment.bookingId) : null
  const setupText = setupBooking ? await cardSetupText(db, setupBooking, await requireSession(db, setupBooking.sessionId)) : null
  const description = action === 'checkout'
    ? payment?.purpose === 'card_setup' ? `${setupText ?? 'Save your card. Nothing is charged now.'} (Test card: Visa •••• 4242.)` : `${fee ? FEE_COPY.payWithFee.replace('{total}', formatMoney(amount + fee)).replace('{amount}', formatMoney(amount)).replace('{fee}', formatMoney(fee)) : `Pay ${formatMoney(amount)}`}${forWhom} with a test card (Visa •••• 4242).`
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
