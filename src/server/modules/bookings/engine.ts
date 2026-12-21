import { openClaimCheck } from '../payments/claim-checks'
import { postGroupLessonCancelled } from '../messaging/group-events'
import { isRepeatingOffering, sessionThread } from '../messaging/messages'
import { postSystemMessage } from '../messaging/system'
import { processingFeeCents, processingFeeSql } from '@/lib/fees'
import { collectionOf, type CardTiming, type PayMethod } from '@/lib/pay-methods'
import { ADMIT_COPY, BOOKING_COPY, CLAIMS_COPY, ERROR_REASONS, formatMoney, CANCEL_RULE_COPY, HOLD_COPY, INVITE_COPY, MOVE_COPY, nameList, NO_SHOW_COPY, OFFERING_NOUNS, ORDER_COPY, PAY_METHOD_LABELS, kindNoun } from '@/lib/format'
import { formatDateTime, formatTime, zonedParts } from '@/lib/time'
import { maybeOne, tx, type Db } from '../../db'
import { forEachIsolated } from '../../isolate'
import { fail } from '../../errors'
import { bookingSettlementHeld } from '../clients/block-reviews'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import { returnCredit } from '../packages/packages'
import { isPerLesson } from './payment-scope'
import { canUsePrepaidForBooking, prepaidPaymentBlock, requirePrepaidChoice, takePrepaidLesson } from './prepaid'
import { repeatCardBookings } from './repeat-card'
import { choosePayMethod, type PayChoice } from '../payments/payhow'
import { cancelOpenCheckouts, createCheckoutPayment, createOffSessionPayment, defaultPaymentMethod, expireCheckouts, requestRefund, type Payment } from '../payments/core'
import { reshareOrder } from '../payments/orders'
import { postBookingCancelledUpdate, postConfirmUpdateOrSystem, postConfirmUpdateOrSystemForIds, postInviteCancelledUpdate, postInviteUpdate, postPaymentReceivedUpdate, postWaitlistUpdate } from './booking-updates'
import { cancelOpenPayments, claimKey, recordReceipt, SNAPSHOT_COLUMNS, undoCheck, type MarkPaidUndo, changeReceiptMethod, fixCheck, reverseAllReceipts } from '../payments/receipts'
import { askBackText, sendsBackText, payLine, claimCoachText, claimFor, claimLeft, claimPreviewText, CLEAR_CLAIM, PAID_WITH_CLAIMED_METHOD, sentClaimOf, type SentClaim } from '../payments/direct'
import { CHARGE_AFTER_END_HOURS, payDeadline, reconcileBookingClaim } from './owed'
import { HOSTED_EVENT_DAY_SQL, requireSession, type SessionView } from '../schedule/sessions'
import { assertJuniorBookable } from '../users/guardians'
import { recordBookingFirstJoin } from '../users/first-join'
import { getPlayer, lockLivePlayer, type Player } from '../users/players'
import { addClient } from '../clients/clients'
import { checkEligibility } from './eligibility'
import { bookingPath } from './links'
import { allCancelledText, cancelledManyText, confirmedManyText, payingText, spanText, youCancelledText } from './series-span'
import { outsideMethods, checkOutsideMethod } from '../payments/paid-fix'
import { addRefundDue, paidYouText } from '../payments/refunds-due'
import { OPEN_STATUSES, SEAT_SQL, SEAT_STATUSES, type BookingStatus } from './status'
import { releaseEmptyVirtual } from '../schedule/virtual'
import { businessNow } from '../../business-clock'

type PaymentStatus = 'none' | 'due' | 'charging' | 'paid' | 'paid_external' | 'credit' | 'refunded' | 'waived' | 'failed' | 'disputed'

export interface Booking {
  id: string
  sessionId: string
  offeringId: string
  providerId: string
  playerId: string | null
  playerName: string
  bookedByUserId: string
  status: BookingStatus
  payMethod: PayMethod | null
  cardTiming: CardTiming | null
  priceCents: number
  processingFeeCents: number
  movedByCoach?: boolean
  orderId?: string | null
  feeShareCents?: number | null
  paymentStatus: PaymentStatus
  packagePurchaseId: string | null
  holdExpiresAt: Date | null
  offerExpiresAt: Date | null
  waitlistedAt: Date | null
  createdAt: Date
}

export const BOOKING_COLUMNS = `b.id, b.session_id AS "sessionId", b.offering_id AS "offeringId", b.provider_id AS "providerId",
  b.player_id AS "playerId", b.player_name AS "playerName", b.booked_by_user_id AS "bookedByUserId", b.status, b.pay_method AS "payMethod",
  b.card_timing AS "cardTiming", b.price_cents AS "priceCents",
  CASE WHEN b.pay_method = 'card' THEN COALESCE(b.fee_share_cents, ${processingFeeSql('b.price_cents')}) ELSE 0 END AS "processingFeeCents", b.payment_status AS "paymentStatus", b.package_purchase_id AS "packagePurchaseId",
  b.hold_expires_at AS "holdExpiresAt", b.offer_expires_at AS "offerExpiresAt", b.waitlisted_at AS "waitlistedAt", b.created_at AS "createdAt", b.moved_by_coach AS "movedByCoach",
  b.order_id AS "orderId", b.fee_share_cents AS "feeShareCents"`

export interface Effects { refunds: string[]; charges: string[]; checkouts?: string[]; dayBeforeBookingIds?: string[] }
export const noEffects = (): Effects => ({ refunds: [], charges: [] })
export const addEffects = (into: Effects, more: Effects) => {
  into.refunds.push(...more.refunds)
  into.charges.push(...more.charges)
  if (more.checkouts?.length) into.checkouts = [...(into.checkouts ?? []), ...more.checkouts]
  if (more.dayBeforeBookingIds?.length) into.dayBeforeBookingIds = [...(into.dayBeforeBookingIds ?? []), ...more.dayBeforeBookingIds]
  return into
}

const HOLD_MS = 30 * 60_000
const OFFER_MS = 12 * 3_600_000

async function getBooking(db: Db, bookingId: string, opts: { forUpdate?: boolean } = {}): Promise<Booking | null> {
  return maybeOne<Booking>(db, `SELECT ${BOOKING_COLUMNS} FROM bookings b WHERE b.id = $1${opts.forUpdate ? ' FOR UPDATE' : ''}`, [bookingId])
}

export async function requireBooking(db: Db, bookingId: string, opts: { forUpdate?: boolean } = {}): Promise<Booking> {
  const booking = await getBooking(db, bookingId, opts)
  if (!booking) throw fail.notFound('Booking')
  return booking
}

export async function lockSession(t: Db, sessionId: string): Promise<SessionView> {
  await t.query(`SELECT pg_advisory_xact_lock(hashtext(provider_id)) FROM sessions WHERE id = $1`, [sessionId])
  await t.query(`SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE`, [sessionId])
  return requireSession(t, sessionId)
}

export async function lockBooking(t: Db, bookingId: string, providerId?: string): Promise<{ session: SessionView; booking: Booking }> {
  const first = await requireBooking(t, bookingId)
  if (providerId && first.providerId !== providerId) throw fail.notFound('Booking')
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [first.providerId])
  const current = await requireBooking(t, bookingId)
  const session = await lockSession(t, current.sessionId)
  const booking = await requireBooking(t, bookingId, { forUpdate: true })
  if (booking.sessionId !== session.id) throw fail.conflict('This booking just changed. Please try again.')
  return { session, booking }
}

export async function lockOwnBooking(t: Db, providerId: string, bookingId: string): Promise<Booking> {
  const booking = await requireBooking(t, bookingId, { forUpdate: true })
  if (booking.providerId !== providerId) throw fail.notFound('Booking')
  return booking
}

async function closeBooking(t: Db, bookingId: string, status: BookingStatus, paymentStatus: PaymentStatus): Promise<void> {
  await t.query(`UPDATE bookings SET status = $2, payment_status = $3, cancelled_at = now(), hold_expires_at = NULL, offer_expires_at = NULL, ${CLEAR_CLAIM}, updated_at = now() WHERE id = $1`,
    [bookingId, status, paymentStatus])
}

async function hasBookedOverlap(t: Db, providerId: string, startsAt: Date, endsAt: Date, excludeSessionId: string): Promise<boolean> {
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [providerId])
  return Boolean(await maybeOne(t,
    `SELECT 1 FROM sessions s JOIN bookings b ON b.session_id = s.id AND b.status IN ${SEAT_SQL}
     WHERE s.provider_id = $1 AND s.id <> $2 AND s.status = 'scheduled' AND s.starts_at < $4 AND s.ends_at > $3
     UNION ALL ${HOSTED_EVENT_DAY_SQL('$1', '$3', '$4')}
     LIMIT 1`,
    [providerId, excludeSessionId, startsAt, endsAt]))
}

export async function clashText(db: Db, session: Pick<SessionView, 'id' | 'capacity' | 'providerId' | 'startsAt' | 'endsAt' | 'timezone'>, name: string): Promise<string | null> {
  if (session.capacity !== 1) return null
  const other = await maybeOne<{ player: string; startsAt: Date }>(db,
    `SELECT b.player_name AS player, s.starts_at AS "startsAt" FROM sessions s JOIN bookings b ON b.session_id = s.id AND b.status IN ${SEAT_SQL}
     WHERE s.provider_id = $1 AND s.id <> $2 AND s.status = 'scheduled' AND s.starts_at < $4 AND s.ends_at > $3 ORDER BY s.starts_at, s.created_at, s.id LIMIT 1`,
    [session.providerId, session.id, session.startsAt, session.endsAt])
  if (!other) return null
  return ADMIT_COPY.clash.replace('{other}', other.player).replace('{time}', formatTime(other.startsAt, session.timezone))
    .replace('{date}', formatDateTime(other.startsAt, session.timezone, { hour: undefined, minute: undefined })).replace('{name}', name)
}

const oneOnOneClash = (t: Db, session: SessionView) =>
  session.capacity === 1 ? hasBookedOverlap(t, session.providerId, session.startsAt, session.endsAt, session.id) : Promise.resolve(false)

async function seatGenders(t: Db, sessionId: string): Promise<(string | null)[]> {
  const rows = await t.query<{ gender: string | null }>(
    `SELECT p.gender FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.session_id = $1 AND b.status IN ${SEAT_SQL}`, [sessionId])
  return rows.map((r) => r.gender)
}

function when(session: SessionView): string {
  return formatDateTime(session.startsAt, session.timezone)
}

async function notifyBooker(t: Db, booking: Pick<Booking, 'id' | 'bookedByUserId'>, kind: string, title: string, body: string, dedupe?: string) {
  await enqueue(t, { userId: booking.bookedByUserId, kind, title, body, link: bookingPath(booking.id), dedupeKey: dedupe ?? null })
}

export async function notifyProvider(t: Db, session: SessionView, kind: string, title: string, body: string, dedupe?: string) {
  await enqueue(t, { userId: session.providerUserId, kind, title, body, link: `/sessions/${session.id}`, dedupeKey: dedupe ?? null })
}

export function offerExpiry(session: Pick<SessionView, 'startsAt'>, now = Date.now()): Date {
  const start = new Date(session.startsAt).getTime()
  return new Date(Math.min(start, Math.max(now + HOLD_MS, Math.min(now + OFFER_MS, start - 3_600_000))))
}

export function assertNotStarted(session: SessionView): void {
  if (new Date(session.startsAt).getTime() <= businessNow().getTime()) throw fail.conflict(ERROR_REASONS.lesson_started, { reason: 'lesson_started' })
}

const INVITE_CONFIRM_BEFORE_MS = 24 * 3_600_000
const INVITE_REMINDER_BEFORE_MS = 48 * 3_600_000

function inviteExpiry(session: SessionView, now = Date.now()): Date {
  const start = new Date(session.startsAt).getTime()
  const dayBefore = start - INVITE_CONFIRM_BEFORE_MS
  return new Date(Math.min(start, dayBefore >= now + HOLD_MS ? dayBefore : Math.max(now + HOLD_MS, start - 2 * 3_600_000)))
}

export async function remindUnconfirmedInvites(db: Db, now = businessNow()): Promise<number> {
  const due = await db.query<Booking & { title: string; startsAt: Date; timezone: string }>(
    `SELECT ${BOOKING_COLUMNS}, o.title, s.starts_at AS "startsAt", o.timezone FROM bookings b
       JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     WHERE b.status = 'invited' AND s.status = 'scheduled' AND b.offer_expires_at > $1
       AND s.starts_at - make_interval(secs => $2 / 1000.0) <= $1 AND b.created_at <= s.starts_at - make_interval(secs => $2 / 1000.0)
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.dedupe_key = 'invite.reminder:' || b.id)
     LIMIT 500`, [now, INVITE_REMINDER_BEFORE_MS])
  for (const b of due) {
    const date = formatDateTime(b.startsAt, b.timezone, { hour: undefined, minute: undefined })
    await enqueue(db, {
      userId: b.bookedByUserId, kind: 'booking.confirm_reminder', title: `Confirm ${b.title} on ${date}`,
      body: `Confirm ${b.title} on ${date} or the spot will be released ${formatDateTime(b.offerExpiresAt!, b.timezone)}.`,
      link: bookingPath(b.id), dedupeKey: `invite.reminder:${b.id}`,
    })
  }
  return due.length
}

interface Allocation {
  status: BookingStatus
  paymentStatus: PaymentStatus
  packagePurchaseId: string | null
  expiresAt: Date | null
  checkout: 'booking' | 'card_setup' | null
}

async function decideAllocation(t: Db, session: SessionView, choice: PayChoice, payerUserId: string, holdStatus: 'held' | 'offered' | 'invited'): Promise<Allocation> {
  const confirmed = (paymentStatus: PaymentStatus): Allocation =>
    ({ status: 'confirmed', paymentStatus, packagePurchaseId: null, expiresAt: null, checkout: null })
  if (session.priceCents <= 0) return confirmed('none')
  const collection = collectionOf(choice)
  if (collection === 'none') throw fail.badRequest('Choose how you’ll pay.', { reason: 'method_required' })
  if (collection === 'direct') return confirmed('due')
  const expiresAt = holdStatus === 'held' ? new Date(Date.now() + HOLD_MS) : offerExpiry(session)
  if (collection === 'card_after' && (await defaultPaymentMethod(t, payerUserId))) return confirmed('due')
  return { status: holdStatus, paymentStatus: 'due', packagePurchaseId: null, expiresAt, checkout: collection === 'card_now' ? 'booking' : 'card_setup' }
}

async function setChoice(t: Db, bookingId: string, choice: PayChoice): Promise<void> {
  await t.query(`UPDATE bookings SET pay_method = $2, card_timing = $3, updated_at = now() WHERE id = $1`, [bookingId, choice.payMethod, choice.cardTiming])
}

