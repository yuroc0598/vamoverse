import Link from 'next/link'
import { CheckCircle2, Clock, XCircle } from 'lucide-react'
import { SessionDetails } from '@/components/session-details'
import { PAY_COPY, formatMoney, paymentLabel } from '@/lib/format'
import { collectionOf } from '@/lib/pay-methods'
import { orNotFound, requireSignedIn } from '@/server/auth/guards'
import { AppError } from '@/server/errors'
import { runAs } from '@/server/commands/run'
import { HowToPayCard } from '@/components/how-to-pay'
import { qrSvg } from '@/server/qr-svg'
import { BookingActions } from './booking-actions'

const ICON = { good: CheckCircle2, wait: Clock, bad: XCircle }
const TONE = { good: 'bg-green-50 text-green-900', wait: 'bg-amber-50 text-amber-900', bad: 'bg-gray-100 text-gray-800' }

export default async function BookingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string; paid?: string }> }) {
  const [{ id }, { t: token, paid }] = await Promise.all([params, searchParams])
  const actor = await requireSignedIn()
  let detail
  try {
    detail = await orNotFound(runAs(actor)('bookings.get', { bookingId: id, token }))
  } catch (error) {
    if (error instanceof AppError && (error.details as { reason?: string } | undefined)?.reason === 'booking_other_account') {
      return (
        <section className="rounded-2xl border bg-white p-6">
          <h1 className="text-lg font-semibold">This booking is on another account</h1>
          <p className="mt-2 text-sm text-muted-foreground">{error.message}</p>
          <form action="/api/auth/signout" method="post" className="mt-4"><button className="text-sm text-court-500 underline">Sign out</button></form>
        </section>
      )
    }
    throw error
  }
  const h = detail.headline
  const Icon = ICON[h.tone]
  const { booking, session } = detail
  const howToPay = detail.howToPay
    ? <HowToPayCard howToPay={detail.howToPay} target={{ bookingId: booking.id }} token={token ?? null}
        qr={{ venmo: await qrSvg(detail.howToPay.venmo?.qr), zelle: await qrSvg(detail.howToPay.zelle?.qr) }} />
    : null
  return (
    <div className="space-y-6">
      {paid && booking.status !== 'confirmed' && h.tone === 'wait' && (
        <p className="rounded-xl bg-blue-50 p-4 text-sm">Payment received. Confirming your spot… refresh in a moment.</p>
      )}
      <section className={`flex items-start gap-3 rounded-2xl p-5 ${TONE[h.tone]}`}>
        <Icon className="mt-0.5 h-6 w-6 shrink-0" aria-hidden />
        <div>
          <h1 className="text-xl font-bold">{h.title}</h1>
          <p className="text-sm">{detail.playerName} · {session.title}{h.body ? ` · ${h.body}` : ''}</p>
        </div>
      </section>
      <section className="rounded-2xl border bg-white p-6">
        <Link href={`/p/${session.providerSlug}`} className="text-sm text-court-500 hover:underline">{session.providerName}</Link>
        <h2 className="mb-4 text-lg font-semibold">{session.title}</h2>
        <SessionDetails session={session} showSeats={false} />
        {detail.paidCents > 0 && booking.paymentStatus !== 'credit' && (
          <p className="mt-4 text-sm text-muted-foreground">
            {PAY_COPY.paidLine.replace('{amount}', formatMoney(detail.paidCents))}{detail.refundedCents > 0 && ` · ${PAY_COPY.refundedLine.replace('{amount}', formatMoney(detail.refundedCents))}`}
          </p>
        )}
        {booking.paymentStatus === 'paid_external' && <p className="mt-4 text-sm text-muted-foreground">{paymentLabel(booking.paymentStatus, booking.payMethod)}</p>}
        {detail.refundDirect && <p className="mt-4 text-sm font-medium">{PAY_COPY.claimAskBack.replace('{coach}', detail.refundDirect.payeeName).replace('{amount}', formatMoney(detail.refundDirect.amountCents))}</p>}
        {detail.refundSent && <p className="mt-4 text-sm text-muted-foreground">{detail.refundSent.text}</p>}
        {booking.paymentStatus === 'credit' && <p className="mt-4 text-sm text-muted-foreground">Paid with a package credit.</p>}
      </section>
      {howToPay && detail.howToPay?.method && howToPay}
      <BookingActions bookingId={booking.id} token={token ?? null} status={booking.status} card={collectionOf(booking)}
        cancelSummary={detail.cancelTerms?.summary ?? null} canCancel={Boolean(detail.cancelTerms) && detail.access !== 'provider'}
        payByCard={detail.payByCard} afterPay={howToPay && !detail.howToPay?.method ? howToPay : null} />
      {detail.balanceDueCents > 0 && !detail.canPayBalance && !howToPay && detail.access !== 'provider' && (
        <p className="text-center text-sm text-muted-foreground">{formatMoney(detail.balanceDueCents)} is still owed to {session.providerName}. Please pay them directly.</p>
      )}
    </div>
  )
}
