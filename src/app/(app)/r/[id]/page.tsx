import { openClaimLabel } from '@/lib/order-status-label'
import { WAITLIST_NOTHING_CHARGED, waitlistedTitle } from '@/lib/waitlist-line'
import Link from 'next/link'
import { StartThreadButton } from '@/components/start-thread-button'
import { CalendarPlus } from 'lucide-react'
import { EVENT_COPY, HOLD_COPY, PAY_COPY, PAY_METHOD_LABELS, formatMoney, paymentLabel } from '@/lib/format'
import { BackLink } from '@/components/back-to-me'
import { chatOrMoneyBack } from '@/lib/return-origin'
import { ChosenDay } from '@/components/chosen-day'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getEvent, getRegistration } from '@/api/sdk.gen'
import { AppError } from '@/web/errors'
import { HowToPayCard, StoppedBox } from '@/components/how-to-pay'
import { DeclineInvite } from '@/app/(public)/e/[id]/invite-answer-box'
import { Button } from '@/components/ui/button'
import { JoinWaitlistButton } from './join-waitlist-button'
import { billPlayersText } from '@/lib/order-status-label'
import { detailStopped } from '@/lib/payment-stopped'
import { qrSvg } from '@/web/qr'
import { RegistrationActions, RegistrationPayByCard } from './registration-actions'
import { DayCancelList } from './camp-day-cancel'
import { firstName } from '@/lib/move-format'
import { signUpLinkOf } from '@/lib/signup-link'
import { HoldNotice } from '@/components/hold-notice'
import { checkoutNoticeOf } from '@/app/pay/return/return-state'
import { CopyButton } from '@/components/copy-button'
import { ShareButton } from '@/components/share-button'

const TONE = { success: 'bg-green-50 text-green-900', warning: 'bg-amber-50 text-amber-900', muted: 'bg-gray-100 text-gray-800', danger: 'bg-red-50 text-red-900' }