const choiceOf = (b: Pick<Booking, 'payMethod' | 'cardTiming'>): PayChoice => ({ payMethod: b.payMethod, cardTiming: b.cardTiming })
export const payable = (session: SessionView) => ({ priceCents: session.priceCents, methods: session.methods, cardTiming: session.cardTiming, takesCards: session.takesCards })

async function applyAllocation(t: Db, bookingId: string, session: SessionView, bookedByUserId: string, a: Allocation, order: PlaceOrder | null = null): Promise<string | null> {
  const before = a.status === 'confirmed' ? (await maybeOne<{ status: string }>(t, `SELECT status FROM bookings WHERE id = $1`, [bookingId]))?.status ?? null : null
  await t.query(
    `UPDATE bookings SET status = $2, payment_status = $3, package_purchase_id = $4,
       hold_expires_at = CASE WHEN $2 = 'held' THEN $5::timestamptz END,
       offer_expires_at = CASE WHEN $2 IN ('offered','invited') THEN $5::timestamptz END, updated_at = now()
     WHERE id = $1`, [bookingId, a.status, a.paymentStatus, a.packagePurchaseId, a.expiresAt])
  if (a.status === 'confirmed') await recordBookingFirstJoin(t, bookingId, before)
  if (a.paymentStatus === 'credit' || a.paymentStatus === 'none') await setChoice(t, bookingId, { payMethod: null, cardTiming: null })
  if (!a.checkout || a.status !== 'held') return null
  return createCheckoutPayment(t, {
    providerId: session.providerId, payerUserId: bookedByUserId, purpose: a.checkout,
    amountCents: a.checkout === 'booking' ? session.priceCents : 0, bookingId,
    orderId: order?.id ?? null, ...(order && a.checkout === 'booking' ? { processingFeeCents: order.feeShareCents } : {}),
  })
}

export interface PlaceOrder { id: string; feeShareCents: number; position?: number }

export async function usePrepaidOnBooking(t: Db, bookingId: string, payerUserId: string): Promise<void> {
  const { session, booking } = await lockBooking(t, bookingId)
  if (booking.bookedByUserId !== payerUserId) throw fail.notFound('Booking')
  if (booking.paymentStatus === 'credit') return
  if (!canUsePrepaidForBooking(booking, session)) throw fail.conflict('Prepaid can only be used for one eligible unpaid private lesson.', { reason: 'prepaid_not_eligible' })
  const blocked = await prepaidPaymentBlock(t, bookingId)
  if (blocked) throw fail.conflict('There’s already a payment for this lesson in progress.', { reason: blocked })
  const purchaseId = await takePrepaidLesson(t, payerUserId, session)
  await t.query(`UPDATE bookings SET payment_status = 'credit', package_purchase_id = $2, pay_method = NULL, card_timing = NULL, updated_at = now() WHERE id = $1`, [bookingId, purchaseId])
}

function outcomeMessage(status: BookingStatus, session: SessionView, checkout: string | null, choice: PayChoice): string {
  switch (status) {
    case 'confirmed': return `You’re booked for ${session.title}.`
    case 'waitlisted': return 'It’s full, so you’re on the waitlist. Nothing is charged unless a spot opens, and we’ll let you know the moment one does.'
    case 'requested': return `Request sent. ${session.providerName} will confirm your spot.`
    case 'invited': return 'Added. The player will be asked to confirm.'
    default: return checkout === null ? 'Saved.' : collectionOf(choice) === 'card_now' ? 'Complete payment to confirm your spot.' : 'Save a card to confirm. You’ll be charged after the session.'
  }
}

export interface PlaceResult { booking: Booking; paymentId: string | null; message: string }

export async function placeBooking(t: Db, input: {
  session: SessionView; player: Player; bookedByUserId: string; useCredit: boolean; byProvider?: boolean; method?: PayMethod | null; quiet?: boolean; order?: PlaceOrder
}): Promise<PlaceResult> {
  const { session, player, bookedByUserId } = input
  await lockLivePlayer(t, player.id)
  const existing = await maybeOne<Booking>(t,
    `SELECT ${BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.player_id = $2 AND b.status = ANY($3)`,
    [session.id, player.id, OPEN_STATUSES])
  if (existing) {
    if (input.useCredit && !input.byProvider && existing.paymentStatus !== 'credit') {
      throw fail.conflict('This lesson is already booked. Open the booking to see how you can pay.', { reason: 'prepaid_existing_booking' })
    }
    const pending = await maybeOne<{ id: string }>(t, `SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'`, [existing.id])
    return { booking: existing, paymentId: pending?.id ?? null, message: outcomeMessage(existing.status, session, pending?.id ?? null, choiceOf(existing)) }
  }
  if (session.status !== 'scheduled') throw fail.conflict('This session was cancelled.')
  if (session.offeringStatus !== 'active') throw fail.conflict('This session is no longer offered.')
  if (new Date(session.startsAt).getTime() <= businessNow().getTime()) throw fail.conflict('This session has already started.')
  if (!input.byProvider && bookedByUserId === session.providerUserId) throw fail.forbidden(ERROR_REASONS.own_session, { reason: 'own_session' })
  await assertJuniorBookable(t, player)

  const genders = await seatGenders(t, session.id)
  const eligibility = checkEligibility(session, player, genders.filter((g) => g === player.gender).length)
  if (!eligibility.ok && !input.byProvider) throw fail.forbidden(eligibility.reason)

  const id = newId('bkg')
  await t.query(
    `INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents, order_id, fee_share_cents, order_position)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'requested', $8, $9, $10, $11)`,
    [id, session.id, session.offeringId, session.providerId, player.id, player.displayName, bookedByUserId, session.priceCents, input.order?.id ?? null, input.order?.feeShareCents ?? null, input.order?.position ?? null])
  if (!input.byProvider) await addClient(t, session.providerId, player.id, 'booking')
  if ((session.kind === 'group' || session.kind === 'semi_private') && (await isRepeatingOffering(t, session.offeringId))) {
    await sessionThread(t, { id: session.id, offeringId: session.offeringId, providerId: session.providerId, title: session.title, audience: session.audience, startsAt: session.startsAt, timezone: session.timezone })
  }

  let paymentId: string | null = null
  const prepaid = !input.byProvider && input.useCredit
  if (prepaid) {
    requirePrepaidChoice(session, input.method, !input.order)
    if ((eligibility.ok && eligibility.needsApproval) || genders.length >= session.capacity) throw fail.conflict('Prepaid can only be used when a lesson is available to book.', { reason: 'prepaid_not_eligible' })
  }
  if (eligibility.ok && eligibility.needsApproval && !input.byProvider) {
    await setChoice(t, id, choosePayMethod(payable(session), input.method))
    await notifyProvider(t, session, 'booking.requested', `${player.displayName} asked to join`, `${session.title}, ${when(session)}. ${eligibility.reason}`)
  } else if (genders.length >= session.capacity) {
    if (input.byProvider) throw fail.conflict('This session is full. Raise its capacity first.')
    await setChoice(t, id, choosePayMethod(payable(session), input.method))
    await t.query(`UPDATE bookings SET status = 'waitlisted', waitlisted_at = clock_timestamp() WHERE id = $1`, [id])
    const [{ pos }] = await t.query<{ pos: number }>(
      `SELECT 1 + count(*)::int AS pos FROM bookings b WHERE b.session_id = $1 AND b.status = 'waitlisted' AND b.id <> $2
         AND (b.waitlisted_at, b.created_at, b.id) < (SELECT waitlisted_at, created_at, id FROM bookings WHERE id = $2)`,
      [session.id, id])
    await postWaitlistUpdate(t,
      { id, providerId: session.providerId, playerId: player.id, playerName: player.displayName, bookedByUserId }, session, pos)
    await notifyProvider(t, session, 'booking.waitlisted', ADMIT_COPY.waitingNotice.replace('{name}', player.displayName).replace('{what}', `${session.title} · ${when(session)}`), '', `booking.waitlisted:${id}`)
  } else {
    if (await oneOnOneClash(t, session)) throw fail.conflict(BOOKING_COPY.coachBusy.replace('{coach}', firstName(session.providerName)), { reason: 'coach_busy' })
    let allocation: Allocation
    if (input.byProvider) {
      allocation = { status: 'invited', paymentStatus: session.priceCents <= 0 ? 'none' : 'due', packagePurchaseId: null, expiresAt: inviteExpiry(session), checkout: null }
    } else if (prepaid) {
      allocation = { status: 'confirmed', paymentStatus: 'credit', packagePurchaseId: await takePrepaidLesson(t, bookedByUserId, session), expiresAt: null, checkout: null }
    } else {
      const choice = choosePayMethod(payable(session), input.method)
      await setChoice(t, id, choice)
      allocation = await decideAllocation(t, session, choice, bookedByUserId, 'held')
    }
    paymentId = await applyAllocation(t, id, session, bookedByUserId, allocation, input.order ?? null)
    if (allocation.status === 'confirmed' && !input.order) {
      await postConfirmUpdateOrSystem(t,
        [{ id, providerId: session.providerId, playerId: player.id, playerName: player.displayName, bookedByUserId }],
        session, input.byProvider ? 'coach' : 'family')
    } else if (allocation.status === 'invited' && input.byProvider) {
      await postInviteUpdate(t,
        { id, providerId: session.providerId, playerId: player.id, playerName: player.displayName, bookedByUserId }, session)
    }
    const who = player.userId === bookedByUserId ? 'you' : firstName(player.displayName)
    const what = `a ${kindNoun(session.kind)} on ${when(session)}`
    if (!input.quiet && allocation.status === 'confirmed') {
      const title = input.byProvider ? `${session.providerName} booked ${who} into ${what}` : `You’re booked: ${session.title}`
      const body = input.byProvider ? (session.locationName ? `At ${session.locationName}.` : '') : `${when(session)}${session.locationName ? ` at ${session.locationName}` : ''}.`
      await notifyBooker(t, { id, bookedByUserId }, 'booking.confirmed', title, body)
      if (!input.byProvider) await notifyProvider(t, session, 'booking.new', `${player.displayName} booked`, `${session.title}, ${when(session)}.`)
    } else if (!input.quiet && allocation.status === 'invited') {
      const confirmBy = `${BOOKING_COPY.confirmBy.replace('{when}', formatDateTime(allocation.expiresAt!, session.timezone))} to keep the spot.`
      await notifyBooker(t, { id, bookedByUserId }, 'booking.invited', `${session.providerName} added ${who} to ${what}`,
        session.priceCents > 0 ? `${formatMoney(session.priceCents)}. ${confirmBy}` : confirmBy)
    }
  }
  const booking = (await getBooking(t, id))!
  return { booking, paymentId, message: outcomeMessage(booking.status, session, paymentId, choiceOf(booking)) }
}

export async function promoteWaitlist(t: Db, session: SessionView): Promise<void> {
  if (await releaseEmptyVirtual(t, session.providerId, session.id)) return
  if (session.status !== 'scheduled' || new Date(session.startsAt).getTime() <= businessNow().getTime()) return
  if (await oneOnOneClash(t, session)) return
  const waiting = await t.query<Booking>(
    `SELECT ${BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.status = 'waitlisted'
       AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = $2 AND pb.user_id = b.booked_by_user_id)
     ORDER BY b.waitlisted_at, b.created_at, b.id FOR UPDATE`, [session.id, session.providerId])
  const given: { candidate: Booking; allocation: Allocation }[] = []
  for (const candidate of waiting) {
    const genders = await seatGenders(t, session.id)
    if (genders.length >= session.capacity) break
    const player = candidate.playerId ? await getPlayer(t, candidate.playerId) : null
    if (!player || !checkEligibility(session, player, genders.filter((g) => g === player.gender).length).ok) continue
    given.push({ candidate, allocation: await giveSpot(t, session, candidate, false, false) })
  }
  await tellFamilies(t, session, given)
}

async function tellFamilies(t: Db, session: SessionView, given: { candidate: Booking; allocation: Allocation }[]): Promise<void> {
  const families = new Map<string, typeof given>()
  for (const g of given) families.set(g.candidate.bookedByUserId, [...(families.get(g.candidate.bookedByUserId) ?? []), g])
  for (const [userId, list] of families) {
    const waitingKids = (await t.query<{ name: string }>(
      `SELECT player_name AS name FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 AND status = 'waitlisted' ORDER BY waitlisted_at, id`, [session.id, userId])).map((r) => firstName(r.name))
    if (list.length === 1 && !waitingKids.length) { await tellSpot(t, session, list[0].candidate, list[0].allocation); continue }
    const names = list.map((g) => firstName(g.candidate.playerName))
    const nameText = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')}${ORDER_COPY.and}${names[names.length - 1]}`
    const title = (list.length === 1 ? ORDER_COPY.spotOpenedFor : ORDER_COPY.spotsOpenedFor).replace('{title}', session.title).replace('{names}', nameText)
    const offered = list.find((g) => g.allocation.status !== 'confirmed')
    const body = offered ? (list.length > 1 ? ORDER_COPY.takeThemBy : ORDER_COPY.takeBy).replace('{when}', when(session)).replace('{keepBy}', formatDateTime(offered.allocation.expiresAt!, session.timezone)) : ORDER_COPY.youreIn.replace('{when}', when(session))
    const still = waitingKids.length ? ` ${(waitingKids.length === 1 ? ORDER_COPY.stillWaitingOne : ORDER_COPY.stillWaitingMany).replace('{names}', waitingKids.join(ORDER_COPY.and))}` : ''
    await notifyBooker(t, list[0].candidate, offered ? 'waitlist.offered' : 'waitlist.confirmed', title, `${body}${still}`)
  }
}

async function giveSpot(t: Db, session: SessionView, candidate: Booking, admitted = false, tell = true): Promise<Allocation> {
  const allocation = await decideAllocation(t, session, choiceOf(candidate), candidate.bookedByUserId, 'offered')
  await applyAllocation(t, candidate.id, session, candidate.bookedByUserId, allocation)
  if (tell) await tellSpot(t, session, candidate, allocation, admitted)
  return allocation
}

