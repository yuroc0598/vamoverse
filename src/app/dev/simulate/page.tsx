import { notFound } from 'next/navigation'
import { CenteredPage } from '@/components/brand'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FEE_COPY, formatMoney, nameList } from '@/lib/format'
import { devPaymentsEnabled } from '@/web/config'
import { simulation } from '@/web/session'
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
  const simulated = await simulation(id)
  const payment = simulated?.payment ?? null
  const group = simulated?.group ?? null
  const setupText = simulated?.setupText ?? null
  const amount = group?.amount ?? payment?.amountCents ?? 0
  const fee = group?.fee ?? payment?.processingFeeCents ?? 0
  const forWhom = group && group.names.length > 1 ? ` for ${nameList(group.names)}` : ''
  const description = action === 'checkout'
    ? payment?.purpose === 'card_setup' ? `${setupText ?? 'Save your card. Nothing is charged now.'} (Test card.)` : `${fee ? FEE_COPY.payWithFee.replace('{total}', formatMoney(amount + fee)).replace('{amount}', formatMoney(amount)).replace('{fee}', formatMoney(fee)) : `Pay ${formatMoney(amount)}`}${forWhom} with a test card.`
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
          <SimulateButtons action={action} id={id} cancelUrl={simulated?.cancelUrl ?? null} />
        </CardContent>
      </Card>
    </CenteredPage>
  )
}
