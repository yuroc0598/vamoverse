import { openClaimLabel } from '@/lib/order-status-label'
import Link from 'next/link'
import { Avatar } from '@/components/avatar'
import { StartThreadButton } from '@/components/start-thread-button'
import { CheckCircle2, Clock, XCircle } from 'lucide-react'
import { SessionDetails } from '@/components/session-details'
import { BOOKING_COPY, HOLD_COPY, INVITE_COPY, ME_COPY, MOVE_COPY, PAY_COPY, formatMoney, paymentLabel } from '@/lib/format'
import { SeriesLinks } from '@/components/series-links'
import { BackLink } from '@/components/back-to-me'
import { originBack } from '@/lib/return-origin'
import { collectionOf } from '@/lib/pay-methods'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { payScopeOf } from '@/server/auth/pay-scope'
import { resolveAuth } from '@/server/auth/session'
import { AppError } from '@/server/errors'
import { runAs } from '@/server/commands/run'
import { HowToPayCard } from '@/components/how-to-pay'
import { qrSvg } from '@/server/qr-svg'
import { BookingActions, PayByCardButton, ChangeMethod, BookingPaymentChoices } from './booking-actions'
import { MoveAskCard } from './cant-make-it'
import { HoldNotice } from '@/components/hold-notice'

function ConfirmationTitle({ text }: { text: string }) {
  const cut = text.lastIndexOf(' · ')
  if (cut <= 0) return <>{text}</>
  return <><span className="inline-block">{text.slice(0, cut)}</span>{' · '}<span className="inline-block">{text.slice(cut + 3)}</span></>
}

const ICON = { good: CheckCircle2, wait: Clock, bad: XCircle }
const TONE = { good: 'bg-green-50 text-green-900', wait: 'bg-amber-50 text-amber-900', bad: 'bg-gray-100 text-gray-800' }