async function tellSpot(t: Db, session: SessionView, candidate: Booking, allocation: Allocation, admitted = false): Promise<void> {
  const coach = firstName(session.providerName)
  const self = !candidate.playerId || (await maybeOne<{ userId: string | null }>(t, `SELECT user_id AS "userId" FROM players WHERE id = $1`, [candidate.playerId]))?.userId === candidate.bookedByUserId
  if (allocation.status === 'confirmed') {
    const owes = allocation.paymentStatus === 'due' && collectionOf(choiceOf(candidate)) === 'direct'
    const title = admitted ? admitNoticeTitle(coach, firstName(candidate.playerName), self, session.title) : `A spot opened: you’re in ${session.title}`
    await notifyBooker(t, candidate, 'waitlist.confirmed', title,
      `${candidate.playerName} · ${when(session)}.${owes ? payLine(session.priceCents, session.providerName, candidate.payMethod) : ''}`)
  } else {
    const keepBy = formatDateTime(allocation.expiresAt!, session.timezone)
    const card = allocation.checkout === 'booking' ? payLine(session.priceCents, session.providerName, 'card', keepBy) : ''
    const title = admitted ? ADMIT_COPY.noticeOffered.replace('{coach}', coach).replace('{title}', session.title) : `A spot opened in ${session.title}`
    await notifyBooker(t, candidate, 'waitlist.offered', title,
      `${candidate.playerName} · ${when(session)}.${card || ` Take it by ${keepBy}.`}`)
  }
}

const MAX_SESSION_CAPACITY = 40

export const admitMax = (kind: string) => (kind === 'private' || kind === 'hitting' ? 1 : kind === 'semi_private' ? 4 : MAX_SESSION_CAPACITY)

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

export async function admitBooking(t: Db, providerId: string, bookingId: string): Promise<{ message: string }> {
  const owned = await maybeOne<{ sessionId: string; playerName: string }>(t, `SELECT session_id AS "sessionId", player_name AS "playerName" FROM bookings WHERE id = $1 AND provider_id = $2`, [bookingId, providerId])
  if (!owned) throw fail.notFound('Booking')
  const locked = await lockSession(t, owned.sessionId)
  const candidate = await maybeOne<Booking>(t, `SELECT ${BOOKING_COLUMNS} FROM bookings b WHERE b.id = $1 FOR UPDATE`, [bookingId])
  if (!candidate || candidate.status !== 'waitlisted') throw fail.conflict(ADMIT_COPY.notWaiting.replace('{name}', firstName(owned.playerName)), { reason: 'not_waiting' })
  if (locked.status !== 'scheduled') throw fail.conflict('This session was cancelled.')
  assertNotStarted(locked)
  const taken = (await seatGenders(t, locked.id)).length
  const max = admitMax(locked.kind)
  if (taken >= locked.capacity && taken + 1 > max) throw fail.conflict(max === 1 ? 'A private lesson is for one player.' : `This kind of lesson is up to ${max} players.`, { reason: 'capacity_max' })
  const allocation = await giveSpot(t, locked, candidate, true)
  const name = firstName(candidate.playerName)
  const payer = (await maybeOne<{ name: string }>(t, `SELECT display_name AS name FROM users WHERE id = $1`, [candidate.bookedByUserId]))?.name ?? candidate.playerName
  return { message: allocation.status === 'confirmed' ? ADMIT_COPY.inTold.replace('{name}', name).replace('{payer}', payer) : ADMIT_COPY.untilToPay.replace('{name}', name).replace('{when}', formatDateTime(allocation.expiresAt!, locked.timezone)) }
}

export interface CancellationTerms {
  late: boolean
  rule: string
  newStatus: 'cancelled' | 'late_cancelled'
  refundCents: number
  returnCredit: boolean
  feeCents: number
  outsideBackCents: number
  claimBackCents: number
  summary: string
}

const pct = (cents: number, percent: number) => Math.round((cents * percent) / 100)

export const admitNoticeTitle = (coach: string, kid: string, self: boolean, title: string) =>
  (self ? ADMIT_COPY.noticeIn : ADMIT_COPY.noticeInKid).replace('{coach}', coach).replace(/\{kid\}/g, kid).replace('{title}', title)

const missedTitle = (booking: Booking, session: SessionView) => NO_SHOW_COPY.noticeTitle.replace('{first}', firstName(booking.playerName)).replace('{title}', session.title)

function cardFeeText(cents: number): string {
  return `${formatMoney(cents)} (+ ${formatMoney(processingFeeCents(cents))} card fee)`
}

export async function bookingCard(t: Db, bookingId: string): Promise<{ cardCents: number; cardFeeCents: number }> {
  return (await maybeOne<{ cardCents: number; cardFeeCents: number }>(t,
    `SELECT COALESCE(sum(amount_cents - refund_requested_cents), 0)::int AS "cardCents", COALESCE(sum(processing_fee_cents - fee_refund_requested_cents), 0)::int AS "cardFeeCents"
     FROM payments WHERE booking_id = $1 AND status IN ('succeeded','partially_refunded')`, [bookingId])) ?? { cardCents: 0, cardFeeCents: 0 }
}

const bookingCardCents = async (t: Db, bookingId: string): Promise<number> => (await bookingCard(t, bookingId)).cardCents

const refundedSoFar = async (t: Db, bookingId: string): Promise<number> => (await maybeOne<{ n: number }>(t,
  `SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS n FROM payments WHERE booking_id = $1`, [bookingId]))?.n ?? 0

export function cancellationTerms(booking: Booking, session: SessionView, opts: { byProvider: boolean; waiveFee?: boolean; claim?: SentClaim | null; cardCents?: number; cardFeeCents?: number }, now = businessNow().getTime()): CancellationTerms {
  const base = { ...baseCancellationTerms(booking, session, opts, now), rule: cancelRule(booking, session, opts, now) }
  const claim = opts.claim ?? null
  const why = booking.movedByCoach && !opts.byProvider ? `${BOOKING_COPY.movedFree.replace('{coach}', firstName(session.providerName))} ` : ''
  if (booking.status === 'requested' || booking.status === 'waitlisted') return { ...base, summary: CANCEL_RULE_COPY.withdrawFree }
  if (!claim) return { ...base, summary: `${why}${base.summary}` }
  const keepPct = base.late && !opts.waiveFee ? session.lateCancelFeePct : 0
  const back = claim.amountCents - pct(claim.amountCents, keepPct)
  return { ...base, claimBackCents: back, summary: `${why}${claimPreviewText(session.providerName, claim, back)}` }
}

function cancelRule(booking: Booking, session: SessionView, opts: { byProvider: boolean; waiveFee?: boolean }, now: number): string {
  const coach = firstName(session.providerName)
  if (opts.byProvider) return booking.status === 'confirmed' && ['paid', 'paid_external', 'credit'].includes(booking.paymentStatus) ? CANCEL_RULE_COPY.coachFull : CANCEL_RULE_COPY.free
  if (booking.movedByCoach && !opts.byProvider) return BOOKING_COPY.movedFree.replace('{coach}', coach)
  if (booking.status === 'requested' || booking.status === 'waitlisted') return CANCEL_RULE_COPY.withdrawFree
  if (booking.status !== 'confirmed') return CANCEL_RULE_COPY.free
  const deadline = new Date(new Date(session.startsAt).getTime() - session.cancelWindowHours * 3_600_000)
  if (deadline.getTime() > now) return CANCEL_RULE_COPY.freeUntil.replace('{when}', formatDateTime(deadline, session.timezone))
  const hours = `${session.cancelWindowHours} ${session.cancelWindowHours === 1 ? 'hour' : 'hours'}`
  if (booking.paymentStatus === 'credit' && session.lateCancelFeePct > 0) return CANCEL_RULE_COPY.package.replace('{hours}', hours)
  const fee = opts.waiveFee ? 0 : pct(booking.priceCents, session.lateCancelFeePct)
  const rule = (fee > 0 ? CANCEL_RULE_COPY.charges.replace('{amount}', formatMoney(fee)) : CANCEL_RULE_COPY.noCharge).replace('{hours}', hours).replace('{coach}', coach)
  return `${rule}${backSentence(booking, fee, coach)}`
}

function backSentence(booking: Booking, fee: number, coach: string): string {
  if (booking.paymentStatus === 'paid') {
    const cardFee = booking.feeShareCents ?? processingFeeCents(booking.priceCents)
    const back = booking.priceCents - fee
    const paid = formatMoney(booking.priceCents + cardFee)
    if (back <= 0) return ` ${CANCEL_RULE_COPY.nothingBack.replace('{paid}', paid)}`
    if (back >= booking.priceCents) return ` ${CANCEL_RULE_COPY.allBack.replace('{back}', paid)}`
    return ` ${(cardFee ? CANCEL_RULE_COPY.cardBackFeeKept : CANCEL_RULE_COPY.cardBack).replace('{back}', formatMoney(back)).replace('{paid}', paid).replace('{fee}', formatMoney(cardFee))}`
  }
  if (booking.paymentStatus === 'paid_external') {
    const back = booking.priceCents - fee
    return ` ${(back > 0 ? CANCEL_RULE_COPY.sendsBack.replace('{back}', formatMoney(back)) : CANCEL_RULE_COPY.nothingBack).replace('{coach}', coach).replace('{paid}', formatMoney(booking.priceCents))}`
  }
  return ''
}

function baseCancellationTerms(booking: Booking, session: SessionView, opts: { byProvider: boolean; waiveFee?: boolean; cardFeeCents?: number }, now: number): Omit<CancellationTerms, 'rule'> {
  const late = !opts.byProvider && !booking.movedByCoach && booking.status === 'confirmed'
    && new Date(session.startsAt).getTime() - now < session.cancelWindowHours * 3_600_000
  const feePct = late && !opts.waiveFee ? session.lateCancelFeePct : 0
  const fee = pct(booking.priceCents, feePct)
  const base = { late, newStatus: late ? 'late_cancelled' as const : 'cancelled' as const, outsideBackCents: 0, claimBackCents: 0 }
  switch (booking.paymentStatus) {
    case 'paid': {
      const cardFee = opts.cardFeeCents ?? booking.feeShareCents ?? processingFeeCents(booking.priceCents)
      if (opts.byProvider) return { ...base, refundCents: booking.priceCents, returnCredit: false, feeCents: 0, summary: `Full refund of ${formatMoney(booking.priceCents + cardFee)}.` }
      const keptFee = cardFee ? ` The ${formatMoney(cardFee)} card fee isn’t given back.` : ''
      return { ...base, refundCents: booking.priceCents - fee, returnCredit: false, feeCents: 0,
        summary: fee ? `Late cancellation: ${formatMoney(booking.priceCents - fee)} back (${feePct}% fee).${keptFee}` : `Full refund: ${formatMoney(booking.priceCents + cardFee)} back to your card.` }
    }
    case 'credit':
      return { ...base, refundCents: 0, returnCredit: feePct === 0, feeCents: 0,
        summary: feePct ? 'Late cancel: this uses one from your package.' : 'It goes back on your package.' }
    case 'due':
    case 'charging':
    case 'failed':
      return { ...base, refundCents: 0, returnCredit: false, feeCents: collectionOf(booking) === 'card_after' ? fee : 0,
        summary: fee ? (collectionOf(booking) === 'card_after' ? `Late cancellation fee: ${cardFeeText(fee)}.` : `Late cancellation: ${session.providerName} may ask for ${formatMoney(fee)}.`) : CANCEL_RULE_COPY.nothingDue }
    case 'paid_external': {
      const back = booking.priceCents - fee
      const sends = sendsBackText(session.providerName, back, booking.payMethod)
      return { ...base, refundCents: 0, returnCredit: false, feeCents: 0, outsideBackCents: back,
        summary: back <= 0 ? 'Late cancellation: no refund.' : fee ? `Late cancellation (${feePct}% fee): ${sends}` : sends }
    }
    default:
      return { ...base, refundCents: 0, returnCredit: false, feeCents: 0, summary: CANCEL_RULE_COPY.nothingDue }
  }
}

