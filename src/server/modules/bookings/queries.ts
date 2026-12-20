import type { PayMethod } from '@/lib/pay-methods'
import { payOptionsFor, type PayOption } from '../payments/payhow'
import { claimStateFor, type ClaimState } from '../payments/claim-checks'
import { orderSummary, playersText, type OrderSummary } from '../payments/orders'
import { spanText } from './series-span'
import { lessonsNoun } from '../schedule/series-notice'
import { formatDateTime } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { cardFeeNow, processingFeeCents, type CardQuote } from '@/lib/fees'
import { fail } from '../../errors'
import { businessNow } from '../../business-clock'
import { SESSION_SELECT, getSession, type SessionView } from '../schedule/sessions'
import type { Actor } from '../users/accounts'
import { BOOKING_COLUMNS, bookingCard, cancellationTerms, courtAskText, payable, requireBooking, type Booking, type CancellationTerms, moveAskText, whoseBooking } from './engine'
import { bookingHeadline, type BookingHeadline } from './headline'
import { confirmationTitleFor } from './confirmation'
import { openClaimLabel } from '@/lib/order-status-label'
import { verifyBookingToken } from './links'
import { OPEN_STATUSES } from './status'
import { TO_PAY_COPY, MARK_PAID_COPY, ADMIT_COPY, admitConfirmText, BOOKING_COPY, INVITE_COPY, formatMoney, MOVE_COPY, OFFERING_NOUNS, PAY_METHOD_LABELS, lessonWhat, markPaidConfirm, moneyFateText, notPaidAmount, paymentLabel, ROSTER_PAYMENT_LABELS, type Tier   } from '@/lib/format'
import { COACH_PHOTO_SQL, playerRatings, type Rating } from '../users/players'
import { admitMax, clashText, offerExpiry } from './engine'
import { CARD_LEFT_SQL, noShowConfirmText, removeConfirmText } from './confirm-texts'
import { canRemind, failedChargeAt, getOwed, OWED_AMOUNT_SQL, payDeadline, payWindowOpen, OWED_SQL, PLAYER_OWES_SQL, remindedText, whoText } from './owed'
import { providerTimeZone } from '../providers/profile'
import { claimFor, claimColumns, sentClaimOf, shownMethodSql, unclaimed, type ClaimColumns, type HowToPay, type SentClaim } from '../payments/direct'
import { refundsFor, refundSumsSql, refundViews, type RefundDue, type RefundSent, type RefundSums } from '../payments/refunds-due'
import { bookingHowToPay } from './sent'
import { outsideMethods, paidFixes, type OutsideMethod, type PaidFix } from '../payments/paid-fix'
import { bookedTexts, inviteTexts, seriesCancelTexts, type CancelAll, type ConfirmAll, type InvitePicker, type SeriesWaiting } from './invite-texts'
import { heldFor, type HeldNotice } from '../payments/holds'
import { orderStatusFor, PAYER_SQL, payerStatuses, type OrderStatus } from '../payments/order-status'
import { canUsePrepaidForBooking, prepaidBalance, prepaidPaymentBlock } from './prepaid'
import { bookingTags, focusView, LIVE_BOOKING_SQL, sessionFocus, type EditableFocus, type FocusView } from '../progress/progress'

export type BookingAccess = 'owner' | 'provider'

export async function bookingAccess(db: Db, actor: Actor, booking: Booking, token?: string | null): Promise<BookingAccess> {
  if (actor.providerId === booking.providerId) return 'provider'
  if (actor.userId === booking.bookedByUserId) return 'owner'
  const managed = booking.playerId && await maybeOne(db, `SELECT 1 FROM players WHERE id = $1 AND (user_id = $2 OR guardian_user_id = $2)`, [booking.playerId, actor.userId])
  if (managed) return 'owner'
  if (verifyBookingToken(booking.id, token)) {
    throw fail.forbidden('This booking belongs to another account. Sign in with the mobile number or email it was booked with.', { reason: 'booking_other_account' })
  }
  throw fail.notFound('Booking')
}

