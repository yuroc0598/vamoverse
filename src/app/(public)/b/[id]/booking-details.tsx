import { TriangleAlert } from 'lucide-react'
import { StartThreadButton } from '@/components/start-thread-button'
import { HoldNotice } from '@/components/hold-notice'
import { HowToPayCard, StoppedBox } from '@/components/how-to-pay'
import { ViewClassLink } from '@/components/series-links'
import { BackLink } from '@/components/back-to-me'
import { WaitPlacePanel } from '@/components/waitlist-place'
import { JoinRequestPanel } from '@/components/join-request-panel'
import { MoveReasonIcon, MoveReasonLine } from '@/components/move-change'
import { PaymentChecking } from '@/components/payment-checking'
import { checkoutNoticeOf } from '@/app/pay/return/return-state'
import { EventColorCard, EventPeopleCard, type PeopleRow, type PricePillTone } from '@/components/event-cards'
import type { WaitPlace } from '@/lib/waitlist-types'
import type { BookingDetail } from '@/api/types.gen'
import { getJoinQuote } from '@/api/sdk.gen'
import { ask } from '@/web/ask'
import type { InviteSheetInvite } from '@/components/invite-sheet'
import { BOOKING_COPY, INVITE_COPY, MOVE_COPY, PAY_COPY, RETURN_COPY, formatHeldUntil, formatMoney, inviteTooLateLine, levelLabel, paymentLabel } from '@/lib/format'
import { MOVE_REASON_LABELS, cancelOutcomeSentence, coachMovedFromLine, directSendsLine, firstName, lessonNoun, moveCancelMiddle, newOneText, oldOneText, ownAcceptedLine, paidBookedLine, ruleDayUntil } from '@/lib/move-format'
import { moveAnswerByLine } from '@/lib/move-card-view'
import { cancelQuoteFromGenerated, type MoveCard } from '@/lib/moves-api'
import { collectionOf } from '@/lib/pay-methods'
import { detailStopped } from '@/lib/payment-stopped'
import { openClaimLabel } from '@/lib/order-status-label'
import { payScopeOf } from '@/web/boundaries'
import { businessNow } from '@/web/config'
import { qrSvg } from '@/web/qr'
import { resolveAuth } from '@/web/session'
import { BookingActions, BookingPaymentChoices, ChangeMethod, PayByCardButton } from './booking-actions'
import { MoveAskCard } from './cant-make-it'
import { MoveRequestBox } from './move-request'

export function businessDayIn(timeZone: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(businessNow()).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}

function pricePillOf(detail: BookingDetail): { text: string; tone: PricePillTone } | null {
  if (detail.booking.status === 'offered' || detail.booking.status === 'waitlisted' || detail.booking.status === 'requested' || detail.booking.status === 'declined' || detail.booking.status === 'withdrawn') return null
  if (detail.booking.status === 'held' && !detail.hold) return null
  const status = detail.booking.paymentStatus
  if (status === 'paid' || status === 'paid_external') return { text: 'Paid', tone: 'paid' }
  if (status === 'credit') return { text: 'Prepaid', tone: 'paid' }
  if (status === 'failed') return { text: 'Not paid', tone: 'unpaid' }
  if (status === 'due' || status === 'none') {
    if (detail.booking.payMethod === 'cash') return { text: 'Pay at court', tone: 'unpaid' }
    return { text: 'Not paid', tone: 'unpaid' }
  }
  return null
}