async function cancelPendingCharges(t: Db, bookingId: string): Promise<void> {
  await t.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE booking_id = $1 AND mode = 'off_session' AND purpose = 'booking' AND status IN ('pending','failed')`, [bookingId])
}

const cancelPendingCheckouts = (t: Db, bookingId: string) => cancelOpenCheckouts(t, { bookingId })

async function dayBeforeNames(t: Db, booking: Booking, session: SessionView): Promise<{ self: boolean; payer: string; date: string }> {
  const self = !booking.playerId || (await maybeOne<{ userId: string | null }>(t, `SELECT user_id AS "userId" FROM players WHERE id = $1`, [booking.playerId]))?.userId === booking.bookedByUserId
  const payer = (await maybeOne<{ name: string }>(t, `SELECT display_name AS name FROM users WHERE id = $1`, [booking.bookedByUserId]))?.name ?? booking.playerName
  return { self, payer, date: formatDateTime(session.startsAt, session.timezone, { hour: undefined, minute: undefined }) }
}

async function chargeLater(t: Db, booking: Booking, session: SessionView, purpose: 'booking' | 'late_cancel_fee' | 'no_show_fee', amountCents: number, effects: Effects): Promise<PaymentStatus> {
  const share = purpose === 'booking' && booking.feeShareCents != null && amountCents === booking.priceCents ? { processingFeeCents: booking.feeShareCents, orderId: booking.orderId } : {}
  const outcome = await createOffSessionPayment(t, { providerId: booking.providerId, payerUserId: booking.bookedByUserId, purpose, amountCents, bookingId: booking.id, ...share })
  await t.query(`UPDATE bookings SET balance_due_cents = $2 WHERE id = $1`, [booking.id, amountCents])
  if ('blocked' in outcome) {
    await t.query(`UPDATE bookings SET charge_failed_at = now() WHERE id = $1`, [booking.id])
    if (booking.cardTiming === 'day_before' && purpose === 'booking') {
      const { self, payer, date } = await dayBeforeNames(t, booking, session)
      await notifyBooker(t, booking, 'payment.card_needed', INVITE_COPY.noCardTitle.replace('{title}', session.title),
        INVITE_COPY.noCardFamily.replace('{whose}', self ? 'your' : `${firstName(booking.playerName)}’s`).replace('{when}', `${date} at ${formatTime(session.startsAt, session.timezone)}`).replace('{coach}', firstName(session.providerName)))
      await notifyProvider(t, session, 'payment.card_needed', INVITE_COPY.noCardCoach.replace('{payer}', payer).replace('{kid}', firstName(booking.playerName)).replace('{date}', date), session.title)
    } else {
      await notifyBooker(t, booking, 'payment.card_needed', `Add a card for ${session.title}`, `${cardFeeText(amountCents)} is due to ${session.providerName}. Add a card from your booking.`)
    }
    return 'failed'
  }
  if (outcome.deferred) {
    await notifyProvider(t, session, 'payouts.needed', 'Finish payout setup to get paid',
      `${formatMoney(amountCents)} for ${session.title} will be charged once your payouts are active again.`, `payouts.needed:${booking.id}:${purpose}`)
  } else {
    effects.charges.push(outcome.paymentId)
  }
  return 'due'
}

async function refundBookingUpTo(t: Db, bookingId: string, cents: number, effects: Effects, withFee: boolean): Promise<void> {
  if (cents <= 0) return
  const payments = await t.query<{ id: string; refundable: number }>(
    `SELECT id, amount_cents - refund_requested_cents AS refundable FROM payments
     WHERE booking_id = $1 AND status IN ('succeeded','partially_refunded') AND amount_cents > refund_requested_cents ORDER BY created_at DESC, id`, [bookingId])
  let left = cents
  for (const p of payments) {
    if (left <= 0) break
    const amount = Math.min(left, p.refundable)
    await requestRefund(t, p.id, amount, { withFee })
    effects.refunds.push(p.id)
    left -= amount
  }
}

async function settleEnd(t: Db, booking: Booking, session: SessionView, terms: Pick<CancellationTerms, 'refundCents' | 'returnCredit' | 'feeCents'>, feePurpose: 'late_cancel_fee' | 'no_show_fee', byCoach: boolean): Promise<{ effects: Effects; paymentStatus: PaymentStatus }> {
  const effects = noEffects()
  let paymentStatus = booking.paymentStatus
  if (terms.refundCents > 0) {
    const card = await bookingCardCents(t, booking.id)
    await refundBookingUpTo(t, booking.id, Math.min(terms.refundCents, card), effects, byCoach || terms.refundCents >= card)
    if (booking.paymentStatus === 'paid' && terms.refundCents >= booking.priceCents) paymentStatus = 'refunded'
  }
  if (booking.paymentStatus === 'credit' && booking.packagePurchaseId && terms.returnCredit) {
    await returnCredit(t, booking.packagePurchaseId)
    paymentStatus = 'refunded'
  }
  if (booking.paymentStatus === 'charging' || booking.paymentStatus === 'failed') await cancelPendingCharges(t, booking.id)
  if (booking.paymentStatus === 'due' || booking.paymentStatus === 'charging' || booking.paymentStatus === 'failed') {
    // A failed charge stored the full price as owed; only the policy fee (if
    // any) survives the cancel — chargeLater re-records it below.
    if (booking.paymentStatus === 'failed') await t.query(`UPDATE bookings SET balance_due_cents = 0 WHERE id = $1`, [booking.id])
    paymentStatus = 'none'
    if (terms.feeCents > 0) paymentStatus = await chargeLater(t, booking, session, feePurpose, terms.feeCents, effects)
  }
  const checkouts = await cancelPendingCheckouts(t, booking.id)
  if (checkouts.length) effects.checkouts = checkouts
  return { effects, paymentStatus }
}

async function owesBack(t: Db, booking: Pick<Booking, 'id' | 'providerId' | 'payMethod'>, claim: SentClaim | null, cents: number, reason: string): Promise<void> {
  const method = claim?.method ?? (booking.payMethod === 'venmo' || booking.payMethod === 'zelle' ? booking.payMethod : 'cash')
  await addRefundDue(t, { providerId: booking.providerId, target: { bookingId: booking.id }, cents, method, reason, fromClaim: Boolean(claim), claim })
}

export async function cancelBooking(t: Db, bookingId: string, opts: { byProvider: boolean; waiveFee?: boolean; quiet?: boolean }): Promise<{ booking: Booking; terms: CancellationTerms; effects: Effects }> {
  const { session, booking } = await lockBooking(t, bookingId)
  if (!OPEN_STATUSES.includes(booking.status)) throw fail.conflict('This booking is already closed.')
  if (new Date(session.startsAt).getTime() <= businessNow().getTime()) {
    if (opts.byProvider) throw fail.conflict('This session has started, so players can’t be removed. Mark attendance instead.', { reason: 'session_started' })
    throw fail.conflict('This session has started; ask the coach to update it.')
  }
  const claim = sentClaimOf((await claimFor(t, 'bookings', booking.id))!)
  const terms = cancellationTerms(booking, session, { ...opts, claim, ...(await bookingCard(t, booking.id)) })
  const { effects, paymentStatus } = await settleEnd(t, booking, session, terms, 'late_cancel_fee', opts.byProvider)
  await closeBooking(t, booking.id, terms.newStatus, paymentStatus)
  // Build 72: withdrawing a pending invite posts the invite-cancel line, not
  // the generic booking-cancelled line.
  const wasInvite = booking.status === 'invited'
  if (opts.byProvider && !opts.quiet) {
    if (wasInvite) await postInviteCancelledUpdate(t, booking, session)
    else await postBookingCancelledUpdate(t, booking, session)
  }
  if (booking.orderId) await reshareOrder(t, booking.orderId)
  if (opts.byProvider) await t.query(`UPDATE bookings SET removed_by_provider = true, invite_withdrawn = $2 WHERE id = $1`, [booking.id, booking.status === 'invited'])
  const claimBack = terms.claimBackCents
  const playerBack = claim ? ` ${claimPreviewText(session.providerName, claim, claimBack)}` : ''
  const payerName = (await maybeOne<{ name: string }>(t, `SELECT display_name AS name FROM users WHERE id = $1`, [booking.bookedByUserId]))?.name ?? booking.playerName
  const coachBack = claim ? claimCoachText(firstName(payerName), claim, claimBack) : terms.outsideBackCents ? ` ${paidYouText(payerName, booking.payMethod)}. Send ${firstName(payerName)} ${formatMoney(terms.outsideBackCents)} back.` : ''
  const keptSome = claim ? claimBack < claim.amountCents : terms.outsideBackCents < booking.priceCents
  await owesBack(t, booking, claim, claim ? claimBack : terms.outsideBackCents, opts.byProvider ? 'You removed them' : terms.late ? (keptSome ? 'Cancelled late, you keep the fee' : 'Cancelled late') : 'Cancelled')
  if (opts.quiet) {
    if (SEAT_STATUSES.includes(booking.status)) await promoteWaitlist(t, session)
    return { booking: (await getBooking(t, booking.id))!, terms, effects }
  }
  if (opts.byProvider) {
    await notifyBooker(t, booking, 'booking.removed', `${session.providerName} removed ${booking.playerName} from ${session.title}`, `${when(session)}. ${claim ? playerBack.trim() : terms.summary}`)
    if (coachBack) await notifyProvider(t, session, 'payment.refund_directly', `Send ${booking.playerName} money back`, `${session.title}, ${when(session)}.${coachBack}`, `payment.refund_directly:${booking.id}`)
  } else {
    await notifyBooker(t, booking, 'booking.cancelled', `Cancelled: ${session.title}`, `${when(session)}. ${claim ? (playerBack.trim() || terms.summary) : terms.summary}`)
    const movedFree = booking.movedByCoach
      ? ` ${booking.paymentStatus === 'paid' && terms.refundCents > 0
        ? BOOKING_COPY.movedFreeCard.replace('{amount}', formatMoney(terms.refundCents + (booking.feeShareCents ?? processingFeeCents(booking.priceCents)))).replace('{payer}', firstName(payerName))
        : BOOKING_COPY.movedFreeCoach}` : ''
    await notifyProvider(t, session, 'booking.cancelled', `${booking.playerName} cancelled`, `${session.title}, ${when(session)}.${terms.late ? ' Late cancellation.' : ''}${movedFree}${coachBack}`)
  }
  if (SEAT_STATUSES.includes(booking.status)) await promoteWaitlist(t, session)
  return { booking: (await getBooking(t, booking.id))!, terms, effects }
}

export async function cancelFamilySeries(t: Db, ids: string[], primaryId: string): Promise<{ booking: Booking; effects: Effects; summary: string }> {
  const effects = noEffects()
  const done: { booking: Booking; before: Booking; session: SessionView; terms: CancellationTerms; cardBack: number }[] = []
  for (const id of ids) {
    const before = (await getBooking(t, id))!
    const refundedBefore = await refundedSoFar(t, id)
    const result = await cancelBooking(t, id, { byProvider: false, quiet: true })
    addEffects(effects, result.effects)
    done.push({ booking: result.booking, before, session: (await requireSession(t, before.sessionId)), terms: result.terms, cardBack: (await refundedSoFar(t, id)) - refundedBefore })
  }
  const first = done.find((d) => d.booking.id === primaryId) ?? done[0]
  const sessions = done.map((d) => d.session)
  const tz = first.session.timezone
  let card = 0, outside = 0, lateCard = 0, credits = 0
  for (const d of done) {
    card += d.cardBack
    outside += d.terms.outsideBackCents + d.terms.claimBackCents
    lateCard += d.terms.feeCents
    if (d.terms.returnCredit) credits++
  }
  const coach = first.session.providerName
  const method = first.before.payMethod
  const money = [
    card ? INVITE_COPY.refundingCard.replace('{amount}', formatMoney(card)) : null,
    outside ? sendsBackText(coach, outside, method) : null,
    credits ? INVITE_COPY.cancelPackageBack.replace('{n}', String(credits)) : null,
    lateCard ? INVITE_COPY.cancelLateCard.replace('{amount}', formatMoney(lateCard)) : null,
  ].filter(Boolean).join(' ') || INVITE_COPY.noCharge
  const self = !first.before.playerId || (await maybeOne<{ userId: string | null }>(t, `SELECT user_id AS "userId" FROM players WHERE id = $1`, [first.before.playerId]))?.userId === first.before.bookedByUserId
  const payerName = (await maybeOne<{ name: string }>(t, `SELECT display_name AS name FROM users WHERE id = $1`, [first.before.bookedByUserId]))?.name ?? first.before.playerName
  await notifyBooker(t, first.booking, 'booking.cancelled', youCancelledText(self ? 'your' : `${firstName(first.before.playerName)}’s`, sessions, tz), money, `booking.cancelled:series:${primaryId}`)
  await notifyProvider(t, first.session, 'booking.cancelled', cancelledManyText(first.before.playerName, first.session.kind, sessions, tz),
    `${first.session.title}.${outside ? ` ${paidYouText(payerName, method)}. Send ${firstName(payerName)} ${formatMoney(outside)} back.` : ''}`, `booking.cancelled:series-coach:${primaryId}`)
  return { booking: first.booking, effects, summary: allCancelledText(sessions, tz) }
}

export async function cancelSession(t: Db, providerId: string, sessionId: string, reason: string | null, opts: { quiet?: boolean; bySeries?: boolean; announce?: boolean } = {}): Promise<{ notified: number; effects: Effects }> {
  const session = await lockSession(t, sessionId)
  if (session.providerId !== providerId) throw fail.notFound('Session')
  if (session.status !== 'scheduled') throw fail.conflict('This session is not scheduled.')
  if (new Date(session.endsAt).getTime() <= businessNow().getTime()) throw fail.conflict('This session has ended, so it can’t be cancelled.', { reason: 'session_ended' })
  const effects = noEffects()
  const open = await t.query<Booking>(`SELECT ${BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.status = ANY($2) FOR UPDATE`, [sessionId, OPEN_STATUSES])
  for (const booking of open) {
    const claim = sentClaimOf((await claimFor(t, 'bookings', booking.id))!)
    const settled = await settleEnd(t, booking, session, { refundCents: booking.priceCents, returnCredit: true, feeCents: 0 }, 'late_cancel_fee', true)
    addEffects(effects, settled.effects)
    await closeBooking(t, booking.id, 'cancelled', settled.paymentStatus)
    if (!opts.quiet) await postBookingCancelledUpdate(t, booking, session)
    const outside = booking.paymentStatus === 'paid_external' ? booking.priceCents : claim ? claimLeft(claim) : 0
    const money = booking.paymentStatus === 'paid' ? ' You’ll get a full refund.' : booking.paymentStatus === 'credit' ? ' It goes back on your package.' : askBackText(session.providerName, outside, booking.payMethod)
    if (!opts.quiet) await notifyBooker(t, booking, 'session.cancelled', `Cancelled: ${session.title}, ${when(session)}`, `${reason ? `${reason}. ` : ''}${session.providerName} cancelled this ${OFFERING_NOUNS[session.kind]}.${money}`, `session.cancelled:${booking.id}`)
    await owesBack(t, booking, claim, outside, 'Lesson cancelled')
    if (outside > 0) {
      const why = claim ? claimCoachText(booking.playerName, claim, claim.amountCents) : ` ${paidYouText(booking.playerName, booking.payMethod)}. Send them ${formatMoney(outside)} back.`
      await notifyProvider(t, session, 'payment.refund_directly', `Send ${booking.playerName} money back`, `${session.title}, ${when(session)}.${why}`, `payment.refund_directly:${booking.id}`)
    }
  }
  await t.query(`UPDATE sessions SET status = 'cancelled', cancel_reason = $2, series_cancel = $3, updated_at = now() WHERE id = $1`, [sessionId, reason, Boolean(opts.bySeries)])
  if (opts.announce && open.length && (session.kind === 'group' || session.kind === 'semi_private') && (await isRepeatingOffering(t, session.offeringId))) {
    await sessionThread(t, { id: sessionId, offeringId: session.offeringId, providerId: session.providerId, title: session.title, audience: session.audience, startsAt: session.startsAt, timezone: session.timezone })
  }
  if (opts.announce) await postGroupLessonCancelled(t, session, open.map((b) => b.bookedByUserId))
  return { notified: open.length, effects }
}

export async function refreshOfferDeadlines(t: Db, session: SessionView): Promise<void> {
  await t.query(`UPDATE bookings SET offer_expires_at = $2, updated_at = now() WHERE session_id = $1 AND status = 'invited'`, [session.id, inviteExpiry(session)])
  await t.query(`UPDATE bookings SET offer_expires_at = $2, updated_at = now() WHERE session_id = $1 AND status = 'offered'`, [session.id, offerExpiry(session)])
}

export async function markMovedByCoach(t: Db, sessionIds: string[]): Promise<void> {
  if (sessionIds.length) {
    await t.query(`UPDATE bookings SET moved_by_coach = true, moved_at = now(), move_answered_at = NULL, move_reminded_at = NULL WHERE session_id = ANY($1) AND status = ANY($2)`,
      [sessionIds, OPEN_STATUSES])
  }
}

export async function answerMove(t: Db, bookingId: string): Promise<void> {
  const rows = await t.query(`UPDATE bookings SET move_answered_at = now() WHERE id = $1 AND moved_at IS NOT NULL AND move_answered_at IS NULL AND status = ANY($2) RETURNING id`,
    [bookingId, OPEN_STATUSES])
  if (!rows.length) throw fail.conflict(MOVE_COPY.nothingToAnswer, { reason: 'nothing_to_answer' })
}

// Build 83 C: decline a coach move — free cancel of ONLY this learner's
// occurrence (never siblings or the series). Latest revision only: the
// booking must be currently pending. Family protections match cancelBooking
// (scheduled future session); freeness is structural through movedByCoach.
// Marks move_declined_at so counts tell declined apart from ordinary cancels.
export async function declineMove(t: Db, bookingId: string): Promise<{ booking: Booking; terms: CancellationTerms; effects: Effects }> {
  const [pending] = await t.query<{ movedAt: Date }>(
    `SELECT moved_at AS "movedAt" FROM bookings WHERE id = $1 AND moved_at IS NOT NULL AND move_answered_at IS NULL AND status = ANY($2)`,
    [bookingId, OPEN_STATUSES])
  if (!pending) throw fail.conflict(MOVE_COPY.nothingToAnswer, { reason: 'nothing_to_answer' })
  const { booking, terms, effects } = await cancelBooking(t, bookingId, { byProvider: false })
  // Business clock, not DB wall time: declined_at must sit on the same
  // clock as moved_at consumers and the fixture override.
  await t.query(`UPDATE bookings SET move_declined_at = $2 WHERE id = $1`, [bookingId, businessNow()])
  return { booking, terms, effects }
}

export async function remindMoved(db: Db): Promise<number> {
  const due = await db.query<Booking & { title: string; startsAt: Date; timezone: string }>(
    `SELECT ${BOOKING_COLUMNS}, o.title, s.starts_at AS "startsAt", o.timezone FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE b.moved_at IS NOT NULL AND b.move_answered_at IS NULL AND b.move_reminded_at IS NULL AND b.status = ANY($1) AND b.status <> 'invited'
       AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz AND s.starts_at <= $2::timestamptz + interval '24 hours' AND b.moved_at < s.starts_at - interval '24 hours'
     LIMIT 500`, [OPEN_STATUSES, businessNow()])
  for (const b of due) {
    await tx(async (t) => {
      const claimed = await t.query(`UPDATE bookings SET move_reminded_at = now() WHERE id = $1 AND move_reminded_at IS NULL AND move_answered_at IS NULL RETURNING id`, [b.id])
      if (!claimed.length) return
      await notifyBooker(t, b, 'session.move_reminder', MOVE_COPY.reminderTitle.replace('{title}', b.title).replace('{when}', formatDateTime(b.startsAt, b.timezone)), MOVE_COPY.reminderBody, `move_reminder:${b.id}`)
    })
  }
  return due.length
}

const shortTime = (at: Date, tz: string) => formatTime(at, tz).replace(/\u202f/g, ' ').replace(':00 ', ' ')

export function moveAskText(coach: string, whose: string, title: string, from: Date | null, to: Date, tz: string, court?: string | null): string {
  const base = (() => {
    if (!from) return MOVE_COPY.ask.replace('{coach}', firstName(coach)).replace('{when}', formatDateTime(to, tz))
    const sameDay = zonedParts(new Date(from), tz).date === zonedParts(new Date(to), tz).date
    const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz }).format(new Date(from))
    const a = shortTime(from, tz)
    const b = shortTime(to, tz)
    const fromText = sameDay ? `${day} ${a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a}` : formatDateTime(from, tz)
    const toText = sameDay ? b : formatDateTime(to, tz)
    return MOVE_COPY.askFrom.replace('{coach}', firstName(coach)).replace('{whose}', whose).replace('{title}', title).replace('{from}', fromText).replace('{to}', toText)
  })()
  // Combined time+court revision: the prompt must name BOTH changes.
  return court ? `${base} ${MOVE_COPY.courtAlso.replace('{court}', court)}` : base
}

export async function whoseBooking(t: Db, booking: Pick<Booking, 'playerId' | 'playerName' | 'bookedByUserId'>): Promise<string> {
  const self = !booking.playerId || (await maybeOne<{ userId: string | null }>(t, `SELECT user_id AS "userId" FROM players WHERE id = $1`, [booking.playerId]))?.userId === booking.bookedByUserId
  return self ? 'your' : `${firstName(booking.playerName)}’s`
}

export async function recordMovedFrom(t: Db, starts: Map<string, Date>): Promise<void> {
  for (const [sessionId, from] of starts) {
    await t.query(
      `UPDATE bookings SET moved_from = CASE WHEN moved_at IS NOT NULL AND move_answered_at IS NULL AND moved_from IS NOT NULL THEN moved_from ELSE $2 END
       WHERE session_id = $1 AND status = ANY($3)`, [sessionId, from, OPEN_STATUSES])
  }
}

export async function notifySessionMoved(t: Db, session: SessionView, from: Date | null = null, court?: string | null): Promise<number> {
  if (from && new Date(from).getTime() !== new Date(session.startsAt).getTime()) await recordMovedFrom(t, new Map([[session.id, from]]))
  await markMovedByCoach(t, [session.id])
  const open = await t.query<Booking & { movedFrom: Date | null }>(`SELECT ${BOOKING_COLUMNS}, b.moved_from AS "movedFrom" FROM bookings b WHERE b.session_id = $1 AND b.status = ANY($2)`, [session.id, OPEN_STATUSES])
  let sent = 0
  for (const booking of open) {
    if (booking.status === 'invited') continue
    const ask = moveAskText(session.providerName, await whoseBooking(t, booking), session.title, booking.movedFrom, session.startsAt, session.timezone, court ?? null)
    await notifyBooker(t, booking, 'session.moved', MOVE_COPY.movedTitle.replace('{title}', session.title), `${ask} ${MOVE_COPY.tapToAnswer}`)
    sent += 1
  }
  if (open.length) await t.query(`UPDATE bookings SET move_time_at = moved_at WHERE session_id = $1 AND status = ANY($2)`, [session.id, OPEN_STATUSES])
  return sent
}

export function courtAskText(coach: string, whose: string, title: string, court: string): string {
  return MOVE_COPY.courtAsk.replace('{coach}', firstName(coach)).replace('{whose}', whose).replace('{title}', title).replace('{court}', court)
}

// Build 83 C14 follow-up: court-only change notice — same once-per-booking round as a
// move, with court copy. moved_from is left untouched (null for a fresh
// court ask, so detail/todo read it as a place change, not a time move).
// move_court_at mirrors moved_at exactly so the pending prompt can tell the
// latest revision is court-only (no stale time text); history times stay.
export async function notifyCourtChanged(t: Db, session: SessionView, court: string): Promise<number> {
  await markMovedByCoach(t, [session.id])
  const open = await t.query<Booking & { movedAt: Date }>(`SELECT ${BOOKING_COLUMNS}, b.moved_at AS "movedAt" FROM bookings b WHERE b.session_id = $1 AND b.status = ANY($2)`, [session.id, OPEN_STATUSES])
  let courtSent = 0
  for (const booking of open) {
    if (booking.status === 'invited') continue
    const ask = courtAskText(session.providerName, await whoseBooking(t, booking), session.title, court)
    await notifyBooker(t, booking, 'session.moved', MOVE_COPY.courtTitle.replace('{title}', session.title), `${ask} ${MOVE_COPY.tapToAnswer}`)
    courtSent += 1
  }
  if (open.length) await t.query(`UPDATE bookings SET move_court_at = moved_at WHERE session_id = $1 AND status = ANY($2)`, [session.id, OPEN_STATUSES])
  return courtSent
}

export async function approveRequest(t: Db, providerId: string, bookingId: string): Promise<Booking> {
  const { session, booking } = await lockBooking(t, bookingId, providerId)
  if (booking.status !== 'requested') throw fail.conflict('This request was already handled.')
  if (session.status !== 'scheduled') throw fail.conflict('This session was cancelled.', { reason: 'session_cancelled' })
  if (await oneOnOneClash(t, session)) throw fail.conflict('You already have a booked session at that time.')
  if ((await seatGenders(t, session.id)).length >= session.capacity) {
    await t.query(`UPDATE bookings SET status = 'waitlisted', waitlisted_at = clock_timestamp(), updated_at = now() WHERE id = $1`, [booking.id])
    await notifyBooker(t, booking, 'booking.approved', `Approved for ${session.title}`, `${when(session)}. It’s full right now, so you’re first in line on the waitlist.`)
  } else {
    const allocation = await decideAllocation(t, session, choiceOf(booking), booking.bookedByUserId, 'offered')
    await applyAllocation(t, booking.id, session, booking.bookedByUserId, allocation)
    if (allocation.status === 'confirmed') await postConfirmUpdateOrSystem(t, [booking], session, 'coach')
    const coach = firstName(session.providerName)
    const owes = allocation.status === 'confirmed' && allocation.paymentStatus === 'due' && collectionOf(choiceOf(booking)) === 'direct'
    const payBy = formatDateTime(payDeadline(session, session.cancelWindowHours, booking.payMethod, booking.cardTiming), session.timezone, { hour: undefined, minute: undefined })
    await notifyBooker(t, booking, 'booking.approved', `Approved for ${session.title}`,
      allocation.status === 'confirmed'
        ? `${when(session)}. ${ADMIT_COPY.letIn.replace('{coach}', coach)}${owes ? ` ${ADMIT_COPY.payBy.replace('{amount}', formatMoney(booking.priceCents)).replace('{when}', payBy)}` : ''}`
        : `${when(session)}. Confirm by ${formatDateTime(allocation.expiresAt!, session.timezone)}.`)
  }
  return (await getBooking(t, booking.id))!
}

export async function declineRequest(t: Db, providerId: string, bookingId: string): Promise<Booking> {
  const booking = await lockOwnBooking(t, providerId, bookingId)
  if (booking.status !== 'requested') throw fail.conflict('This request was already handled.')
  const session = await requireSession(t, booking.sessionId)
  await t.query(`UPDATE bookings SET status = 'declined', updated_at = now() WHERE id = $1`, [bookingId])
  await notifyBooker(t, booking, 'booking.declined', `Not this time: ${session.title}`, `${session.providerName} suggests a different session for you. Check their page for other times.`)
  return (await getBooking(t, bookingId))!
}

async function confirmedNotice(t: Db, booking: Booking, session: SessionView): Promise<{ title: string; body: string }> {
  const fresh = (await getBooking(t, booking.id))!
  const paying = payingText(fresh, session.cancelWindowHours)
  const left = booking.offeringId && booking.playerId ? (await maybeOne<{ n: number; payer: string }>(t,
    `SELECT count(*)::int AS n, (SELECT display_name FROM users WHERE id = $3) AS payer FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > $4::timestamptz`, [booking.offeringId, booking.playerId, booking.bookedByUserId, businessNow()]))! : { n: 0, payer: '' }
  const more = left.n ? ` ${INVITE_COPY.moreWaiting.replace('{n}', String(left.n)).replace('{are}', left.n === 1 ? 'is' : 'are').replace('{payer}', firstName(left.payer))}` : ''
  return { title: INVITE_COPY.confirmedOne.replace('{name}', booking.playerName), body: `${session.title}, ${when(session)}${paying ? ` · ${paying}` : ''}.${more}` }
}

async function inviteDoneText(t: Db, booking: Booking): Promise<string> {
  const rows = await t.query<{ startsAt: Date; timezone: string }>(
    `SELECT s.starts_at AS "startsAt", o.timezone FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE (b.id = $1 OR (b.offering_id = $2 AND b.player_id = $3)) AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $4::timestamptz ORDER BY s.starts_at, s.created_at, s.id`,
    [booking.id, booking.offeringId, booking.playerId, businessNow()])
  if (!rows.length) return BOOKING_COPY.inviteDone
  const tz = rows[0].timezone
  if (rows.length === 1) return BOOKING_COPY.inviteDoneSpan.replace('{span}', formatDateTime(rows[0].startsAt, tz, { hour: undefined, minute: undefined }))
  const { days, range } = spanText(rows, tz)
  return BOOKING_COPY.inviteDoneSpan.replace('{span}', `${days}, ${range}`)
}

async function markInviteNoticesDone(t: Db, booking: Booking): Promise<void> {
  const done = await inviteDoneText(t, booking)
  await t.query(`UPDATE notifications SET body = $3 WHERE user_id = $1 AND kind = 'booking.invited' AND link LIKE $2`, [booking.bookedByUserId, `/b/${booking.id}?%`, done])
  if (!booking.offeringId || !booking.playerId) return
  const left = await maybeOne(t, `SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = 'invited' AND b.id <> $3 AND s.starts_at > $4::timestamptz LIMIT 1`,
    [booking.offeringId, booking.playerId, booking.id, businessNow()])
  if (!left) await t.query(`UPDATE notifications SET body = $3 WHERE user_id = $1 AND kind IN ('booking.invited','session.moved') AND dedupe_key LIKE $2`, [booking.bookedByUserId, `series:${booking.offeringId}:%`, done])
}

export async function isWeekly(t: Db, offeringId: string | null): Promise<boolean> {
  if (!offeringId) return false
  return Boolean((await maybeOne<{ weekly: boolean }>(t, `SELECT repeat_weekdays IS NOT NULL AS weekly FROM offerings WHERE id = $1`, [offeringId]))?.weekly)
}

export async function chargeDayBefore(db: Db, bookingIds?: string[]): Promise<Effects> {
  const effects = noEffects()
  const due = await db.query<{ id: string }>(
    `SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.status = 'confirmed' AND b.payment_status = 'due' AND b.card_timing = 'day_before' AND b.sent_at IS NULL AND s.status = 'scheduled'
       AND s.starts_at <= $2::timestamptz + (SELECT make_interval(hours => pr.cancel_window_hours) FROM providers pr WHERE pr.id = b.provider_id) AND s.ends_at > $2::timestamptz AND ($1::text[] IS NULL OR b.id = ANY($1))
       AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.purpose = 'booking' AND p.status IN ('pending','succeeded','partially_refunded','refunded'))
     ORDER BY s.starts_at, s.id LIMIT 200`, [bookingIds ?? null, businessNow()])
  await forEachIsolated(due, 'bookings.day_before_failed', (r) => r.id, async (r) => {
    addEffects(effects, await tx((t) => queueDayBefore(t, r.id)))
  })
  return effects
}

async function queueDayBefore(t: Db, bookingId: string): Promise<Effects> {
  const { booking, session } = await lockBooking(t, bookingId)
  const effects = noEffects()
  if (booking.status !== 'confirmed' || booking.paymentStatus !== 'due' || booking.cardTiming !== 'day_before') return effects
  if (new Date(session.startsAt).getTime() - businessNow().getTime() > session.cancelWindowHours * 3_600_000 || new Date(session.endsAt).getTime() <= businessNow().getTime() || session.status !== 'scheduled') return effects
  const open = await maybeOne(t, `SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'booking' AND status IN ('pending','succeeded','partially_refunded','refunded') FOR UPDATE`, [booking.id])
  if (open) return effects
  if (await maybeOne(t, `SELECT 1 FROM bookings WHERE id = $1 AND sent_at IS NOT NULL`, [booking.id])) return effects
  if (await bookingSettlementHeld(t, booking.id)) return effects
  const status = await chargeLater(t, booking, session, 'booking', booking.priceCents, effects)
  await t.query(`UPDATE bookings SET payment_status = $2, updated_at = now() WHERE id = $1`, [booking.id, status === 'due' ? 'charging' : status])
  return effects
}

export async function acceptInvite(t: Db, bookingId: string, method?: PayMethod | null, quiet = false): Promise<{ booking: Booking; needsPayment: boolean; session: SessionView; effects: Effects; filledUp: { position: number } | null }> {
  const { session, booking } = await lockBooking(t, bookingId)
  if (booking.status !== 'invited') throw fail.conflict('This invite was already answered.')
  if (session.offeringStatus !== 'active') throw fail.conflict(INVITE_COPY.seriesStopped, { reason: 'series_stopped' })
  assertNotStarted(session)
  const picked = choosePayMethod(payable(session), method ?? booking.payMethod)
  const choice = picked.payMethod === 'card' && picked.cardTiming !== 'after_session' && await isWeekly(t, booking.offeringId) ? { ...picked, cardTiming: 'day_before' as const } : picked
  await setChoice(t, booking.id, choice)
  if (booking.playerId) await addClient(t, session.providerId, booking.playerId, 'booking')
  // Capacity is re-checked under the session lock (lockBooking holds it): invites
  // hold seats, so a raced accept must waitlist + refund, never overbook. The
  // invitee's own row is excluded — it is the seat being claimed.
  const [{ n }] = await t.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM bookings b WHERE b.session_id = $1 AND b.id <> $2 AND b.status IN ${SEAT_SQL}`,
    [session.id, booking.id])
  if (n >= session.capacity) {
    const effects = noEffects()
    if (booking.paymentStatus === 'charging') await cancelPendingCharges(t, booking.id)
    effects.checkouts = await cancelPendingCheckouts(t, booking.id)
    const card = await bookingCardCents(t, booking.id)
    if (card > 0) await refundBookingUpTo(t, booking.id, card, effects, true)
    await t.query(
      `UPDATE bookings SET status = 'waitlisted', waitlisted_at = clock_timestamp(), offer_expires_at = NULL,
         payment_status = CASE WHEN $2 THEN 'refunded' WHEN payment_status IN ('due','charging') THEN 'none' ELSE payment_status END,
         updated_at = now() WHERE id = $1`,
      [booking.id, booking.paymentStatus === 'paid' && card > 0])
    const [{ pos }] = await t.query<{ pos: number }>(
      `SELECT 1 + count(*)::int AS pos FROM bookings b WHERE b.session_id = $1 AND b.status = 'waitlisted' AND b.id <> $2
         AND (b.waitlisted_at, b.created_at, b.id) < (SELECT waitlisted_at, created_at, id FROM bookings WHERE id = $2)`,
      [session.id, booking.id])
    await postWaitlistUpdate(t, booking, session, pos)
    await notifyProvider(t, session, 'booking.waitlisted', ADMIT_COPY.waitingNotice.replace('{name}', booking.playerName).replace('{what}', `${session.title} · ${when(session)}`), '', `booking.waitlisted:${booking.id}`)
    return { booking: (await getBooking(t, booking.id))!, needsPayment: false, session, effects, filledUp: { position: pos } }
  }
  const allocation = await decideAllocation(t, session, choice, booking.bookedByUserId, 'invited')
  await applyAllocation(t, booking.id, session, booking.bookedByUserId,
    allocation.status === 'invited' ? { ...allocation, expiresAt: booking.offerExpiresAt ?? inviteExpiry(session) } : allocation)
  if (allocation.status === 'confirmed') {
    await t.query(`UPDATE bookings SET move_answered_at = moved_at WHERE id = $1 AND moved_at IS NOT NULL AND move_answered_at IS NULL`, [booking.id])
    const notice = await confirmedNotice(t, booking, session)
    await notifyProvider(t, session, 'booking.new', notice.title, notice.body)
  }
  if (allocation.status === 'confirmed') {
    await markInviteNoticesDone(t, booking)
    await postConfirmUpdateOrSystem(t, [booking], session, 'family')
  }
  return { booking: (await getBooking(t, booking.id))!, needsPayment: allocation.status !== 'confirmed', session, effects: noEffects(), filledUp: null }
}