export interface BookingDetail {
  booking: Booking
  orderStatus: OrderStatus | null
  hold: HeldNotice | null
  moveAsk: { text: string; okLabel: string; cantLabel: string } | null
  // Build 83 C: per-booking acceptance state for the latest coach move/edit.
  // rev is the moved_at timestamp (ISO); 'none' when never moved.
  change: { rev: string | null; state: 'pending' | 'accepted' | 'none' }
  // Build 84 block-review: payment hold state. pending = submitted at block
  // and settlement held while the pair is blocked; resolved = pair unblocked
  // (payout flows normally). null = never submitted: settle normally.
  // Visible to booking access holders only (pair members); carries no
  // actor, reason, or block direction.
  paymentReview: { status: 'pending' | 'resolved'; transferred: boolean; createdAt: Date; resolvedAt: Date | null } | null
  rescheduledFrom: string | null
  rescheduledBy: 'family' | 'coach' | null
  session: SessionView
  playerName: string
  pendingPayment: boolean
  prepaidLessonsLeft: number
  refundedCents: number
  cancelTerms: CancellationTerms | null
  access: BookingAccess
  headline: BookingHeadline
  confirmationTitle: string | null
  balanceDueCents: number
  canPayBalance: boolean
  payByCard: CardQuote | null
  howToPay: HowToPay | null
  refundDirect: RefundDue | null
  refundSent: RefundSent | null
  paidCents: number
  confirmAll: ConfirmAll | null
  invite: InvitePicker | null
  summaryText: string | null
  seriesWaiting: SeriesWaiting | null
  priceText: string | null
  coachPhoto: string | null
  shareText: string | null
  suggestedMethod: PayMethod | null
  cancelConfirm: string | null
  cancelLabel: string | null
  cancelAll: CancelAll | null
  calendarUrl: string | null
  claimState: ClaimState | null
  changeMethod: { title: string; options: PayOption[] } | null
  order: OrderSummary | null
  focus: FocusView | null
  tags: EditableFocus | null
}

async function orderOwed(db: Db, booking: Booking): Promise<{ cents: number; players: string } | null> {
  if (!booking.orderId) return null
  const siblings = await db.query<{ id: string; playerName: string }>(`SELECT id, player_name AS "playerName" FROM bookings WHERE order_id = $1 ORDER BY order_position, created_at, id`, [booking.orderId])
  const owing: { cents: number; name: string }[] = []
  for (const s of siblings) {
    const owed = await getOwed(db, s.id, businessNow())
    if (owed && !owed.sentAt) owing.push({ cents: owed.amountCents, name: s.playerName })
  }
  return owing.length > 1 ? { cents: owing.reduce((n, o) => n + o.cents, 0), players: playersText(owing.map((o) => o.name)) } : null
}

const chosenPriceText = (b: Pick<Booking, 'status' | 'priceCents' | 'payMethod' | 'paymentStatus'>) => (b.status !== 'invited' && b.priceCents > 0 && (b.payMethod || b.paymentStatus === 'credit')
  ? `${formatMoney(b.priceCents)} · ${b.paymentStatus === 'credit' ? BOOKING_COPY.packagePaid : PAY_METHOD_LABELS[b.payMethod!]}` : null)

async function rescheduledFor(db: Db, booking: Pick<Booking, 'id' | 'movedByCoach'>, timezone: string): Promise<Pick<BookingDetail, 'rescheduledFrom' | 'rescheduledBy'>> {
  const moved = await maybeOne<{ from: Date | null }>(db, `SELECT moved_from AS "from" FROM bookings WHERE id = $1`, [booking.id])
  if (!moved?.from) return { rescheduledFrom: null, rescheduledBy: null }
  return {
    rescheduledFrom: formatDateTime(new Date(moved.from), timezone),
    rescheduledBy: booking.movedByCoach ? 'coach' : 'family',
  }
}

async function reviewFor(db: Db, bookingId: string): Promise<BookingDetail['paymentReview']> {
  const [row] = await db.query<{ status: 'pending' | 'resolved'; transferred: boolean; createdAt: Date; resolvedAt: Date | null }>(
    `SELECT status, transferred, created_at AS "createdAt", resolved_at AS "resolvedAt" FROM booking_payment_reviews WHERE booking_id = $1`, [bookingId])
  return row ?? null
}

async function changeFor(db: Db, bookingId: string): Promise<BookingDetail['change']> {
  const row = await maybeOne<{ movedAt: Date | null; answeredAt: Date | null }>(db,
    `SELECT moved_at AS "movedAt", move_answered_at AS "answeredAt" FROM bookings WHERE id = $1`, [bookingId])
  if (!row?.movedAt) return { rev: null, state: 'none' }
  return { rev: row.movedAt.toISOString(), state: row.answeredAt ? 'accepted' : 'pending' }
}

async function moveAskFor(db: Db, booking: Booking, session: SessionView, access: string): Promise<BookingDetail['moveAsk']> {
  if (access === 'provider' || booking.status !== 'confirmed' || new Date(session.startsAt).getTime() <= businessNow().getTime()) return null
  const moved = await maybeOne<{ from: Date | null; at: Date; courtAt: Date | null; timeAt: Date | null }>(db,
    `SELECT moved_from AS "from", moved_at AS at, move_court_at AS "courtAt", move_time_at AS "timeAt" FROM bookings WHERE id = $1 AND moved_at IS NOT NULL AND move_answered_at IS NULL`, [booking.id])
  if (!moved) return null
  // The prompt names exactly what the latest revision touched: time delta
  // and/or new court — never a stale dimension. History (moved_from) is
  // preserved in the DB either way.
  const at = new Date(moved.at).getTime()
  const court = !!(moved.courtAt && new Date(moved.courtAt).getTime() === at)
  const time = !!(moved.timeAt && new Date(moved.timeAt).getTime() === at)
  const place = session.locationName ?? 'a new court'
  const whose = await whoseBooking(db, booking)
  let text: string
  if (court && time && moved.from) text = moveAskText(session.providerName, whose, session.title, moved.from, session.startsAt, session.timezone, place)
  else if (court) text = courtAskText(session.providerName, whose, session.title, place)
  else if (moved.from) text = moveAskText(session.providerName, whose, session.title, moved.from, session.startsAt, session.timezone)
  else text = courtAskText(session.providerName, whose, session.title, place)
  return { text, okLabel: MOVE_COPY.okLabel, cantLabel: MOVE_COPY.cantLabel }
}