export default async function RegistrationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string; paid?: string; checkout?: string; from?: string; day?: string; ask?: string }> }) {
  const [{ id }, { t: token, paid, checkout, from, day, ask: question }] = await Promise.all([params, searchParams])
  const back = chatOrMoneyBack(from)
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
  const headlineTitle = r.status === 'waitlisted' ? waitlistedTitle({ name: r.playerName, eventTitle: e.title, optionLabel: r.optionLabel }) : (claimLabel ?? d.headline.title)
  const waitlisted = r.status === 'waitlisted'
  const invited = r.status === 'invited'
  const billPlayers = billPlayersText(d.order?.playersText)
  const billNames = !d.order ? null : d.balanceDueCents > 0 || d.howToPay?.sent ? d.payFor.playersText : d.order.playersText
  const balanceLine = `${formatMoney(d.balanceDueCents)} to pay${billNames ? ` for ${billNames}` : ''}`
  const stopped = detailStopped(d)
  const signUp = d.access === 'owner' && e.kind === 'camp' && !d.notice
    ? await orNotFound(ask(getEvent, { path: { eventId: e.id }, query: {} }))
      .then((page) => signUpLinkOf(page.family, page.myRegistrations, e, e.id))
      .catch(() => ({ text: 'Sign up another child', href: `/e/${e.id}?nopick=1` }))
    : null
  const howToPay = d.howToPay
    ? <HowToPayCard howToPay={d.howToPay} sentShownAbove={Boolean(claimLabel)} target={{ registrationId: r.id, orderId: d.order?.id ?? null }} token={token ?? null}
        playersText={billNames}
        qr={{ venmo: await qrSvg(d.howToPay.venmo?.qr), zelle: await qrSvg(d.howToPay.zelle?.qr) }}
        otherWays={d.howToPay.method && d.payByCard ? <RegistrationPayByCard registrationId={r.id} token={token ?? null} quote={d.payByCard} /> : null} />
    : null
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <BackLink href={back.href} label={back.label} />
      {day && <ChosenDay day={d.days.find((one) => one.id === day)} timeZone={e.timezone} />}
      {stopped && <StoppedBox stopped={stopped} />}
      {d.canJoinWaitlist && <JoinWaitlistButton registrationId={r.id} />}
      {paid && r.status !== 'confirmed' && !stopped && !d.notice && <p className="rounded-xl bg-blue-50 p-4 text-sm">Payment received. Confirming… refresh in a moment.</p>}
      {d.hold && <HoldNotice hold={d.hold} target={{ registrationId: r.id }} token={token ?? null} />}
      {checkout === 'cancelled' && !d.hold && !d.notice && r.status !== 'confirmed' && <p className="rounded-xl bg-gray-100 p-4 text-sm">{HOLD_COPY.notHeld}</p>}
      <section className={`rounded-2xl p-5 ${TONE[(e.kind === 'match' && r.status === 'cancelled') ? 'danger' : d.headline.tone]}`}>
        <h1 className="text-xl font-bold">{headlineTitle}</h1>
        {waitlisted && <p className="mt-0.5 text-xs">{WAITLIST_NOTHING_CHARGED}</p>}
        <p className="text-sm">{d.ownLine ?? `${d.groupPlayers} · ${d.groupLine}`}</p>
        {d.headline.body && !claimLabel && <p className="mt-1 text-sm font-medium">{d.headline.body}</p>}
        {invited && d.access === 'owner' && (
          <div className="mt-3 space-y-2">
            <Button asChild className="w-full"><Link href={`/e/${e.id}?option=${r.optionId}`}>Sign up</Link></Button>
            <DeclineInvite registrationId={r.id} timeZone={e.timezone} />
          </div>
        )}
      </section>
      <section className="space-y-2 rounded-2xl border bg-white p-6 text-sm">
        <Link href={`/e/${e.id}`} className="text-lg font-semibold hover:underline">{e.title}</Link>
        <p className="text-muted-foreground">{e.locationName ? `${e.locationName} · ` : ''}{d.hosts.map((h) => h.name).join(', ')}</p>
        <DayCancelList days={d.days} eventTitle={e.title} timeZone={e.timezone} coachFirst={d.hosts.length ? firstName(d.hosts[0].name) : ''} token={token ?? null} kind={e.kind === 'match' ? 'tournament' : 'camp'} asking={question === 'cancel' ? day : undefined} status={r.status} />
        {e.bring && <div><p className="font-medium">What to bring</p><p className="whitespace-pre-line text-muted-foreground">{e.bring}</p></div>}
        {d.paidCents > 0 && <p>{PAY_COPY.paidLine.replace('{amount}', formatMoney(d.paidCents))}{d.refundedCents ? ` · ${PAY_COPY.refundedLine.replace('{amount}', formatMoney(d.refundedCents))}` : ''}</p>}
        {d.movedTo && <p><Link href={`/r/${d.movedTo.registrationId}`} className="font-medium text-court-500 hover:underline">{EVENT_COPY.movedTo.replace('{option}', d.movedTo.optionLabel)}</Link></p>}
        {r.paymentStatus === 'paid_external' && <p>{paymentLabel(r.paymentStatus, r.payMethod)}</p>}
        {d.claimState && <div className="space-y-2"><p className="font-medium">{d.claimState.text}</p>{d.claimState.messageLabel && <StartThreadButton target={{ providerId: d.claimState.providerId }} label={d.claimState.messageLabel} />}</div>}
        {d.refundDirect && <p className="font-medium">{PAY_COPY.claimSendsBack.replace('{coach}', d.refundDirect.payeeName).replace('{amount}', formatMoney(d.refundDirect.amountCents)).replace('{way}', d.refundDirect.method === 'cash' ? 'in cash' : `by ${PAY_METHOD_LABELS[d.refundDirect.method]}`)}</p>}
        {d.refundSent && <p className="text-muted-foreground">{d.refundSent.text}</p>}
        {d.balanceDueCents > 0 && <p className="font-medium">{balanceLine}{d.canPayBalance || howToPay ? '' : ' Please pay the organizer by cash, Venmo or Zelle.'}</p>}
        {!invited && <p className="text-muted-foreground">{billPlayers ? `Photos for ${firstName(r.playerName)}` : 'Photos'}: {d.photoConsent ? 'allowed' : 'no photos'}{r.waiverVersion ? ` · waiver version ${r.waiverVersion} agreed` : ''}</p>}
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
        {signUp && <p><Link href={signUp.href} className="font-medium text-court-500 hover:underline">{signUp.text}</Link></p>}
      </section>
      {howToPay && d.howToPay?.method && howToPay}
      {d.access === 'owner' && <RegistrationActions registrationId={r.id} token={token ?? null} status={r.status} cancelSummary={d.cancelTerms?.summary ?? null}
        canCancel={Boolean(d.cancelTerms)} held={Boolean(d.hold)} pendingPayment={d.pendingPayment} returnChecking={checkoutNoticeOf({ checkout }) === 'checking'} payByCard={d.howToPay?.method ? null : d.payByCard}
        wholeCancel={e.kind === 'camp' ? { eventId: e.id, eventTitle: e.title, days: d.days, timeZone: e.timezone, coachFirst: d.hosts.length ? firstName(d.hosts[0].name) : '' } : null} />}
      {howToPay && !d.howToPay?.method && howToPay}
    </div>
  )
}