export async function declineInvite(t: Db, bookingId: string, quiet = false): Promise<{ booking: Booking; pages: string[] }> {
  const { session, booking } = await lockBooking(t, bookingId)
  if (booking.status !== 'invited') throw fail.conflict('This invite was already answered.')
  const pages = await cancelPendingCheckouts(t, booking.id)
  await t.query(`UPDATE bookings SET status = 'declined', offer_expires_at = NULL, updated_at = now() WHERE id = $1`, [booking.id])
  if (!quiet) await notifyProvider(t, session, 'booking.declined', `${booking.playerName} can’t make it`, `${session.title}, ${when(session)}.`)
  await promoteWaitlist(t, session)
  return { booking: (await getBooking(t, booking.id))!, pages }
}

export async function declineInviteSeries(t: Db, bookingId: string): Promise<{ booking: Booking; pages: string[] }> {
  const booking = (await getBooking(t, bookingId))!
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [booking.providerId])
  const ids = (await t.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
    WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz ORDER BY s.starts_at, s.created_at, s.id`, [booking.offeringId, booking.playerId, businessNow()])).map((r) => r.id)
  if (!ids.includes(bookingId)) throw fail.conflict('This invite was already answered.')
  if (ids.length === 1) return declineInvite(t, bookingId)
  const pages: string[] = []
  for (const id of ids) pages.push(...(await declineInvite(t, id, true)).pages)
  const first = (await getBooking(t, ids[0]))!
  const session = await requireSession(t, first.sessionId)
  await notifyProvider(t, session, 'booking.declined', INVITE_COPY.declinedAll.replace('{name}', booking.playerName).replace('{n}', String(ids.length)),
    `${session.title}, from ${when(session)}.`)
  return { booking: (await getBooking(t, bookingId))!, pages }
}

export async function markAttendance(t: Db, providerId: string, bookingId: string, outcome: 'attended' | 'no_show', waiveFee = false): Promise<{ booking: Booking; effects: Effects }> {
  const locked = await lockOwnBooking(t, providerId, bookingId)
  if (locked.paymentStatus === 'charging' && outcome === 'no_show') await cancelPendingCharges(t, locked.id)
  const booking: Booking = locked.paymentStatus === 'charging' && outcome === 'no_show' ? { ...locked, paymentStatus: 'due' } : locked
  const session = await requireSession(t, booking.sessionId)
  if (new Date(session.startsAt).getTime() > businessNow().getTime()) throw fail.conflict('Mark attendance once it starts.')
  if (!['confirmed', 'attended', 'no_show'].includes(booking.status)) throw fail.conflict('Only booked players can be marked.')
  if (booking.status === outcome) return { booking, effects: noEffects() }
  const direct = collectionOf(booking) === 'direct' || collectionOf(booking) === 'none'
  const reopenWaived = booking.status === 'no_show' && booking.paymentStatus === 'waived' && direct
  if (booking.status !== 'confirmed' && !reopenWaived && (booking.payMethod === 'card' || ['credit', 'paid_external', 'waived'].includes(booking.paymentStatus))) {
    throw fail.conflict('Attendance can’t change once it’s paid. Tap Don’t charge if needed.')
  }
  const effects = noEffects()
  let paymentStatus = booking.paymentStatus
  const claim = booking.paymentStatus === 'due' ? sentClaimOf((await claimFor(t, 'bookings', booking.id))!) : null
  const keptFee = waiveFee ? 0 : pct(booking.priceCents, session.noShowFeePct)
  const claimBack = claim && outcome === 'no_show' ? Math.max(0, claim.amountCents - keptFee) : 0
  const paidOutside = !claim && outcome === 'no_show' && booking.paymentStatus === 'paid_external'
  const outsideBack = paidOutside ? Math.max(0, booking.priceCents - keptFee) : 0
  if (claim && outcome === 'no_show') {
    effects.checkouts = [...(effects.checkouts ?? []), ...(await cancelPendingCheckouts(t, booking.id))]
    paymentStatus = keptFee > 0 ? 'paid_external' : 'waived'
    await t.query(`UPDATE bookings SET ${PAID_WITH_CLAIMED_METHOD}, balance_due_cents = $2, paid_external_at = CASE WHEN $2::int > 0 THEN now() END WHERE id = $1`, [booking.id, keptFee])
  } else if (collectionOf(booking) === 'card_after' && (booking.paymentStatus === 'due' || (outcome === 'no_show' && booking.paymentStatus === 'failed'))) {
    if (booking.paymentStatus === 'failed') await t.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE booking_id = $1 AND status IN ('pending','failed')`, [booking.id])
    const amount = outcome === 'attended' ? booking.priceCents : waiveFee ? 0 : pct(booking.priceCents, session.noShowFeePct)
    paymentStatus = amount > 0 ? (await bookingSettlementHeld(t, booking.id) ? 'due' : await chargeLater(t, booking, session, outcome === 'attended' ? 'booking' : 'no_show_fee', amount, effects)) : 'waived'
  } else if (paidOutside) {
    await t.query(`UPDATE bookings SET balance_due_cents = $2 WHERE id = $1`, [booking.id, keptFee])
  } else if (outcome === 'no_show' && direct && (booking.paymentStatus === 'due' || booking.paymentStatus === 'failed')) {
    effects.checkouts = [...(effects.checkouts ?? []), ...(await cancelPendingCheckouts(t, booking.id))]
    paymentStatus = keptFee > 0 ? 'due' : 'waived'
    await t.query(`UPDATE bookings SET balance_due_cents = $2 WHERE id = $1`, [booking.id, keptFee > 0 && keptFee < booking.priceCents ? keptFee : null])
  } else if (outcome === 'attended' && booking.status === 'no_show' && direct && ['due', 'waived'].includes(booking.paymentStatus)) {
    await t.query(`DELETE FROM notifications WHERE dedupe_key LIKE $1 AND read_at IS NULL`, [`booking.no_show:${booking.id}:%`])
    effects.checkouts = [...(effects.checkouts ?? []), ...(await cancelPendingCheckouts(t, booking.id))]
    const claimed = await maybeOne<{ sentBack: boolean }>(t,
      `SELECT EXISTS (SELECT 1 FROM refunds_due d WHERE d.booking_id = $1 AND d.from_claim AND d.sent_at IS NOT NULL) AS "sentBack"
       FROM outside_receipts r WHERE r.booking_id = $1 AND r.claim_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = r.id) LIMIT 1`, [booking.id])
    if (claimed && !claimed.sentBack) {
      await t.query(`DELETE FROM refunds_due WHERE booking_id = $1 AND from_claim AND sent_at IS NULL`, [booking.id])
      await t.query(`DELETE FROM notifications WHERE kind = 'payment.refund_directly' AND dedupe_key LIKE 'payment.refund_directly:%' AND position($1 in dedupe_key) > 0`, [booking.id])
      paymentStatus = 'paid_external'
      await t.query(`UPDATE bookings SET balance_due_cents = NULL, paid_external_at = now() WHERE id = $1`, [booking.id])
    } else {
      paymentStatus = 'due'
      await t.query(`UPDATE bookings SET balance_due_cents = NULL, paid_external_at = NULL WHERE id = $1`, [booking.id])
    }
  } else if (outcome === 'no_show') {
    const keep = waiveFee ? 0 : session.noShowFeePct
    const settled = await settleEnd(t, booking, session, { refundCents: booking.priceCents - pct(booking.priceCents, keep), returnCredit: keep === 0, feeCents: 0 }, 'no_show_fee', false)
    addEffects(effects, settled.effects)
    paymentStatus = settled.paymentStatus === 'none' ? booking.paymentStatus : settled.paymentStatus
  }
  await t.query(`UPDATE bookings SET status = $2, payment_status = $3, attended_at = CASE WHEN $2 = 'attended' THEN now() END, updated_at = now() WHERE id = $1`,
    [bookingId, outcome, paymentStatus])
  await reconcileBookingClaim(t, bookingId)
  if (outcome === 'no_show' && claim) {
    await openClaimCheck(t, { providerId: booking.providerId, target: { bookingId: booking.id }, claimCents: claim.amountCents, method: claim.method, claimedAt: claim.at,
      backCents: claimBack, feeCents: keptFee, kind: 'no_show', reason: keptFee > 0 ? 'Didn’t show up, you keep the fee' : 'Didn’t show up' })
    const feeLine = keptFee ? `No-show fee: ${formatMoney(keptFee)}.` : 'No fee this time.'
    await notifyBooker(t, booking, 'booking.no_show', missedTitle(booking, session), `${when(session)}. ${feeLine} ${claimPreviewText(session.providerName, claim, claimBack)}`, `booking.no_show:${booking.id}:${keptFee}`)
    await notifyProvider(t, session, 'payment.claim_check', `${booking.playerName} didn’t show up`,
      `${session.title}, ${when(session)}.${claimCoachText(booking.playerName, claim, claimBack)}`, `payment.claim_check:${booking.id}`)
  } else if (paidOutside) {
    await owesBack(t, booking, null, outsideBack, keptFee > 0 ? 'Didn’t show up, you keep the fee' : 'Didn’t show up')
    const feeLine = keptFee ? `No-show fee: ${formatMoney(keptFee)}, kept from what you paid.` : 'No fee this time.'
    await notifyBooker(t, booking, 'booking.no_show', missedTitle(booking, session), `${when(session)}. ${feeLine}${askBackText(session.providerName, outsideBack, booking.payMethod)}`, `booking.no_show:${booking.id}:${keptFee}`)
    if (outsideBack) {
      await notifyProvider(t, session, 'payment.refund_directly', `Send ${booking.playerName} money back`,
        `${session.title}, ${when(session)}. ${booking.playerName} didn’t show up. ${paidYouText(booking.playerName, booking.payMethod, booking.priceCents)}; send them ${formatMoney(outsideBack)} back.`, `payment.refund_directly:${booking.id}`)
    }
  } else if (outcome === 'no_show') {
    const feeCents = pct(booking.priceCents, session.noShowFeePct)
    const chargedByCard = (booking.paymentStatus === 'due' || booking.paymentStatus === 'failed') && collectionOf(booking) === 'card_after'
    const how = booking.payMethod === 'cash' ? ' in cash' : booking.payMethod && booking.payMethod !== 'card' ? ` by ${PAY_METHOD_LABELS[booking.payMethod]}` : ''
    const fee = waiveFee ? 0 : feeCents
    const back = Math.max(0, booking.priceCents - fee)
    const feeLine = booking.paymentStatus === 'paid'
      ? `${fee ? NO_SHOW_COPY.noticeCovered.replace('{fee}', formatMoney(fee)) : NO_SHOW_COPY.noticeNone} ${back ? NO_SHOW_COPY.noticeCardBack.replace('{amount}', formatMoney(back)) : NO_SHOW_COPY.noticeNothingMore}`
      : booking.paymentStatus === 'credit' ? (fee ? NO_SHOW_COPY.noticePackageUsed : `${NO_SHOW_COPY.noticeNone} ${NO_SHOW_COPY.noticePackageBack}`)
        : !fee ? NO_SHOW_COPY.noticeNone
          : chargedByCard ? NO_SHOW_COPY.noticeCard.replace('{fee}', formatMoney(feeCents)).replace('{total}', formatMoney(feeCents + processingFeeCents(feeCents)))
            : NO_SHOW_COPY.noticeDirect.replace('{fee}', formatMoney(feeCents)).replace('{coach}', firstName(session.providerName)).replace('{how}', how)
    await notifyBooker(t, booking, 'booking.no_show', missedTitle(booking, session), `${when(session)}. ${feeLine}`, `booking.no_show:${booking.id}:${keptFee}`)
  }
  return { booking: (await getBooking(t, bookingId))!, effects }
}