async function shareTextFor(db: Db, booking: Booking, session: SessionView): Promise<string | null> {
  if (session.kind !== 'semi_private' || !['confirmed', 'held', 'attended'].includes(booking.status)) return null
  const [{ n }] = await db.query<{ n: number }>(
    `SELECT count(DISTINCT booked_by_user_id)::int AS n FROM bookings WHERE session_id = $1 AND booked_by_user_id <> $2 AND status IN ('confirmed','held','attended')`, [booking.sessionId, booking.bookedByUserId])
  if (!n) return null
  return (n === 1 ? BOOKING_COPY.sharedOne : BOOKING_COPY.sharedMany).replace('{n}', String(n))
}

function requestTextFor(booking: Booking, session: SessionView): string {
  const coach = session.providerName.trim().split(/\s+/)[0] || session.providerName
  const head = BOOKING_COPY.requestSoon.replace('{coach}', coach)
  if (booking.priceCents <= 0) return head
  if (!booking.payMethod || booking.payMethod === 'card') return `${head} ${BOOKING_COPY.requestCard.replace('{coach}', coach).replace('{amount}', formatMoney(booking.priceCents + processingFeeCents(booking.priceCents)))}`
  const by = formatDateTime(payDeadline(session, session.cancelWindowHours, booking.payMethod, booking.cardTiming), session.timezone, { hour: undefined, minute: undefined })
  return `${head} ${BOOKING_COPY.requestPay.replace('{coach}', coach).replace('{amount}', formatMoney(booking.priceCents)).replace('{when}', by)}`
}

async function waitlistText(db: Db, booking: Booking, session: SessionView): Promise<string> {
  const [{ n }] = await db.query<{ n: number }>(
    `SELECT count(*)::int + 1 AS n FROM bookings WHERE session_id = $1 AND status = 'waitlisted' AND (waitlisted_at, created_at, id) < ($2, $3, $4)`,
    [booking.sessionId, booking.waitlistedAt ?? booking.createdAt, booking.createdAt, booking.id])
  const fill = (text: string) => text.replace('{n}', String(n))
  const ends = ` ${BOOKING_COPY.waitEnds.replace('{when}', formatDateTime(session.startsAt, session.timezone))}`
  if (booking.priceCents <= 0) return `${fill(BOOKING_COPY.waitFree)}${ends}`
  const method = booking.payMethod
  if (!method || method === 'card') {
    const minutes = Math.round((offerExpiry(session, businessNow().getTime()).getTime() - businessNow().getTime()) / 60_000)
    const window = minutes >= 120 ? `${Math.round(minutes / 60)} hours` : minutes >= 60 ? '1 hour' : `${minutes} minutes`
    return `${fill(BOOKING_COPY.waitCard).replace('{window}', window).replace('{amount}', formatMoney(booking.priceCents + processingFeeCents(booking.priceCents)))}${ends}`
  }
  const coach = session.providerName.trim().split(/\s+/)[0] || session.providerName
  return `${fill(BOOKING_COPY.waitDirect).replace('{coach}', coach).replace('{amount}', formatMoney(booking.priceCents)).replace('{how}', method === 'cash' ? 'in cash' : `by ${PAY_METHOD_LABELS[method]}`)}${ends}`
}

