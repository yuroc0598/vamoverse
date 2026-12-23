import { openClaimLabel } from '@/lib/order-status-label'
import Link from 'next/link'
import { StartThreadButton } from '@/components/start-thread-button'
import { CalendarPlus } from 'lucide-react'
import { EVENT_COPY, HOLD_COPY, ME_COPY, ME_TABS_COPY, PAY_COPY, formatMoney, paymentLabel } from '@/lib/format'
import { BackLink } from '@/components/back-to-me'
import { validCalendarOrigin } from '@/lib/calendar-origin'
import { validMoneyOrigin } from '@/lib/return-origin'
import { formatSessionRange } from '@/lib/time'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getRegistration } from '@/api/sdk.gen'
import { AppError } from '@/web/errors'
import { HowToPayCard } from '@/components/how-to-pay'
import { qrSvg } from '@/web/qr'
import { RegistrationActions, RegistrationPayByCard } from './registration-actions'
import { HoldNotice } from '@/components/hold-notice'
import { CopyButton } from '@/components/copy-button'
import { ShareButton } from '@/components/share-button'

const TONE = { success: 'bg-green-50 text-green-900', warning: 'bg-amber-50 text-amber-900', muted: 'bg-gray-100 text-gray-800', danger: 'bg-red-50 text-red-900' }

export default async function RegistrationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string; paid?: string; checkout?: string; from?: string }> }) {
  const [{ id }, { t: token, paid, checkout, from }] = await Promise.all([params, searchParams])
  const calendar = validCalendarOrigin(from)
  const back = calendar ? { href: calendar, label: ME_TABS_COPY.calendar } : { href: validMoneyOrigin(from) ?? '/money', label: ME_COPY.money }
  await requireOnboarded()
  let d
  try {
    d = await orNotFound(ask(getRegistration, { path: { registrationId: id }, headers: { 'X-Link-Token': token } }))
  } catch (error) {
    if (error instanceof AppError && (error.details as { reason?: string } | undefined)?.reason === 'booking_other_account') {
      return <section className="mx-auto max-w-xl rounded-2xl border bg-white p-6"><h1 className="text-lg font-semibold">This sign-up is on another account</h1><p className="mt-2 text-sm text-muted-foreground">{error.message}</p></section>
    }
    throw error
  }
  const { registration: r, event: e } = d
  const claimLabel = d.hold ? null : openClaimLabel(d.orderStatus)
  const howToPay = d.howToPay
    ? <HowToPayCard howToPay={d.howToPay} sentShownAbove={Boolean(claimLabel)} target={{ registrationId: r.id, orderId: d.order?.id ?? null }} token={token ?? null}
        qr={{ venmo: await qrSvg(d.howToPay.venmo?.qr), zelle: await qrSvg(d.howToPay.zelle?.qr) }}
        otherWays={d.howToPay.method && d.payByCard ? <RegistrationPayByCard registrationId={r.id} token={token ?? null} quote={d.payByCard} /> : null} />
    : null
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <BackLink href={back.href} label={back.label} />
      {paid && r.status !== 'confirmed' && <p className="rounded-xl bg-blue-50 p-4 text-sm">Payment received. Confirming… refresh in a moment.</p>}
      {d.hold && <HoldNotice hold={d.hold} target={{ registrationId: r.id }} token={token ?? null} />}
      {checkout === 'cancelled' && !d.hold && r.status !== 'confirmed' && <p className="rounded-xl bg-gray-100 p-4 text-sm">{HOLD_COPY.notHeld}</p>}
      <section className={`rounded-2xl p-5 ${TONE[d.headline.tone]}`}>
        <h1 className="text-xl font-bold">{claimLabel ?? d.headline.title}</h1>
        <p className="text-sm">{r.playerName} · {d.groupLine}</p>
        {d.headline.body && !claimLabel && <p className="mt-1 text-sm font-medium">{d.headline.body}</p>}
      </section>
      <section className="space-y-2 rounded-2xl border bg-white p-6 text-sm">
        <Link href={`/e/${e.id}`} className="text-lg font-semibold hover:underline">{e.title}</Link>
        <p className="text-muted-foreground">{e.locationName ? `${e.locationName} · ` : ''}{d.hosts.map((h) => h.name).join(', ')}</p>
        <ul className="space-y-0.5">{d.days.map((day) => <li key={day.id}><span className={day.status === 'cancelled' ? 'line-through' : ''}>{formatSessionRange(day.startsAt, day.endsAt, e.timezone)}</span>{day.status === 'cancelled' && <span className="text-muted-foreground"> · cancelled</span>}</li>)}</ul>
        {d.paidCents > 0 && <p>{PAY_COPY.paidLine.replace('{amount}', formatMoney(d.paidCents))}{d.refundedCents ? ` · ${PAY_COPY.refundedLine.replace('{amount}', formatMoney(d.refundedCents))}` : ''}</p>}
        {d.movedTo && <p><Link href={`/r/${d.movedTo.registrationId}`} className="font-medium text-court-500 hover:underline">{EVENT_COPY.movedTo.replace('{option}', d.movedTo.optionLabel)}</Link></p>}
        {r.paymentStatus === 'paid_external' && <p>{paymentLabel(r.paymentStatus, r.payMethod)}</p>}
        {d.claimState && <div className="space-y-2"><p className="font-medium">{d.claimState.text}</p>{d.claimState.messageLabel && <StartThreadButton target={{ providerId: d.claimState.providerId }} label={d.claimState.messageLabel} />}</div>}
        {d.refundDirect && <p className="font-medium">{PAY_COPY.claimAskBack.replace('{coach}', d.refundDirect.payeeName).replace('{amount}', formatMoney(d.refundDirect.amountCents))}</p>}
        {d.refundSent && <p className="text-muted-foreground">{d.refundSent.text}</p>}
        {d.balanceDueCents > 0 && <p className="font-medium">{formatMoney(d.balanceDueCents)} left to pay.{d.canPayBalance || howToPay ? '' : ' Please pay the organizer by cash, Venmo or Zelle.'}</p>}
        <p className="text-muted-foreground">Photos: {d.photoConsent ? 'allowed' : 'no photos'}{r.waiverVersion ? ` · waiver version ${r.waiverVersion} agreed` : ''}</p>
        {d.partnerName && <p>Partner: {d.partnerName}</p>}
        {d.partnerLink && (
          <div className="rounded-xl bg-blue-50 p-3 text-blue-900">
            <p className="font-medium">{d.lookingForPartner ? 'The organizers will pair you, or send your partner this link.' : 'Send your partner this link so they can sign up with you.'}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <CopyButton text={d.partnerLink} />
              <ShareButton title={e.title} url={d.partnerLink} />
            </div>
          </div>
        )}
        {d.calendarUrl && <a href={d.calendarUrl} className="inline-flex items-center gap-1 text-court-500 underline"><CalendarPlus className="h-4 w-4" aria-hidden />Add to calendar</a>}
      </section>
      {howToPay && d.howToPay?.method && howToPay}
      {d.access === 'owner' && <RegistrationActions registrationId={r.id} token={token ?? null} status={r.status} cancelSummary={d.cancelTerms?.summary ?? null}
        canCancel={Boolean(d.cancelTerms)} held={Boolean(d.hold)} pendingPayment={d.pendingPayment} payByCard={d.howToPay?.method ? null : d.payByCard} />}
      {howToPay && !d.howToPay?.method && howToPay}
    </div>
  )
}