export async function waiveFee(t: Db, providerId: string, bookingId: string): Promise<Booking> {
  const booking = await lockOwnBooking(t, providerId, bookingId)
  if (!BALANCE_STATUSES.includes(booking.status)) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
  await t.query(
    `UPDATE payments SET status = 'canceled', updated_at = now()
     WHERE booking_id = $1 AND purpose IN ('late_cancel_fee','no_show_fee') AND status IN ('pending','failed')`, [bookingId])
  if (booking.paymentStatus === 'due' || booking.paymentStatus === 'failed') {
    await t.query(`UPDATE bookings SET payment_status = 'waived', ${CLEAR_CLAIM}, updated_at = now() WHERE id = $1`, [bookingId])
  }
  return (await getBooking(t, bookingId))!
}

export async function markPaidExternally(t: Db, providerId: string, bookingId: string, method: 'cash' | 'venmo' | 'zelle' | null = null, quiet = false): Promise<Booking> {
  const { booking, session } = await lockBooking(t, bookingId, providerId)
  if ((booking.paymentStatus !== 'due' && booking.paymentStatus !== 'failed' && booking.paymentStatus !== 'charging') || !BALANCE_STATUSES.includes(booking.status)) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
  checkOutsideMethod(session.methods, method, booking.paymentStatus === 'failed' || booking.paymentStatus === 'charging' || (booking.payMethod === 'card' && new Date(session.startsAt).getTime() <= businessNow().getTime()))
  const before = (await maybeOne<Omit<MarkPaidUndo, 'receiptId' | 'payments'>>(t, `SELECT ${SNAPSHOT_COLUMNS}, card_timing AS "cardTiming" FROM bookings WHERE id = $1`, [bookingId]))!
  const payments = await cancelOpenPayments(t, 'booking_id', bookingId)
  const owed = (await maybeOne<{ cents: number; method: string | null; claimAt: Date | null }>(t,
    `SELECT COALESCE(balance_due_cents, price_cents) AS cents, COALESCE(sent_method, pay_method) AS method, sent_at AS "claimAt" FROM bookings WHERE id = $1`, [bookingId]))!
  const receiptId = await recordReceipt(t, { providerId, target: { bookingId }, amountCents: owed.cents, method: method ?? owed.method, claimKey: owed.claimAt ? claimKey({ bookingId }, owed.claimAt) : null })
  const undo: MarkPaidUndo = { ...before, receiptId, payments }
  await t.query(`UPDATE bookings SET payment_status = 'paid_external', paid_external_at = now(), ${PAID_WITH_CLAIMED_METHOD}, ${CLEAR_CLAIM}, mark_paid_undo = $2, updated_at = now() WHERE id = $1`, [bookingId, JSON.stringify(undo)])
  if (method) await t.query(`UPDATE bookings SET pay_method = $2, card_timing = NULL WHERE id = $1`, [bookingId, method])
  const how = method ?? owed.method
  if (!quiet && owed.claimAt && how && how !== 'card') {
    await notifyBooker(t, booking, 'payment.received', `Payment received: ${session.title}`,
      CLAIMS_COPY.gotIt.replace('{coach}', firstName(session.providerName)).replace('{amount}', formatMoney(owed.cents)).replace('{method}', PAY_METHOD_LABELS[how as 'venmo']).replace('{what}', session.title), `payment.got:${receiptId}`)
  }
  await postPaymentReceivedUpdate(t, booking, session, owed.cents)
  return (await getBooking(t, bookingId))!
}