export async function getBookingDetail(db: Db, actor: Actor, bookingId: string, token?: string | null): Promise<BookingDetail> {
  const booking = await requireBooking(db, bookingId)
  const access = await bookingAccess(db, actor, booking, token)
  const [session, pending, payment, paid] = await Promise.all([
    getSession(db, booking.sessionId),
    maybeOne(db, `SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'`, [booking.id]),
    maybeOne<{ n: number }>(db, `SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS n FROM payments WHERE booking_id = $1`, [booking.id]),
    maybeOne<{ n: number }>(db, `SELECT COALESCE(sum(amount_cents + processing_fee_cents), 0)::int AS n FROM payments WHERE booking_id = $1 AND status IN ('succeeded','partially_refunded','refunded','disputed')`, [booking.id]),
  ])
  const open = OPEN_STATUSES.includes(booking.status) && new Date(session!.startsAt).getTime() > businessNow().getTime()
  const owed = await getOwed(db, booking.id, businessNow())
  const playerIsBooker = booking.playerId ? (await maybeOne<{ userId: string | null }>(db, `SELECT user_id AS "userId" FROM players WHERE id = $1`, [booking.playerId]))?.userId === booking.bookedByUserId : true
  const invited = booking.status === 'invited' && access !== 'provider'
  const { invite, confirmAll } = invited ? await inviteTexts(db, booking, session!, { all: BOOKING_COPY.confirmAll, one: BOOKING_COPY.confirmOne }) : { invite: null, confirmAll: null }
  const bookedRaw = access === 'provider' ? { summaryText: null, seriesWaiting: null } : await bookedTexts(db, booking, session!)
  const closedTogether = booking.status !== 'confirmed' ? bookedRaw.summaryText : bookedRaw.headerText ?? null
  const booked = { summaryText: booking.status !== 'confirmed' ? null : bookedRaw.summaryText, seriesWaiting: bookedRaw.seriesWaiting }
  const cancels = access === 'provider' ? { cancelLabel: null, cancelAll: null } : await seriesCancelTexts(db, booking, session!)
  const order = await orderSummary(db, booking.orderId)
  const shown = (await maybeOne<{ method: Booking['payMethod'] }>(db, `SELECT ${shownMethodSql('b')} AS method FROM bookings b WHERE b.id = $1`, [booking.id]))?.method ?? booking.payMethod
  const chosen = chosenPriceText({ ...booking, payMethod: shown })
  const priceText = order && chosen ? `${order.text} · ${chosen.split(' · ').at(-1)}` : chosen
  const claim = access === 'provider' || !owed ? null : sentClaimOf(owed)
  const coachFirst = session!.providerName.trim().split(/\s+/)[0] || session!.providerName
  const claimText = claim ? BOOKING_COPY.claimPending.replaceAll('{coach}', coachFirst).replace('{amount}', formatMoney(claim.amountCents)).replace('{method}', PAY_METHOD_LABELS[claim.method]) : null
  const waitText = booking.status === 'waitlisted' && access !== 'provider' ? await waitlistText(db, booking, session!) : null
  const requestText = booking.status === 'requested' && access !== 'provider' ? requestTextFor(booking, session!) : null
  const together = access === 'provider' || !owed || owed.sentAt ? null : await orderOwed(db, booking)
  const owedNow = owed && together ? { ...owed, amountCents: together.cents } : owed
  const claimOpen = Boolean(owedNow && sentClaimOf(owedNow))
  const leftCents = owedNow ? unclaimed(owedNow.amountCents, sentClaimOf(owedNow)) : 0
  const cardCents = claimOpen || !owedNow ? 0 : owedNow.amountCents
  const cardFee = together ? processingFeeCents(cardCents) : cardFeeNow(cardCents, ['confirmed', 'attended'].includes(booking.status) ? { priceCents: booking.priceCents, feeShareCents: booking.feeShareCents ?? null } : null)
  const cardDueCents = booking.paymentStatus === 'failed' && cardCents > 0 ? cardCents + cardFee : null
  const failedAt = await failedChargeAt(db, booking.id)
  const otherWays = (['venmo', 'zelle', 'cash'] as const).filter((m) => session!.methods.includes(m))
  const orCard = cardDueCents !== null && otherWays.length
    ? { plainCents: cardCents, how: `Pay ${TO_PAY_COPY.orCard.replace('{amount}', formatMoney(cardCents)).replace('{ways}', otherWays.map((m) => (m === 'cash' ? 'cash' : PAY_METHOD_LABELS[m])).join(' or ')).replace('{card}', formatMoney(cardDueCents))}` } : null
  const hitting = session!.kind === 'hitting'
  const orderStatus = await orderStatusFor(db, actor, { kind: 'booking', id: booking.id }, access === 'provider' ? 'receive' : 'pay')
  const headline = closedTogether ? { ...bookingHeadline(booking, session!, { playerIsBooker, claimText, waitText, requestText, cardDueCents, orCard, failedAt, owedCents: leftCents || null }), title: closedTogether } : bookingHeadline(booking, session!, { playerIsBooker, claimText, waitText, requestText, cardDueCents, orCard, failedAt, owedCents: leftCents || null })
  const confirmationTitle = await confirmationTitleFor(db, actor, { booking, session: session!, access, headline, grouped: Boolean(closedTogether || booked.summaryText || order), claimOpen: openClaimLabel(orderStatus) !== null })
  const [coachAvatar] = await db.query<{ photo: string | null }>(`SELECT avatar_url AS photo FROM users WHERE id = $1`, [session!.providerUserId])
  return {
    order,
    orderStatus,
    coachPhoto: coachAvatar?.photo ?? null,
    focus: hitting ? null : focusView((await sessionFocus(db, [booking.sessionId])).get(booking.sessionId) ?? []),
    tags: hitting ? null : { ...focusView(await bookingTags(db, booking.id)), canEdit: access === 'owner' && LIVE_BOOKING_SQL.includes(`'${booking.status}'`) },
    prepaidLessonsLeft: access === 'owner' && actor.userId === booking.bookedByUserId && canUsePrepaidForBooking(booking, session!)
      && !(await prepaidPaymentBlock(db, booking.id)) ? await prepaidBalance(db, actor.userId, session!) : 0,
    balanceDueCents: leftCents,
    canPayBalance: Boolean(owedNow?.canPayByCard) && access !== 'provider' && cardCents > 0,
    payByCard: owedNow?.canPayByCard && access !== 'provider' && cardCents > 0 ? { amountCents: cardCents, processingFeeCents: cardFee, totalCents: cardCents + cardFee } : null,
    howToPay: access === 'provider' ? null : await bookingHowToPay(db, together ? { ...booking, playerName: together.players } : booking, owedNow),
    ...(access === 'provider' ? { refundDirect: null, refundSent: null } : await refundsFor(db, { bookingId: booking.id }, { playerName: booking.playerName, payeeName: session!.providerName, timeZone: session!.timezone })),
    paidCents: paid?.n ?? 0,
    hold: access !== 'provider' && booking.status === 'held' ? await heldFor(db, 'booking_id', booking.id, booking.holdExpiresAt ?? null, session!.timezone, playerIsBooker ? null : booking.playerName.trim().split(/\s+/)[0]) : null,
    moveAsk: await moveAskFor(db, booking, session!, access),
    change: await changeFor(db, booking.id),
    paymentReview: await reviewFor(db, booking.id),
    ...(await rescheduledFor(db, booking, session!.timezone)),
    booking, session: session!, playerName: order ? order.playersText : booking.playerName, pendingPayment: Boolean(pending), refundedCents: payment?.n ?? 0, access,
    cancelTerms: open ? cancellationTerms(booking, session!, { byProvider: access === 'provider', claim: sentClaimOf((await claimFor(db, 'bookings', booking.id))!), ...(await bookingCard(db, booking.id)) }, businessNow().getTime()) : null,
    headline,
    confirmationTitle,
    confirmAll, invite, ...booked, ...cancels, priceText, shareText: access === 'provider' ? null : await shareTextFor(db, booking, session!),
    suggestedMethod: invite ? invite.preferredMethod : null,
    claimState: access === 'provider' ? null : await claimStateFor(db, { bookingId: booking.id }),
    changeMethod: access !== 'provider' && ['confirmed', 'attended', 'no_show', 'late_cancelled'].includes(booking.status) && booking.payMethod && booking.payMethod !== 'card' && !session!.methods.includes(booking.payMethod) && ['due', 'failed'].includes(booking.paymentStatus) && !owed?.sentAt
      ? { title: BOOKING_COPY.howWillYouPay, options: payOptionsFor(payable(session!)) } : null,
    calendarUrl: ['confirmed', 'held', 'offered', 'invited'].includes(booking.status) && new Date(session!.endsAt).getTime() > businessNow().getTime() ? `/api/bookings/${booking.id}/calendar${token ? `?t=${encodeURIComponent(token)}` : ''}` : null,
    cancelConfirm: open && access !== 'provider' ? BOOKING_COPY.cancelOne.replace('{whose}', playerIsBooker ? 'your' : `${booking.playerName.trim().split(/\s+/)[0]}’s`).replace('{noun}', OFFERING_NOUNS[session!.kind])
      .replace('{date}', formatDateTime(session!.startsAt, session!.timezone, { hour: undefined, minute: undefined })).replace('{money}', cancellationTerms(booking, session!, { byProvider: false, claim: sentClaimOf((await claimFor(db, 'bookings', booking.id))!), ...(await bookingCard(db, booking.id)) }, businessNow().getTime()).summary) : null,
  }
}