export default async function BookingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string; paid?: string; saved?: string; checkout?: string; from?: string }> }) {
  const [{ id }, { t: token, paid, saved, checkout, from }] = await Promise.all([params, searchParams])
  const back = originBack(from, { href: '/money', label: ME_COPY.money })
  const actor = await requireOnboarded()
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
  const moveAsk = detail.moveAsk
  const Icon = ICON[h.tone]
  const { booking, session } = detail
  const claimLabel = detail.hold ? null : openClaimLabel(detail.orderStatus)
  const confirmation = claimLabel ? null : detail.confirmationTitle
  const claimInHeadline = !detail.hold && h.title === BOOKING_COPY.claimPendingTitle.replace('{coach}', session.providerName.trim().split(/\s+/)[0] || session.providerName)
  const auth = await resolveAuth()
  const payScope = auth?.kind === 'web' ? payScopeOf(auth.authSessionKey, auth.actor.userId, booking.id) : null
  const howToPay = detail.howToPay
    ? <HowToPayCard payScope={payScope} howToPay={detail.howToPay} sentShownAbove={claimInHeadline || Boolean(claimLabel)} target={{ bookingId: booking.id, orderId: detail.order?.id ?? null }} token={token ?? null}
        qr={{ venmo: await qrSvg(detail.howToPay.venmo?.qr), zelle: await qrSvg(detail.howToPay.zelle?.qr) }}
        otherWays={detail.howToPay.method && detail.payByCard ? <PayByCardButton bookingId={booking.id} token={token ?? null} quote={detail.payByCard} /> : null} />
    : null
  return (
    <div className="space-y-6">
      <BackLink href={back.href} label={back.label} />
      {saved && <p className="rounded-xl bg-green-50 p-4 text-sm font-medium text-green-900">{INVITE_COPY.cardSaved}</p>}
      {paid && booking.status !== 'confirmed' && h.tone === 'wait' && (
        <p className="rounded-xl bg-blue-50 p-4 text-sm">Payment received. Confirming your spot… refresh in a moment.</p>
      )}
      {detail.hold && <HoldNotice hold={detail.hold} target={{ bookingId: booking.id }} token={token ?? null} />}
      {checkout === 'cancelled' && !detail.hold && booking.status !== 'confirmed' && <p className="rounded-xl bg-gray-100 p-4 text-sm">{HOLD_COPY.notHeld}</p>}
      {moveAsk && <MoveAskCard bookingId={booking.id} token={token ?? null} ask={moveAsk} cancelConfirm={detail.cancelTerms?.rule ?? detail.cancelConfirm} cancelSummary={detail.cancelTerms?.summary ?? null} />}
      {!moveAsk && detail.change.state === 'accepted' && <p className="rounded-xl bg-green-50 p-4 text-sm font-medium text-green-900">{MOVE_COPY.okDone}</p>}
{!detail.hold && (
      <section className={`flex items-start gap-3 rounded-2xl p-5 ${TONE[h.tone]}`}>
        <Icon className="mt-0.5 h-6 w-6 shrink-0" aria-hidden />
        <div>
          <h1 className="text-xl font-bold">{claimLabel ?? (confirmation ? <ConfirmationTitle text={confirmation} /> : h.title)}</h1>
          <p className="text-sm">{confirmation ? null : `${detail.playerName} · `}{session.title}{h.body && !claimLabel ? ` · ${h.body}` : ''}</p>
          {detail.summaryText && <p className="mt-1 text-sm font-medium">{detail.summaryText}</p>}
        </div>
      </section>
      )}
      <section className="rounded-2xl border bg-white p-6">
        <Link href={`/p/${session.providerSlug}`} className="flex min-h-11 w-fit items-center gap-2 pr-3 text-sm text-court-500 hover:underline"><Avatar name={session.providerName} photoUrl={(detail as { coachPhoto?: string | null }).coachPhoto ?? null} size={28} />{session.providerName}</Link>
        <h2 className="mb-4 text-lg font-semibold">{session.title}</h2>
        <SessionDetails session={session} showSeats={false} priceText={detail.priceText} />
        {detail.shareText && <p className="mt-2 text-sm text-muted-foreground">{detail.shareText}</p>}
        {detail.paidCents > 0 && booking.paymentStatus !== 'credit' && (
          <p className="mt-4 text-sm text-muted-foreground">
            {PAY_COPY.paidLine.replace('{amount}', formatMoney(detail.paidCents))}{detail.refundedCents > 0 && ` · ${PAY_COPY.refundedLine.replace('{amount}', formatMoney(detail.refundedCents))}`}{detail.paidFeeCents > 0 && ` · ${PAY_COPY.feeLine.replace('{fee}', formatMoney(detail.paidFeeCents))}`}
          </p>
        )}
        {booking.paymentStatus === 'paid_external' && <p className="mt-4 text-sm text-muted-foreground">{paymentLabel(booking.paymentStatus, booking.payMethod)}</p>}
        {detail.refundDirect && <p className="mt-4 text-sm font-medium">{PAY_COPY.claimAskBack.replace('{coach}', detail.refundDirect.payeeName).replace('{amount}', formatMoney(detail.refundDirect.amountCents))}</p>}
        {detail.refundSent && <p className="mt-4 text-sm text-muted-foreground">{detail.refundSent.text}</p>}
        {detail.claimState && <div className="mt-4 space-y-2 text-sm"><p className="font-medium">{detail.claimState.text}</p>{detail.claimState.messageLabel && <StartThreadButton target={{ providerId: detail.claimState.providerId }} label={detail.claimState.messageLabel} />}</div>}
      </section>
      <BookingPaymentChoices key={`${booking.id}:${detail.prepaidLessonsLeft}`} bookingId={booking.id} token={token ?? null} prepaidLessonsLeft={detail.prepaidLessonsLeft}>
        {howToPay && detail.howToPay?.method && howToPay}
        {detail.changeMethod && <ChangeMethod bookingId={booking.id} token={token ?? null} title={detail.changeMethod.title} options={detail.changeMethod.options} />}
        <BookingActions bookingId={booking.id} token={token ?? null} status={booking.status} card={collectionOf(booking)}
          cancelSummary={detail.cancelTerms?.summary ?? null} cancelRule={detail.cancelTerms?.rule ?? null} canCancel={Boolean(detail.cancelTerms) && detail.access !== 'provider'}
          payByCard={detail.howToPay?.method ? null : detail.payByCard} confirmAll={detail.confirmAll} invite={detail.invite} seriesWaiting={detail.seriesWaiting} cancelLabel={detail.cancelLabel} cancelAll={detail.cancelAll} cancelConfirm={detail.cancelConfirm} calendarUrl={detail.calendarUrl} held={Boolean(detail.hold)} afterPay={howToPay && !detail.howToPay?.method ? howToPay : null} />
        {detail.balanceDueCents > 0 && !detail.canPayBalance && !howToPay && detail.access !== 'provider' && (
          <p className="text-center text-sm text-muted-foreground">{formatMoney(detail.balanceDueCents)} left to pay {session.providerName}. Please pay them by cash, Venmo or Zelle.</p>
        )}
      </BookingPaymentChoices>
      <SeriesLinks sessionId={session.id} offeringId={session.offeringId}
        groupChat={(session.kind === 'group' || session.kind === 'semi_private') && !session.oneTime && session.offeringId != null} />
    </div>
  )
}