export async function unmarkPaidExternally(t: Db, providerId: string, bookingId: string): Promise<Booking> {
  const { booking } = await lockBooking(t, bookingId, providerId)
  const row = (await maybeOne<{ undo: MarkPaidUndo | null; paidExternalAt: Date | null }>(t, `SELECT mark_paid_undo AS undo, paid_external_at AS "paidExternalAt" FROM bookings WHERE id = $1`, [bookingId]))!
  const undo = await undoCheck(t, 'booking_id', { id: bookingId, status: booking.status, paymentStatus: booking.paymentStatus, paidExternalAt: row.paidExternalAt, undo: row.undo })
  await t.query(
    `UPDATE bookings SET payment_status = $2, pay_method = $3, sent_method = $4, sent_at = $5, sent_cents = $6, sent_back_cents = $7, not_received_at = $8, balance_due_cents = $9,
       card_timing = $10, paid_external_at = NULL, mark_paid_undo = NULL, updated_at = now() WHERE id = $1`,
    [bookingId, undo.paymentStatus, undo.payMethod, undo.sentMethod, undo.sentAt, undo.sentCents, undo.sentBackCents, undo.notReceivedAt, undo.balanceDueCents, undo.cardTiming ?? null])
  return (await getBooking(t, bookingId))!
}

export async function changePaidMethod(t: Db, providerId: string, bookingId: string, method: 'cash' | 'venmo' | 'zelle'): Promise<Booking> {
  const { booking, session } = await lockBooking(t, bookingId, providerId)
  await fixCheck(t, 'booking_id', bookingId, booking.paymentStatus)
  if (!outsideMethods(session.methods).includes(method)) throw fail.badRequest('That way to pay isn’t offered here.', { reason: 'method_not_accepted' })
  await changeReceiptMethod(t, 'booking_id', bookingId, method)
  await t.query(`UPDATE bookings SET pay_method = $2, card_timing = NULL, mark_paid_undo = NULL, updated_at = now() WHERE id = $1`, [bookingId, method])
  return (await getBooking(t, bookingId))!
}

export async function markNotPaid(t: Db, providerId: string, bookingId: string): Promise<Booking> {
  const { booking } = await lockBooking(t, bookingId, providerId)
  await fixCheck(t, 'booking_id', bookingId, booking.paymentStatus)
  await reverseAllReceipts(t, 'booking_id', bookingId)
  await t.query(`UPDATE bookings SET payment_status = 'due', paid_external_at = NULL, mark_paid_undo = NULL, updated_at = now() WHERE id = $1`, [bookingId])
  return (await getBooking(t, bookingId))!
}

export async function letGoHeldBooking(t: Db, userId: string, bookingId: string): Promise<Effects> {
  const { session, booking } = await lockBooking(t, bookingId)
  if (booking.bookedByUserId !== userId) throw fail.notFound('Booking')
  if (booking.status !== 'held') throw fail.conflict(HOLD_COPY.notHeld, { reason: 'not_held' })
  const released = await t.query<{ id: string }>(
    `UPDATE bookings SET status = 'expired', hold_expires_at = NULL, updated_at = now()
     WHERE status = 'held' AND (id = $1 OR ($2::text IS NOT NULL AND order_id = $2)) RETURNING id`, [booking.id, booking.orderId])
  const effects: Effects = { ...noEffects(), checkouts: [] }
  for (const r of released) effects.checkouts!.push(...(await cancelPendingCheckouts(t, r.id)))
  await promoteWaitlist(t, session)
  return effects
}

export async function expireHolds(db: Db): Promise<number> {
  const expired = await db.query<{ id: string; sessionId: string; status: string }>(
    `SELECT id, session_id AS "sessionId", status FROM bookings
     WHERE (status = 'held' AND hold_expires_at < now()) OR (status IN ('offered','invited') AND offer_expires_at < now()) LIMIT 500`)
  const statusBefore = new Map(expired.map((r) => [r.id, r.status]))
  const pages: string[] = []
  await forEachIsolated(expired, 'bookings.expire_failed', (row) => row.id, (row) =>
    tx(async (t) => {
      const session = await lockSession(t, row.sessionId)
      const updated = await t.query<Booking>(
        `UPDATE bookings b SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now()
         WHERE b.id = $1 AND ((b.status = 'held' AND b.hold_expires_at < now()) OR (b.status IN ('offered','invited') AND b.offer_expires_at < now()))
         RETURNING ${BOOKING_COLUMNS}`, [row.id])
      if (!updated[0]) return
      pages.push(...await cancelPendingCheckouts(t, row.id))
      const siblings = updated[0].orderId ? await t.query<{ id: string }>(
        `UPDATE bookings SET status = 'expired', hold_expires_at = NULL, updated_at = now() WHERE order_id = $1 AND status = 'held' RETURNING id`, [updated[0].orderId]) : []
      for (const sibling of siblings) pages.push(...await cancelPendingCheckouts(t, sibling.id))
      await notifyBooker(t, updated[0], 'booking.expired', `Spot released: ${session.title}`, 'The time to confirm ran out, so the spot went to the next player. Book again any time.',
        updated[0].orderId ? `order.expired:${updated[0].orderId}` : undefined)
      if (statusBefore.get(row.id) === 'invited') {
        const date = formatDateTime(session.startsAt, session.timezone, { hour: undefined, minute: undefined })
        await notifyProvider(t, session, 'booking.unconfirmed', `${updated[0].playerName} didn’t confirm`,
          `${updated[0].playerName} didn’t confirm ${session.title} on ${date}, so the spot is open again.`, `booking.unconfirmed:${row.id}`)
      }
      await promoteWaitlist(t, session)
    }))
  await expireCheckouts(pages)
  return expired.length
}