export interface MyBooking extends Booking { session: SessionView; priceText: string | null; inviteGroup: { text: string; count: number; actionLabel: string } | null; orderStatus: OrderStatus | null; canShowPayerCardStatus: boolean }

export async function listMyBookings(db: Db, userId: string, scope: 'upcoming' | 'past'): Promise<MyBooking[]> {
  const at = businessNow()
  const rows = await db.query<Booking & { shownMethod: Booking['payMethod']; canShowPayerCardStatus: boolean }>(
    `SELECT ${BOOKING_COLUMNS}, ${shownMethodSql('b')} AS "shownMethod", ${PAYER_SQL('b', 'p', '$1')} AS "canShowPayerCardStatus" FROM bookings b
     LEFT JOIN players p ON p.id = b.player_id JOIN sessions s ON s.id = b.session_id
     WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1)
       AND ${scope === 'upcoming' ? `s.ends_at > $3::timestamptz AND b.status = ANY($2)` : `(s.ends_at <= $3::timestamptz OR NOT (b.status = ANY($2)))`}
     ORDER BY s.starts_at ${scope === 'upcoming' ? 'ASC' : 'DESC'}, b.id ${scope === 'upcoming' ? 'ASC' : 'DESC'} LIMIT 100`, [userId, OPEN_STATUSES, at])
  if (!rows.length) return []
  const sessions = await db.query<SessionView>(`${SESSION_SELECT} WHERE s.id = ANY($1)`, [[...new Set(rows.map((r) => r.sessionId))]])
  const byId = new Map(sessions.map((s) => [s.id, s]))
  const self = new Set((await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [userId])).map((p) => p.id))
  const payerStatus = await payerStatuses(db, userId, { bookingIds: rows.map((r) => r.id) })
  const groups = new Map<string, Booking[]>()
  if (scope === 'upcoming') for (const r of rows) if (r.status === 'invited' && r.playerId) groups.set(`${r.offeringId}:${r.playerId}`, [...(groups.get(`${r.offeringId}:${r.playerId}`) ?? []), r])
  const out: MyBooking[] = []
  for (const { shownMethod, ...r } of rows) {
    const group = r.status === 'invited' && r.playerId ? groups.get(`${r.offeringId}:${r.playerId}`) ?? [] : []
    if (group.length > 1 && group[0].id !== r.id) continue
    const session = byId.get(r.sessionId)!
    let inviteGroup: MyBooking['inviteGroup'] = null
    if (group.length > 1) {
      const { days, range } = spanText(group.map((g) => byId.get(g.sessionId)!), session.timezone)
      const whose = self.has(r.playerId!) ? 'Your' : `${r.playerName.trim().split(/\s+/)[0] || r.playerName}’s`
      inviteGroup = { text: INVITE_COPY.homeGroup.replace('{whose}', whose).replace('{lessons}', lessonsNoun(session.kind)).replace('{days}', days).replace('{range}', range).replace('{n}', String(group.length)), count: group.length, actionLabel: INVITE_COPY.homeGroupAction }
    }
    out.push({ ...r, session, priceText: chosenPriceText({ ...r, payMethod: shownMethod }), inviteGroup, orderStatus: payerStatus({ kind: 'booking', id: r.id }) })
  }
  return out
}