export async function BookingDetails({ detail, token, back, saved, paid, checkout, past = false, asking = false }: {
  detail: BookingDetail & { moveRequest?: MoveCard | null }
  token: string | null; back: { href: string; label: string } | null; saved?: string; paid?: string; checkout?: string; past?: boolean; asking?: boolean
}) {
  const h = detail.headline
  const moveAsk = detail.moveAsk
  const moveRequest = detail.moveRequest ?? null
  const cancelQuote = detail.cancelQuote ? cancelQuoteFromGenerated(detail.cancelQuote) : null
  const { booking, session } = detail
  const plannedCharge = booking.status === 'confirmed' ? detail.plannedCharge : null
  const chargeLater = booking.status === 'confirmed' && plannedCharge != null
  const quoteChargeAt = cancelQuote?.together?.chargeAt ?? cancelQuote?.players[0]?.money.chargeAt ?? null
  const pcPrice = plannedCharge?.amountCents ?? null
  const pcFee = plannedCharge?.processingFeeCents ?? null
  const pcAt = plannedCharge?.chargeAt ?? null
  const plannedAt = pcAt ? (pcAt instanceof Date ? pcAt.toISOString() : pcAt) : null
  const chargeMoment = plannedAt || quoteChargeAt ? formatHeldUntil((plannedAt ?? quoteChargeAt) as string, session.timezone) : null
  const chargeChip = !chargeLater ? null : plannedCharge && pcPrice !== null && pcFee !== null
    ? `Card · ${formatMoney(plannedCharge.totalCents)} total (${formatMoney(pcPrice)} + ${formatMoney(pcFee)} fee)${chargeMoment ? ` · ${chargeMoment}` : ''}`
    : `Card · ${formatMoney(booking.priceCents)}${chargeMoment ? ` · ${chargeMoment}` : ''}`
  const waitPlace = (detail as typeof detail & { waitPlace?: WaitPlace | null }).waitPlace ?? null
  const expiredOffer = waitPlace?.state === 'ended' && waitPlace.endReason === 'expired'
  const cancelled = booking.status === 'cancelled' || booking.status === 'late_cancelled'
  const joinPanelOpen = detail.joinCard?.state === 'open' || detail.joinCard?.state === 'declined' || detail.joinCard?.state === 'withdrawn' || detail.joinCard?.state === 'superseded'
  const viewableClass = session.status !== 'cancelled' && session.startsAt.getTime() > businessNow().getTime()
  const showViewClass = viewableClass && ((waitPlace?.state === 'ended' && waitPlace.endReason === 'expired') || booking.status === 'declined' || booking.status === 'withdrawn')
  const claimLabel = detail.hold ? null : openClaimLabel(detail.orderStatus)
  const claimInHeadline = !detail.hold && h.title === BOOKING_COPY.claimPendingTitle.replace('{coach}', session.providerName.trim().split(/\s+/)[0] || session.providerName)
  const auth = await resolveAuth()
  const payScope = auth?.kind === 'web' ? payScopeOf(auth.authSessionKey, auth.actor.userId, booking.id) : null
  const stopped = detailStopped(detail)
  const notBookedYet = booking.status === 'offered' || booking.status === 'invited'
  const howToPay = detail.howToPay && !chargeLater && !notBookedYet
    ? <HowToPayCard payScope={payScope} howToPay={detail.howToPay} sentShownAbove={claimInHeadline || Boolean(claimLabel)} target={{ bookingId: booking.id, orderId: detail.order?.id ?? null }} token={token}
        cardFirst={booking.paymentStatus === 'failed'}
        qr={{ venmo: await qrSvg(detail.howToPay.venmo?.qr ?? null), zelle: await qrSvg(detail.howToPay.zelle?.qr ?? null) }}
        otherWays={(detail.howToPay.method || booking.paymentStatus === 'failed') && detail.payByCard ? <PayByCardButton bookingId={booking.id} token={token} quote={detail.payByCard} /> : null} />
    : null
  const kidNames = detail.playerName.split(/, | and /).map((n) => n.trim().split(/\s+/)[0] || n.trim()).filter(Boolean)
  const isSelf = booking.playerId !== null && booking.playerId === auth?.actor.playerId
  const sessionKindForCard = session.kind as string
  const inviteQuote = booking.status === 'invited' && booking.playerId
    ? await ask(getJoinQuote, { path: { sessionId: session.id }, query: { playerId: booking.playerId } }).catch(() => null)
    : null
  const inviteKindNoun = sessionKindForCard === 'group' || sessionKindForCard === 'semi_private' ? 'group lesson' : sessionKindForCard === 'hitting' ? 'hitting session' : sessionKindForCard === 'camp' ? 'camp' : sessionKindForCard === 'tournament' ? 'tournament' : 'private lesson'
  const inviteWho = isSelf ? 'me' : firstName(detail.playerName)
  const inviteFreeLine = booking.status === 'invited' && inviteQuote
    ? inviteQuote.cancelState === 'too_late'
      ? inviteTooLateLine(inviteQuote.cancelWindowHours, detail.confirmAll != null)
      : inviteQuote.freeCancelUntil
        ? `Free to cancel until ${ruleDayUntil(inviteQuote.freeCancelUntil instanceof Date ? inviteQuote.freeCancelUntil.toISOString() : inviteQuote.freeCancelUntil, session.timezone, businessDayIn(session.timezone), false)}.`
        : inviteQuote.cancelState === 'no_fee' ? 'Free to cancel.' : null
    : null
  const inviteAnswerLine = booking.status === 'invited' && booking.offerExpiresAt
    ? `${moveAnswerByLine(booking.offerExpiresAt instanceof Date ? booking.offerExpiresAt.toISOString() : booking.offerExpiresAt, session.timezone).text}.`
    : null

  const inviteCard: InviteSheetInvite | null = booking.status === 'invited' ? {
    bookingId: booking.id, inviteId: booking.id,
    kind: sessionKindForCard === 'group' || sessionKindForCard === 'semi_private' ? 'group' : sessionKindForCard === 'hitting' ? 'hitting' : sessionKindForCard === 'camp' || sessionKindForCard === 'tournament' ? sessionKindForCard : 'lesson',
    title: session.title, invitedBy: session.providerName, startsAt: session.startsAt, endsAt: session.endsAt,
    timezone: session.timezone, answerBy: booking.offerExpiresAt ?? null, priceCents: booking.priceCents,
    forPlayer: !isSelf && booking.playerId ? { playerId: booking.playerId, name: detail.playerName } : null,
  } : null
  const coachBack = back ? `/b/${booking.id}?from=${encodeURIComponent(back.href)}` : `/b/${booking.id}`
  const peopleRows: PeopleRow[] = [
    ...(!isSelf ? [{ label: kidNames.length > 1 ? 'Players' : 'Player', names: kidNames.map((name) => ({ name, photoUrl: null })) }] : []),
    { label: session.kind === 'hitting' ? 'With' : 'Coach', names: [{ name: session.providerName, photoUrl: (detail as { coachPhoto?: string | null }).coachPhoto ?? null }], href: `/p/${session.providerSlug}?from=${encodeURIComponent(coachBack)}` },
  ]
  const priceText = booking.priceCents > 0
    ? kidNames.length > 1 ? `${formatMoney(booking.priceCents)} each` : formatMoney(booking.priceCents)
    : null
  const level = levelLabel(session.levelSystem, session.levelMin, session.levelMax)
  const cancelReason = booking.cancelReasonKey ? (MOVE_REASON_LABELS[booking.cancelReasonKey] ?? booking.cancelReasonKey) : null
  const coachFirst = session.providerName.trim().split(/\s+/)[0] || session.providerName
  const outcome = cancelled ? cancelOutcomeSentence({
    late: booking.status === 'late_cancelled', paidCents: detail.paidCents, refundedCents: detail.refundedCents, feeKeptCents: detail.paidFeeCents,
    method: booking.payMethod, credit: booking.paymentStatus === 'credit' || booking.packagePurchaseId !== null, lessonsLeft: detail.prepaidLessonsLeft,
    reportedPending: detail.paymentReview?.status === 'pending', reportOpen: detail.claimState != null && detail.claimState.messageLabel === null, kind: session.kind,
    externalPaid: booking.paymentStatus === 'paid_external', priceCents: booking.priceCents, lateFeeCents: detail.cancelled?.lateFeeCents ?? 0,
    directCents: detail.refundDirect?.amountCents ?? null, directMethod: detail.refundDirect?.method ?? null,
    sentCents: detail.refundSent?.amountCents ?? null, sentMethod: detail.refundSent?.method ?? null,
  }, coachFirst) : null
  const moveCancelLine = cancelled && moveRequest?.endReason === 'declined' && moveRequest?.ifDeclined === 'cancel' && moveRequest.dates[0]
    ? moveCancelMiddle(moveRequest.dates[0])
    : null
  const acceptedFirst = moveRequest?.state === 'applied' ? moveRequest.dates[0] ?? null : null
  const acceptedLine = !moveAsk && detail.change.state === 'accepted' && acceptedFirst && moveRequest && moveRequest.askedBy !== 'player'
    ? moveRequest.appliedBy === 'move_now'
      ? coachMovedFromLine(coachFirst, moveRequest.kind === 'class' ? 'class' : lessonNoun(acceptedFirst), oldOneText(acceptedFirst))
      : ownAcceptedLine(isSelf ? 'You' : (moveRequest.players.filter((p) => p.answer === 'yes').map((p) => firstName(p.name)).join(' and ') || kidNames[0] || 'You'), newOneText(acceptedFirst))
    : null
  const placeLines = [
    ...(session.locationAddress ? [session.locationAddress] : []),
    ...(session.locationNote ? [session.locationNote] : []),
    ...(session.courtStatus === 'booked' ? [`Court booked${session.courtConfirmation ? ` · #${session.courtConfirmation}` : ''}`] : []),
    ...(session.courtStatus === 'walk_up' ? ['First-come courts: arrive a few minutes early.'] : []),
  ]
  const mapsQuery = session.locationName ? encodeURIComponent([session.locationName, session.locationAddress].filter(Boolean).join(', ')) : null
  const paidAlready = booking.paymentStatus === 'paid' || booking.paymentStatus === 'paid_external' || booking.paymentStatus === 'credit'
  const payEntryShown = booking.status === 'invited' || Boolean(detail.hold) || Boolean(detail.payByCard)
    || (booking.status === 'held' && !detail.hold)
    || ((booking.status === 'held' || (booking.status === 'confirmed' && !past && !paidAlready)) && !claimLabel)
  return (
    <div className="mx-auto w-full max-w-[730px] space-y-2.5 px-4 pt-3.5">
      {back && <BackLink href={back.href} label={back.label} />}
      {stopped && <StoppedBox stopped={stopped} />}
      {checkout === 'cancelled' && !paidAlready
        ? <p className="rounded-xl bg-gray-100 p-4 text-sm">{RETURN_COPY.cancelled}</p>
        : <PaymentChecking pending={(detail.pendingPayment || checkoutNoticeOf({ checkout }) === 'checking') && !paidAlready && !payEntryShown} />}
      {saved && !paidAlready && <p className="rounded-xl bg-green-50 p-4 text-sm font-medium text-green-900">{INVITE_COPY.cardSaved}</p>}
      {paid && booking.status === 'confirmed' && (paidAlready || claimLabel || chargeLater) && (
        <div className="rounded-xl bg-green-50 p-4 text-sm text-green-900">
          <p className="font-medium">{paidBookedLine(kidNames, isSelf, session.providerName.trim().split(/\s+/)[0] || session.providerName, session.kind === 'group' || session.kind === 'semi_private')}</p>
          {booking.paymentStatus === 'credit' && <p className="mt-1">1 prepaid lesson used · {detail.prepaidLessonsLeft} left.</p>}
          {claimLabel && (booking.payMethod === 'venmo' || booking.payMethod === 'zelle') && <p className="mt-1">{claimLabel}</p>}
        </div>
      )}
      {paid && !stopped && booking.status !== 'confirmed' && h.tone === 'wait' && (
        <p className="rounded-xl bg-blue-50 p-4 text-sm">Payment received. Confirming your spot… refresh in a moment.</p>
      )}
      {detail.hold && <HoldNotice hold={detail.hold} target={{ bookingId: booking.id }} token={token} />}
      {cancelled && (
        <div className="rounded-[13px] p-3 text-sm font-medium" style={{ backgroundColor: '#FFF0ED', color: '#932924' }}>
          <p className="flex items-start gap-2"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />Cancelled. Everyone involved was told.{moveCancelLine ? ` ${moveCancelLine}` : ''}{outcome ? ` ${outcome}` : ''}</p>
        </div>
      )}
      {cancelled && cancelReason && (
        <div className="rounded-[13px] border bg-white p-3 text-sm" style={{ borderColor: '#E0E8E4' }}>
          <p className="text-xs" style={{ color: '#566761' }}>Reason</p>
          <p className="mt-1 flex items-center gap-2"><MoveReasonIcon reasonKey={booking.cancelReasonKey ?? ''} /><span className="font-semibold">{cancelReason}</span>{booking.cancelNote && <span className="text-muted-foreground"> · {booking.cancelNote}</span>}</p>
        </div>
      )}
      <EventColorCard kind={session.kind} startsAt={session.startsAt.toISOString()} endsAt={session.endsAt.toISOString()} timeZone={session.timezone}
        title={session.title} place={session.locationName ?? ''} placeLines={placeLines} mapHref={mapsQuery ? `https://maps.google.com/?q=${mapsQuery}` : null} />
      {!cancelled && booking.paymentStatus === 'failed' && h.tone === 'bad' && (
        <div className="flex items-start gap-2 rounded-[13px] bg-[#FFF5DF] p-4 text-sm text-[#674709]">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p className="font-medium">{h.title}</p>
        </div>
      )}
      {joinPanelOpen && detail.joinCard && !waitPlace && <JoinRequestPanel card={detail.joinCard} bookingId={booking.id} token={token} sessionId={session.id} providerId={session.providerId} showViewClass={showViewClass} />}
      {waitPlace?.state === 'ended' && waitPlace.endReason === 'expired' && <WaitPlacePanel place={waitPlace} coachFirst={session.providerName.trim().split(/\s+/)[0] || session.providerName}
        kidName={waitPlace.player.playerId === auth?.actor.playerId ? null : waitPlace.player.name.trim().split(/\s+/)[0] || waitPlace.player.name}
        timeZone={session.timezone} token={token} />}
      {!cancelled && (moveRequest
        ? <MoveRequestBox card={moveRequest} token={token} bookingId={booking.id} coachName={session.providerName} sessionKind={session.kind} currentPlace={session.locationName ?? ''} timeZone={session.timezone} chargeCents={plannedCharge?.totalCents ?? (detail.howToPay?.method ? null : detail.payByCard?.totalCents ?? null)} nowDay={businessDayIn(session.timezone)} youPlayerId={isSelf ? booking.playerId : null} sessionId={session.id} />
        : moveAsk && <MoveAskCard bookingId={booking.id} token={token} ask={moveAsk} cancelConfirm={detail.cancelTerms?.rule ?? detail.cancelConfirm} />)}
      {!cancelled && !moveAsk && acceptedFirst && detail.change.state === 'accepted' && (acceptedLine && moveRequest ? (
        <div className="space-y-2">
          <p className="rounded-xl bg-green-50 p-4 text-sm font-medium text-green-900">{acceptedLine}</p>
          <MoveReasonLine reason={moveRequest.reason} note={moveRequest.note} />
        </div>
      ) : !moveRequest ? <p className="rounded-xl bg-green-50 p-4 text-sm font-medium text-green-900">{MOVE_COPY.okDone}</p> : null)}
      <EventPeopleCard rows={peopleRows} priceText={cancelled || expiredOffer ? null : priceText} pill={cancelled || booking.status === 'invited' || (past && booking.payMethod === 'cash') ? null : chargeChip ? { text: chargeChip, tone: 'unpaid' } : claimLabel ? { text: claimLabel, tone: 'unpaid' } : pricePillOf(detail)} />
      {booking.status === 'invited' && (
        <div className="space-y-1 text-sm">
          <p className="font-medium">{session.providerName.trim().split(/\s+/)[0] || session.providerName} invited {inviteWho} to this {inviteKindNoun} · {formatMoney(booking.priceCents)}.</p>
          {inviteFreeLine && <p className="text-muted-foreground">{inviteFreeLine}</p>}
          {inviteAnswerLine && <p className="text-muted-foreground">{inviteAnswerLine}</p>}
        </div>
      )}
      {(session.description || session.note) && !past && <p className="text-sm" style={{ color: '#43564E' }}>{[session.description, session.note].filter(Boolean).join(' · ')}</p>}
      {detail.shareText && <p className="text-sm text-muted-foreground">{detail.shareText}</p>}
      {detail.paidCents > 0 && booking.paymentStatus !== 'credit' && !cancelled && kidNames.length < 2 && (
        <p className="text-sm text-muted-foreground">
          {PAY_COPY.paidLine.replace('{amount}', formatMoney(detail.paidCents))}{detail.refundedCents > 0 && ` · ${PAY_COPY.refundedLine.replace('{amount}', formatMoney(detail.refundedCents))}`}{detail.paidFeeCents > 0 && `, ${PAY_COPY.feeLine.replace('{fee}', formatMoney(detail.paidFeeCents))}`}
        </p>
      )}
      {booking.paymentStatus === 'paid_external' && !cancelled && <p className="text-sm text-muted-foreground">{paymentLabel(booking.paymentStatus, booking.payMethod)}</p>}
      {detail.refundDirect && !cancelled && <p className="text-sm font-medium">{directSendsLine(detail.refundDirect.payeeName.trim().split(/\s+/)[0] || detail.refundDirect.payeeName, detail.refundDirect.amountCents, detail.refundDirect.method)}</p>}
      {detail.refundSent && !cancelled && <p className="text-sm text-muted-foreground">{detail.refundSent.text}</p>}
      {detail.claimState && <div className="space-y-2 text-sm"><p className="font-medium">{detail.claimState.text}</p>{detail.claimState.messageLabel && <StartThreadButton target={{ providerId: detail.claimState.providerId }} label={detail.claimState.messageLabel} />}</div>}
      {waitPlace && booking.status !== 'waitlisted' && booking.status !== 'offered' && !(waitPlace.state === 'ended' && waitPlace.endReason === 'expired') && <WaitPlacePanel place={waitPlace} coachFirst={session.providerName.trim().split(/\s+/)[0] || session.providerName}
        kidName={waitPlace.player.playerId === auth?.actor.playerId ? null : waitPlace.player.name.trim().split(/\s+/)[0] || waitPlace.player.name}
        timeZone={session.timezone} token={token} />}
      {!expiredOffer && (
      <BookingPaymentChoices key={`${booking.id}:${detail.prepaidLessonsLeft}`} bookingId={booking.id} token={token} prepaidLessonsLeft={detail.prepaidLessonsLeft} payClosed={cancelled || booking.status === 'declined' || booking.status === 'withdrawn' || paidAlready || Boolean(claimLabel)}>
        <div id="pay" className="space-y-3">
        {howToPay && detail.howToPay?.method && howToPay}
        {detail.changeMethod && <ChangeMethod bookingId={booking.id} token={token} title={detail.changeMethod.title} options={detail.changeMethod.options} />}
        </div>
        <BookingActions bookingId={booking.id} token={token} status={booking.status} card={collectionOf(booking)}
          cancelSummary={detail.cancelTerms?.summary ?? null} cancelRule={detail.cancelTerms?.rule ?? null} canCancel={Boolean(detail.cancelTerms) && detail.access !== 'provider'} access={detail.access}
          payByCard={detail.howToPay?.method ? null : detail.payByCard} plannedChargeCents={plannedCharge?.totalCents ?? null} confirmAll={detail.confirmAll} invite={detail.invite} inviteCard={inviteCard} seriesWaiting={detail.seriesWaiting} cancelLabel={detail.cancelLabel} cancelAll={detail.cancelAll} cancelConfirm={detail.cancelConfirm} calendarUrl={detail.calendarUrl} held={Boolean(detail.hold)} afterPay={howToPay && !detail.howToPay?.method ? howToPay : null}
          sessionTitle={session.title} sessionKind={session.kind} sessionPlace={session.locationName ?? ''} sessionStartsAt={session.startsAt.toISOString()} sessionEndsAt={session.endsAt.toISOString()} sessionTimezone={session.timezone} coachName={session.providerName} cancelQuote={cancelQuote} openRequest={moveRequest} nowDay={businessDayIn(session.timezone)} past={past}
          providerId={session.providerId} sessionId={session.id} groupChat={(session.kind === 'group' || session.kind === 'semi_private') && session.offeringId != null && booking.status !== 'invited' && booking.status !== 'waitlisted'}
          balanceCents={detail.balanceDueCents} priceCents={booking.priceCents}
          paid={booking.paymentStatus === 'paid' || booking.paymentStatus === 'paid_external' || booking.paymentStatus === 'credit'} reported={Boolean(claimLabel)} moveWaiting={moveRequest?.state === 'open' && moveRequest.askedBy === 'coach'} hasWaitPlace={waitPlace !== null} hasPayTarget={!notBookedYet && (detail.payByCard != null || detail.howToPay != null)} showViewClass={showViewClass} hasJoinPanel={joinPanelOpen} failed={booking.paymentStatus === 'failed'} chargeLater={chargeLater} asking={asking} />
        {detail.balanceDueCents > 0 && !chargeLater && !notBookedYet && !detail.canPayBalance && !howToPay && detail.access !== 'provider' && (
          <p className="text-center text-sm text-muted-foreground">{formatMoney(detail.balanceDueCents)} left to pay {session.providerName}. Please pay them by cash, Venmo or Zelle.</p>
        )}
      </BookingPaymentChoices>
      )}
      {waitPlace && (booking.status === 'waitlisted' || booking.status === 'offered') && !(waitPlace.state === 'ended' && waitPlace.endReason === 'expired') && <WaitPlacePanel place={waitPlace} coachFirst={session.providerName.trim().split(/\s+/)[0] || session.providerName}
        kidName={waitPlace.player.playerId === auth?.actor.playerId ? null : waitPlace.player.name.trim().split(/\s+/)[0] || waitPlace.player.name}
        timeZone={session.timezone} token={token} />}
      {past && !cancelled && session.kind === 'hitting' && <p className="text-sm">Completed.</p>}
      {past && !cancelled && session.kind !== 'hitting' && (
        <div className="space-y-1 text-sm">
          <p className="text-xs" style={{ color: '#566761' }}>Notes</p>
          <p className="text-sm" style={{ color: '#43564E' }}>{session.note || session.description || 'No notes recorded.'}</p>
        </div>
      )}
      {!(past && session.kind === 'hitting') && !expiredOffer && level && <p className="text-sm" style={{ color: '#43564E' }}>{level}</p>}
      {!(past && session.kind === 'hitting') && !expiredOffer && detail.confirmationTitle && <p className="text-sm font-medium">{detail.confirmationTitle}</p>}
      {!(past && session.kind === 'hitting') && !expiredOffer && detail.summaryText && <p className="text-sm text-muted-foreground">{detail.summaryText}</p>}
      {(session.kind === 'group' || session.kind === 'semi_private') && session.offeringId && !expiredOffer && (
        <ViewClassLink offeringId={session.offeringId} />
      )}
    </div>
  )
}