export async function completeSessions(db: Db): Promise<Effects> {
  const effects = noEffects()
  const due = await db.query<{ id: string; providerId: string }>(
    `SELECT id, provider_id AS "providerId" FROM sessions WHERE status = 'scheduled' AND ends_at < now() - make_interval(hours => ${CHARGE_AFTER_END_HOURS})
     ORDER BY ends_at, id LIMIT 200`)
  await forEachIsolated(due, 'sessions.complete_failed', (s) => s.id, async (s) => {
    addEffects(effects, await tx(async (t) => {
      const sessionEffects = noEffects()
      await lockSession(t, s.id)
      const confirmed = await t.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1 AND status = 'confirmed'`, [s.id])
      for (const b of confirmed) addEffects(sessionEffects, (await markAttendance(t, s.providerId, b.id, 'attended')).effects)
      await t.query(`UPDATE bookings SET status = 'expired', updated_at = now() WHERE session_id = $1 AND status IN ('held','offered','invited','requested','waitlisted')`, [s.id])
      await t.query(`UPDATE sessions SET status = 'completed', updated_at = now() WHERE id = $1`, [s.id])
      return sessionEffects
    }))
  })
  return effects
}

async function confirmRepeat(t: Db, booking: Booking, session: SessionView, paymentId: string, confirmed: SessionView[]): Promise<Effects> {
  const perLesson = isPerLesson(session)
  const siblings = perLesson ? (await repeatCardBookings(t, booking.id)).filter((b) => b.id !== booking.id && !['waitlisted', 'requested', 'offered'].includes(b.status))
    : await t.query<{ id: string; status: string; sessionId: string }>(
      `SELECT b.id, b.status, b.session_id AS "sessionId" FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE b.booked_by_user_id = $1 AND b.offering_id = $2 AND b.id <> $3 AND b.created_at = (SELECT created_at FROM bookings WHERE id = $3) AND b.status NOT IN ('waitlisted', 'requested', 'offered') ORDER BY s.starts_at, s.id`,
      [booking.bookedByUserId, booking.offeringId, booking.id])
  const confirmedIds = [booking.id]
  const skipped: string[] = []
  for (const sibling of siblings) {
    const other = await lockSession(t, sibling.sessionId)
    if (sibling.status === 'held' && other.status === 'scheduled' && new Date(other.startsAt).getTime() > businessNow().getTime()) {
      await t.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'due', hold_expires_at = NULL, updated_at = now() WHERE id = $1`, [sibling.id])
      await recordBookingFirstJoin(t, sibling.id, sibling.status)
      confirmed.push(other)
      confirmedIds.push(sibling.id)
    } else skipped.push(formatDateTime(other.startsAt, other.timezone, { weekday: undefined, hour: undefined, minute: undefined }))
  }
  if (skipped.length) {
    const total = siblings.length + 1
    await notifyBooker(t, booking, 'booking.partly_confirmed', `${total - skipped.length} of ${total} lessons confirmed`,
      `${skipped.join(', ')} couldn’t be confirmed; ask ${session.providerName.trim().split(/\s+/)[0]}.`, `booking.partly_confirmed:${paymentId}`)
  }
  const bookingIds = perLesson ? confirmedIds : [booking.id, ...siblings.map((x) => x.id)]
  await postConfirmUpdateOrSystemForIds(t, bookingIds, 'family')
  return { ...noEffects(), dayBeforeBookingIds: bookingIds }
}

export async function onBookingPaid(t: Db, payment: Payment, kind: 'paid' | 'card_saved', quiet = false): Promise<Effects> {
  const effects = noEffects()
  if (!payment.bookingId) return effects
  if (!(await getBooking(t, payment.bookingId))) return effects
  const { session, booking } = await lockBooking(t, payment.bookingId)
  const paymentStatus: PaymentStatus = kind === 'paid' ? 'paid' : 'due'
  const holding = ['held', 'offered', 'invited'].includes(booking.status)
  if (kind === 'paid' && !holding && BALANCE_STATUSES.includes(booking.status)) return onBalancePaid(t, payment, booking, session)
  const seatFree = (await seatGenders(t, session.id)).length < session.capacity
  const otherOpen = await maybeOne(t, `SELECT 1 FROM bookings WHERE session_id = $1 AND player_id = $2 AND id <> $3 AND status = ANY($4)`,
    [session.id, booking.playerId, booking.id, OPEN_STATUSES])
  const canTakeSeat = holding || (booking.status === 'expired' && seatFree && !otherOpen
    && session.status === 'scheduled' && new Date(session.startsAt).getTime() > businessNow().getTime() && !(await oneOnOneClash(t, session)))
  if (canTakeSeat) {
    await t.query(`UPDATE bookings SET status = 'confirmed', payment_status = $2, hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1`, [booking.id, paymentStatus])
    await recordBookingFirstJoin(t, booking.id, booking.status)
    const seriesOn = kind === 'card_saved' && ['invited', 'held'].includes(booking.status) && (await maybeOne<{ on: boolean }>(t, `SELECT accept_series AS on FROM payments WHERE id = $1`, [payment.id]))?.on
    const series = seriesOn && booking.status === 'invited'
    const alsoConfirmed: SessionView[] = []
    if (seriesOn && booking.status === 'held') addEffects(effects, await confirmRepeat(t, booking, session, payment.id, alsoConfirmed))
    if (series) {
      const others = await t.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
        WHERE b.offering_id = $1 AND b.player_id = $2 AND b.id <> $3 AND b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > now() ORDER BY s.starts_at, s.id`, [booking.offeringId, booking.playerId, booking.id])
      const skipped: string[] = []
      for (const o of others) {
        await t.query('SAVEPOINT accept_sibling')
        try {
          const accepted = await acceptInvite(t, o.id, booking.payMethod, true)
          addEffects(effects, accepted.effects)
          if (accepted.booking.status === 'confirmed') alsoConfirmed.push(accepted.session)
          await t.query('RELEASE SAVEPOINT accept_sibling')
        } catch {
          await t.query('ROLLBACK TO SAVEPOINT accept_sibling')
          await t.query('RELEASE SAVEPOINT accept_sibling')
          const missed = await requireSession(t, (await getBooking(t, o.id))!.sessionId)
          skipped.push(formatDateTime(missed.startsAt, missed.timezone, { weekday: undefined, hour: undefined, minute: undefined }))
        }
      }
      if (skipped.length) {
        const total = others.length + 1
        await notifyBooker(t, booking, 'booking.partly_confirmed', `${total - skipped.length} of ${total} lessons confirmed`,
          `${skipped.join(', ')} couldn’t be confirmed; ask ${session.providerName.trim().split(/\s+/)[0]}.`, `booking.partly_confirmed:${payment.id}`)
      }
    }
    if (booking.status === 'invited') await markInviteNoticesDone(t, booking)
    if (!booking.orderId) await postConfirmUpdateOrSystem(t, [booking], session, 'family')
    if (!quiet) await notifyBooker(t, booking, 'booking.confirmed', `You’re booked: ${session.title}`, `${when(session)}${session.locationName ? ` at ${session.locationName}` : ''}.`, `booking.confirmed:${booking.id}`)
    if (quiet) {
      await reconcileBookingClaim(t, booking.id, { byCard: true })
      return effects
    } else if (alsoConfirmed.length) {
      const paying = payingText((await getBooking(t, booking.id))!, session.cancelWindowHours)
      await notifyProvider(t, session, 'booking.new', confirmedManyText(booking.playerName, session.kind, [session, ...alsoConfirmed], session.timezone, paying), session.title, `booking.new:${booking.id}`)
    } else if (booking.status === 'invited') {
      const notice = await confirmedNotice(t, booking, session)
      await notifyProvider(t, session, 'booking.new', notice.title, notice.body, `booking.new:${booking.id}`)
    } else {
      const paying = payingText((await getBooking(t, booking.id))!)
      await notifyProvider(t, session, 'booking.new', `${booking.playerName} booked`, `${session.title}, ${when(session)}${paying ? ` · ${paying}` : ''}.`, `booking.new:${booking.id}`)
    }
  } else if (kind === 'paid' && booking.status !== 'confirmed') {
    await requestRefund(t, payment.id, payment.amountCents, { withFee: true })
    effects.refunds.push(payment.id)
    await t.query(`UPDATE bookings SET payment_status = 'refunded', updated_at = now() WHERE id = $1`, [booking.id])
    await notifyBooker(t, booking, 'booking.refunded', `Refunded: ${session.title}`, 'The spot was taken before your payment finished, so we refunded you in full.')
  }
  await reconcileBookingClaim(t, booking.id, { byCard: true })
  return effects
}

export async function onBookingOrderPaid(t: Db, all: Payment[], kind: 'paid' | 'card_saved'): Promise<Effects> {
  const effects = noEffects()
  const found = await Promise.all(all.map((p) => (p.bookingId ? getBooking(t, p.bookingId, { forUpdate: true }) : null)))
  if (found.some((b) => !b)) return all.reduce(async (acc, p) => addEffects(await acc, await onBookingPaid(t, p, kind)), Promise.resolve(effects))
  const session = await requireSession(t, found[0]!.sessionId)
  const holding = (b: Booking) => ['held', 'offered', 'invited'].includes(b.status)
  if (kind === 'paid' && found.every((b) => !holding(b!) && BALANCE_STATUSES.includes(b!.status))) {
    for (const p of all) addEffects(effects, await onBookingPaid(t, p, kind))
    return effects
  }
  const dropped = found.filter((b) => !holding(b!) && b!.status !== 'expired') as Booking[]
  if (dropped.length) {
    for (const b of dropped) {
      const p = all.find((x) => x.bookingId === b.id)!
      if (kind === 'paid' && p.amountCents > 0) {
        await requestRefund(t, p.id, p.amountCents, { withFee: true })
        effects.refunds.push(p.id)
        await notifyBooker(t, b, 'booking.refunded', ORDER_COPY.droppedTitle.replace('{name}', firstName(b.playerName)),
          ORDER_COPY.droppedBody.replace('{name}', firstName(b.playerName)).replace('{amount}', formatMoney(p.amountCents + p.processingFeeCents)), `order.dropped:${p.id}`)
      }
    }
  }
  const payments = all.filter((p) => !dropped.some((b) => b.id === p.bookingId))
  const bookings = found.filter((b) => !dropped.includes(b!)) as Booking[]
  if (!bookings.length) return effects
  const lapsed = bookings.filter((b) => !holding(b))
  let ok = true
  if (lapsed.length) {
    const free = session.capacity - (await seatGenders(t, session.id)).length
    const others = await t.query(`SELECT 1 FROM bookings WHERE session_id = $1 AND player_id = ANY($2) AND NOT (id = ANY($3)) AND status = ANY($4)`,
      [session.id, lapsed.map((b) => b.playerId), bookings.map((b) => b.id), OPEN_STATUSES])
    ok = free >= lapsed.length && !others.length && session.status === 'scheduled' && new Date(session.startsAt).getTime() > businessNow().getTime() && !(await oneOnOneClash(t, session))
  }
  if (!ok) {
    for (const p of payments) {
      if (kind === 'paid' && p.amountCents > 0) {
        await requestRefund(t, p.id, p.amountCents, { withFee: true })
        effects.refunds.push(p.id)
      }
    }
    await t.query(
      `UPDATE bookings SET status = CASE WHEN status IN ('held','offered','invited') THEN 'expired' ELSE status END,
         payment_status = CASE WHEN $2 THEN 'refunded' ELSE payment_status END, hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now()
       WHERE id = ANY($1)`, [bookings.map((b) => b.id), kind === 'paid'])
    await promoteWaitlist(t, session)
    await notifyBooker(t, bookings[0], kind === 'paid' ? 'booking.refunded' : 'booking.expired', ORDER_COPY.refundedTitle.replace('{title}', session.title),
      kind === 'paid' ? ORDER_COPY.refundedBody : ORDER_COPY.spotsGoneBody, `order.refunded:${payments[0].id}`)
    return effects
  }
  if (kind === 'paid') {
    for (const p of payments) await t.query(`UPDATE bookings SET fee_share_cents = $2 WHERE id = $1`, [p.bookingId, p.processingFeeCents])
  }
  for (const p of payments) addEffects(effects, await onBookingPaid(t, p, kind, true))
  const done = await Promise.all(bookings.map((b) => getBooking(t, b.id)))
  if (done.every((b) => b?.status === 'confirmed')) await tellBooked(t, session, done as Booking[])
  return effects
}

export async function tellBooked(t: Db, session: SessionView, bookings: Booking[]): Promise<void> {
  await postConfirmUpdateOrSystem(t, bookings, session, 'family')
  const names = nameList(bookings.map((b) => firstName(b.playerName)))
  const payer = (await maybeOne<{ name: string }>(t, `SELECT display_name AS name FROM users WHERE id = $1`, [bookings[0].bookedByUserId]))?.name ?? ''
  await notifyBooker(t, bookings[0], 'booking.confirmed', ORDER_COPY.bookedTitle.replace('{title}', session.title),
    ORDER_COPY.bookedBody.replace('{players}', names).replace('{when}', `${when(session)}${session.locationName ? ` at ${session.locationName}` : ''}`), `order.booked:${bookings[0].orderId}`)
  await notifyProvider(t, session, 'booking.new', ORDER_COPY.coachBookedTitle.replace('{players}', names),
    ORDER_COPY.coachBookedBody.replace('{title}', session.title).replace('{when}', when(session)).replace('{payer}', payer), `order.booked.coach:${bookings[0].orderId}`)
}

const BALANCE_STATUSES: BookingStatus[] = ['confirmed', 'attended', 'late_cancelled', 'no_show']

async function onBalancePaid(t: Db, payment: Payment, booking: Booking, session: SessionView): Promise<Effects> {
  const effects = noEffects()
  if (booking.paymentStatus !== 'due' && booking.paymentStatus !== 'failed') {
    await requestRefund(t, payment.id, payment.amountCents, { withFee: true })
    effects.refunds.push(payment.id)
    await notifyBooker(t, booking, 'booking.refunded', `Refunded: ${session.title}`, 'This was already paid, so we refunded your payment in full.', `balance.refunded:${payment.id}`)
    return effects
  }
  const owedNow = (await maybeOne<{ cents: number }>(t, `SELECT COALESCE(balance_due_cents, price_cents) AS cents FROM bookings WHERE id = $1`, [booking.id]))!.cents
  if (payment.amountCents !== owedNow) {
    await requestRefund(t, payment.id, payment.amountCents, { withFee: true })
    effects.refunds.push(payment.id)
    await notifyBooker(t, booking, 'booking.refunded', `Refunded: ${session.title}`, BOOKING_COPY.amountChangedRefund.replace('{amount}', formatMoney(owedNow)), `balance.refunded:${payment.id}`)
    return effects
  }
  await t.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE booking_id = $1 AND id <> $2 AND status IN ('pending','failed')`, [booking.id, payment.id])
  await t.query(`UPDATE bookings SET payment_status = 'paid', updated_at = now() WHERE id = $1`, [booking.id])
  await reconcileBookingClaim(t, booking.id, { byCard: true })
  await notifyProvider(t, session, 'payment.received', `${booking.playerName} paid ${formatMoney(payment.amountCents)}`, `${session.title}, ${when(session)}.`, `payment.received:${payment.id}`)
  return effects
}

export async function onChargeResult(t: Db, payment: Payment, ok: boolean, message: string | null): Promise<void> {
  if (!payment.bookingId) return
  const booking = await getBooking(t, payment.bookingId, { forUpdate: true })
  if (!booking) return
  await t.query(`UPDATE bookings SET payment_status = $2, charge_failed_at = CASE WHEN $2 = 'failed' THEN now() ELSE charge_failed_at END, updated_at = now() WHERE id = $1`, [booking.id, ok ? 'paid' : 'failed'])
  await reconcileBookingClaim(t, booking.id, { byCard: true })
  if (ok && booking.cardTiming === 'day_before' && payment.purpose === 'booking') {
    const session = await requireSession(t, booking.sessionId)
    const { self, date } = await dayBeforeNames(t, booking, session)
    await notifyBooker(t, booking, 'payment.charged', INVITE_COPY.chargedTitle.replace('{title}', session.title),
      INVITE_COPY.chargedNotice.replace('{amount}', formatMoney(payment.amountCents + payment.processingFeeCents)).replace('{whose}', self ? 'your' : `${firstName(booking.playerName)}’s`).replace('{date}', date), `payment.charged:${payment.id}`)
  }
  if (!ok && booking.cardTiming === 'day_before') {
    const session = await requireSession(t, booking.sessionId)
    const { self, payer, date } = await dayBeforeNames(t, booking, session)
    await notifyBooker(t, booking, 'payment.failed', INVITE_COPY.declinedTitle.replace('{title}', session.title),
      INVITE_COPY.declinedFamily.replace('{whose}', self ? 'your' : `${firstName(booking.playerName)}’s`).replace('{when}', `${date} at ${formatTime(session.startsAt, session.timezone)}`).replace('{coach}', firstName(session.providerName)), `payment.failed:${payment.id}`)
    await notifyProvider(t, session, 'payment.failed', INVITE_COPY.declinedCoach.replace('{payer}', payer).replace('{kid}', firstName(booking.playerName)).replace('{date}', date), `${session.title} · ${formatMoney(payment.amountCents)}`)
  } else if (!ok) {
    const session = await requireSession(t, booking.sessionId)
    await notifyBooker(t, booking, 'payment.failed', `Payment didn’t go through: ${session.title}`,
      `${message ?? 'Your card was declined.'} Update your card from your booking so ${session.providerName} gets paid.`, `payment.failed:${payment.id}`)
    await notifyProvider(t, session, 'payment.failed', `A card was declined for a ${kindNoun(session.kind)}`, `${formatMoney(payment.amountCents)} for ${when(session)}. We’ve asked the player to update their card.`)
  }
}

export async function changeBookingMethod(t: Db, bookingId: string, method: 'venmo' | 'zelle' | 'cash'): Promise<{ booking: Booking; pages: string[] }> {
  const { session, booking } = await lockBooking(t, bookingId)
  if (!['confirmed', 'attended', 'no_show', 'late_cancelled'].includes(booking.status) || !['due', 'failed'].includes(booking.paymentStatus)) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
  if (!session.methods.includes(method)) throw fail.badRequest(`${firstName(session.providerName)} doesn’t take that way to pay.`, { reason: 'method_not_offered' })
  const pages = await cancelOpenCheckouts(t, { bookingId })
  await cancelOpenPayments(t, 'booking_id', bookingId)
  await t.query(`UPDATE bookings SET pay_method = $2, card_timing = NULL, payment_status = CASE WHEN payment_status = 'failed' THEN 'due' ELSE payment_status END, updated_at = now() WHERE id = $1`, [bookingId, method])
  return { booking: (await getBooking(t, bookingId))!, pages }
}