export interface RosterEntry {
  bookingId: string
  playerId: string | null
  playerName: string
  junior: boolean
  contactName: string
  guardianName: string | null
  photoUrl: string | null
  status: Booking['status']
  payMethod: Booking['payMethod']
  paymentStatus: Booking['paymentStatus']
  priceCents: number
  waitlistedAt: Date | null
  ratings: Rating[]
  tier: Tier | null
  owedCents: number
  lastRemindedAt: Date | null
  remindedText: string | null
  canRemind: boolean
  sentClaim: SentClaim | null
  refundDirect: RefundDue | null
  refundSent: RefundSent | null
  admitLabel: string | null
  admitConfirm: string | null
  markPaidConfirm: string | null
  paymentText: string | null
  markPaidLabel: string
  whoText: string
  noShowConfirm: string | null
  removeConfirm: string | null
  paidFix: PaidFix | null
  markPaidMethods: OutsideMethod[]
  markPaidMethod: OutsideMethod | null
  // Build 83 C: this learner's reply to the latest coach move (coach view).
  change: 'pending' | 'accepted' | 'declined' | null
  actions: RosterActions
}

interface RosterActions {
  markPaid: boolean
  admit: boolean
  waive: boolean
  remind: boolean
  remove: boolean
  approve: boolean
  decline: boolean
  attendance: boolean
  refundSent: boolean
}

type RosterRow = Omit<RosterEntry, 'markPaidLabel' | 'owedCents' | 'removeConfirm' | 'paidFix' | 'markPaidMethods' | 'markPaidMethod' | 'remindedText' | 'admitLabel' | 'admitConfirm' | 'markPaidConfirm' | 'paymentText' | 'whoText' | 'noShowConfirm' | 'canRemind' | 'actions' | 'ratings' | 'sentClaim' | 'refundDirect' | 'refundSent'> & { owed: boolean; playerOwes: boolean; owedAmount: number; cardTiming: Booking['cardTiming'] }
type RosterLevel = { utrSingles: number | null; utrDoubles: number | null; ntrp: number | null; wtn: number | null; utrProfileId: string | null }

function rosterActions(r: RosterRow, started: boolean, remindable: boolean, claimed: boolean, scheduled = true): Omit<RosterActions, 'refundSent'> {
  const settledOnline = r.payMethod === 'card' || r.paymentStatus === 'credit'
  return {
    markPaid: r.owed,
    admit: scheduled && !started && r.status === 'waitlisted',
    waive: r.owed && r.status !== 'confirmed',
    remind: r.owed && remindable,
    remove: !started && ['confirmed', 'held', 'invited', 'offered', 'waitlisted'].includes(r.status),
    approve: r.status === 'requested',
    decline: r.status === 'requested',
    attendance: started && (r.status === 'confirmed' || ((r.status === 'attended' || r.status === 'no_show') && !settledOnline)),
  }
}

const CLOSED_ROSTER: string[] = ['cancelled', 'late_cancelled']
const PAYMENT_SHOWN = ['confirmed', 'attended', 'no_show', 'late_cancelled', 'cancelled']

function rosterPaymentText(status: string, paymentStatus: string, payMethod: string | null, owedCents: number, claimed: boolean): string | null {
  if (!PAYMENT_SHOWN.includes(status) || !ROSTER_PAYMENT_LABELS[paymentStatus] || (claimed && !owedCents)) return null
  return owedCents > 0 ? notPaidAmount(owedCents) : paymentLabel(paymentStatus, payMethod)
}

export function admitTexts(row: { playerName: string; contactName: string; payMethod: string | null } | null, session: { title: string; capacity: number; seatsTaken: number; priceCents: number; methods?: readonly string[] } | null): { admitLabel: string | null; admitConfirm: string | null } {
  if (!row || !session) return { admitLabel: null, admitConfirm: null }
  const name = row.playerName.trim().split(/\s+/)[0] || row.playerName
  return {
    admitLabel: ADMIT_COPY.button.replace('{name}', name),
    admitConfirm: admitConfirmText({ group: session.title, capacity: session.capacity, taken: session.seatsTaken, name, count: Math.max(session.capacity, session.seatsTaken + 1), kids: false, daily: false,
      payer: row.contactName, amountCents: session.priceCents, method: row.payMethod, methods: session.methods }),
  }
}

const withClash = (t: { admitLabel: string | null; admitConfirm: string | null }, clash: string | null) => (clash && t.admitConfirm ? { ...t, admitConfirm: clash } : t)

export async function listRoster(db: Db, providerId: string, sessionId: string): Promise<RosterEntry[]> {
  const rows = await db.query<RosterRow & RosterLevel & ClaimColumns & RefundSums & { cardBackCents: number; cardFeeBackCents: number; cardLeftCents: number; movedAt: Date | null; moveAnsweredAt: Date | null; moveDeclinedAt: Date | null }>(
    `SELECT b.id AS "bookingId", b.player_id AS "playerId", b.player_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior,
       p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier,
       u.display_name AS "contactName", g.display_name AS "guardianName", ${COACH_PHOTO_SQL('$2', 'p')} AS "photoUrl",
       b.status, b.pay_method AS "payMethod", b.card_timing AS "cardTiming", b.payment_status AS "paymentStatus", b.price_cents AS "priceCents", b.waitlisted_at AS "waitlistedAt",
       b.moved_at AS "movedAt", b.move_answered_at AS "moveAnsweredAt", b.move_declined_at AS "moveDeclinedAt",
       (${OWED_SQL}) AS owed, ${PLAYER_OWES_SQL} AS "playerOwes", ${OWED_AMOUNT_SQL} AS "owedAmount", ${claimColumns('b')},
       (SELECT max(r.sent_at) FROM payment_reminders r WHERE r.booking_id = b.id AND NOT r.skipped) AS "lastRemindedAt",
       ${refundSumsSql('booking_id', 'b.id')},
       (SELECT COALESCE(sum(pm.refund_requested_cents + pm.fee_refund_requested_cents), 0) FROM payments pm WHERE pm.booking_id = b.id)::int AS "cardBackCents",
       (SELECT COALESCE(sum(pm.fee_refund_requested_cents), 0) FROM payments pm WHERE pm.booking_id = b.id)::int AS "cardFeeBackCents",
       ${CARD_LEFT_SQL('b.id')} AS "cardLeftCents"
     FROM bookings b JOIN sessions s ON s.id = b.session_id LEFT JOIN players p ON p.id = b.player_id JOIN users u ON u.id = b.booked_by_user_id
       LEFT JOIN users g ON g.id = p.guardian_user_id
     WHERE b.session_id = $1 AND b.provider_id = $2 AND b.status NOT IN ('expired')
     ORDER BY CASE b.status WHEN 'confirmed' THEN 0 WHEN 'attended' THEN 0 WHEN 'held' THEN 1 WHEN 'invited' THEN 1 WHEN 'offered' THEN 1
       WHEN 'requested' THEN 2 WHEN 'waitlisted' THEN 3 ELSE 4 END, b.waitlisted_at NULLS FIRST, b.created_at, b.id`,
    [sessionId, providerId])
  const session = await getSession(db, sessionId)
  const started = Boolean(session) && new Date(session!.startsAt).getTime() <= businessNow().getTime()
  const timeZone = await providerTimeZone(db, providerId)
  const scheduled = session?.status === 'scheduled'
  const roomToAdmit = Boolean(session) && Math.max(session!.capacity, session!.seatsTaken + 1) <= admitMax(session!.kind)
  const admittable = (status: string) => status === 'waitlisted' && scheduled && !started && roomToAdmit
  const fixes = await paidFixes(db, { bookingIds: rows.map((r) => r.bookingId) })
  const clash = new Map<string, string | null>()
  if (session && session.capacity === 1) for (const r of rows) if (admittable(r.status)) clash.set(r.bookingId, await clashText(db, session, r.playerName.trim().split(/\s+/)[0] || r.playerName))
  const payWays = outsideMethods(session?.methods ?? [])
  const rowWays = (r: { paymentStatus: string; payMethod: string | null }) => payWays.length || !(r.paymentStatus === 'failed' || r.paymentStatus === 'charging' || (r.payMethod === 'card' && started)) ? payWays : outsideMethods(['venmo', 'zelle', 'cash'])
  const waiter = rows.find((r) => r.status === 'waitlisted')
  const seatHolders = rows.filter((r) => ['confirmed', 'held', 'offered'].includes(r.status)).length
  const freedLine = waiter && session && seatHolders - 1 < session.capacity
    ? (session.priceCents <= 0 ? ADMIT_COPY.freedLessonFree : waiter.payMethod === 'card' ? ADMIT_COPY.freedLessonOffered : waiter.contactName === waiter.playerName ? ADMIT_COPY.freedLessonPaySelf : ADMIT_COPY.freedLessonPay)
      .replace('{name}', waiter.playerName).replace('{payer}', waiter.contactName).replace('{amount}', formatMoney(waiter.priceCents))
    : null
  return rows.map(({ owed, playerOwes, owedAmount, cardTiming, utrSingles, utrDoubles, ntrp, wtn, utrProfileId, sentMethod, sentAt, sentCents, sentBackCents, notReceivedAt, refundOpenCents, refundOpenMethod, refundSentCents, refundSentMethod, refundSentAt, cardBackCents, cardFeeBackCents, cardLeftCents, movedAt, moveAnsweredAt, moveDeclinedAt, ...r }) => {
    const remindable = owed && Boolean(session) && payWindowOpen({ ...r, cardTiming, startsAt: session!.startsAt, endsAt: session!.endsAt, cancelWindowHours: session!.cancelWindowHours }, businessNow().getTime()) && canRemind({ ...r, playerOwes })
    const claim = { sentMethod, sentAt, sentCents, sentBackCents, notReceivedAt }
    const sentClaim = owed && playerOwes ? sentClaimOf(claim) : null
    const early = !owed && scheduled && r.status === 'confirmed' && (r.paymentStatus === 'due' || r.paymentStatus === 'failed')
    return {
      ...r, ratings: playerRatings({ utrSingles, utrDoubles, ntrp, wtn, utrProfileId }),
      // Build 83 C: each learner's reply to the latest move, for the coach.
      change: moveDeclinedAt ? 'declined' as const : movedAt ? (moveAnsweredAt ? 'accepted' as const : 'pending' as const) : null,
      markPaidConfirm: owed || early ? markPaidConfirm(r.playerName, unclaimed(owedAmount, sentClaim) || owedAmount, session ? lessonWhat(session.title, session.startsAt, session.timezone) : null) : null,
      paymentText: CLOSED_ROSTER.includes(r.status) ? moneyFateText({ cardBackCents, cardFeeBackCents, sentBackCents: refundSentCents, openBackCents: refundOpenCents, openBackMethod: refundOpenMethod }) ?? rosterPaymentText(r.status, r.paymentStatus, r.payMethod, 0, false)
        : [rosterPaymentText(r.status, r.paymentStatus, r.payMethod, owed ? unclaimed(owedAmount, sentClaim) : 0, Boolean(sentClaim)), owed && r.paymentStatus === 'failed' && !sentClaim ? MARK_PAID_COPY.cardFailed : null, owed && !sentClaim && notReceivedAt ? MARK_PAID_COPY.notArrived : null].filter(Boolean).join(' · ') || null,
      markPaidLabel: sentClaim ? MARK_PAID_COPY.gotIt : MARK_PAID_COPY.button,
      whoText: whoText(r.playerName, r.junior ? r.contactName : null),
      noShowConfirm: started && session && (r.status === 'confirmed' || r.status === 'attended') ? noShowConfirmText({ ...r, payerName: r.contactName, sentMethod, sentAt, sentCents, notReceivedAt, priceCents: owedAmount, cardLeftCents, cardTiming }, session) : null,
      removeConfirm: OPEN_STATUSES.includes(r.status) ? `${removeConfirmText({ ...r, payerName: r.contactName, sentMethod, sentAt, sentCents, notReceivedAt, priceCents: owedAmount, cardLeftCents })}${freedLine && ['confirmed', 'held', 'offered'].includes(r.status) ? ` ${freedLine}` : ''}` : null,
      paidFix: fixes.get(r.bookingId) ?? null, markPaidMethods: rowWays(r),
      markPaidMethod: rowWays(r).find((m) => m === (sentMethod ?? r.payMethod)) ?? null,
      owedCents: owed ? unclaimed(owedAmount, sentClaim) : 0, remindedText: owed ? remindedText(r.lastRemindedAt, timeZone) : null, canRemind: remindable, sentClaim,
      ...refundViews({ refundOpenCents, refundOpenMethod, refundSentCents, refundSentMethod, refundSentAt }, { playerName: r.contactName, payeeName: session?.providerName ?? '', timeZone: session?.timezone ?? 'UTC' }),
      ...withClash(admitTexts(admittable(r.status) ? r : null, session), admittable(r.status) ? clash.get(r.bookingId) ?? null : null),
      actions: { ...rosterActions({ ...r, owed, playerOwes, owedAmount, cardTiming }, started, remindable, Boolean(sentClaim), scheduled), markPaid: owed || early, admit: admittable(r.status), refundSent: refundOpenCents > 0 },
    }
  })
}
