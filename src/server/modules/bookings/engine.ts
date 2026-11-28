import { processingFeeCents, processingFeeSql } from '@/lib/fees'
import { collectionOf, type CardTiming, type PayMethod } from '@/lib/pay-methods'
import { formatMoney, KIND_LABELS } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { maybeOne, tx, type Db } from '../../db'
import { forEachIsolated } from '../../isolate'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import { creditBalance, lockUsableCredit, returnCredit, spendCredit } from '../packages/packages'
import { choosePayMethod, type PayChoice } from '../payments/payhow'
import { bookingPayment, createCheckoutPayment, createOffSessionPayment, defaultPaymentMethod, requestRefund, type Payment } from '../payments/core'
import { askBackText, claimCoachText, claimFor, claimPreviewText, CLEAR_CLAIM, PAID_WITH_CLAIMED_METHOD, sentClaimOf, type SentClaim } from '../payments/direct'
import { reconcileBookingClaim } from './owed'
import { HOSTED_EVENT_DAY_SQL, requireSession, type SessionView } from '../schedule/sessions'
import { assertJuniorBookable } from '../users/guardians'
import { getPlayer, type Player } from '../users/players'
import { addClient } from '../clients/clients'
import { checkEligibility } from './eligibility'
import { bookingPath } from './links'
import { addRefundDue } from '../payments/refunds-due'
import { OPEN_STATUSES, SEAT_SQL, SEAT_STATUSES, type BookingStatus } from './status'

type PaymentStatus = 'none' | 'due' | 'paid' | 'paid_external' | 'credit' | 'refunded' | 'waived' | 'failed' | 'disputed'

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
  CASE WHEN b.pay_method = 'card' THEN ${processingFeeSql('b.price_cents')} ELSE 0 END AS "processingFeeCents", b.payment_status AS "paymentStatus", b.package_purchase_id AS "packagePurchaseId",
  b.hold_expires_at AS "holdExpiresAt", b.offer_expires_at AS "offerExpiresAt", b.waitlisted_at AS "waitlistedAt", b.created_at AS "createdAt"`

export interface Effects { refunds: string[]; charges: string[] }
const noEffects = (): Effects => ({ refunds: [], charges: [] })
const addEffects = (into: Effects, more: Effects) => { into.refunds.push(...more.refunds); into.charges.push(...more.charges); return into }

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
  await t.query(`SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE`, [sessionId])
  return requireSession(t, sessionId)
}

async function lockBooking(t: Db, bookingId: string, providerId?: string): Promise<{ session: SessionView; booking: Booking }> {
  const current = await requireBooking(t, bookingId)
  if (providerId && current.providerId !== providerId) throw fail.notFound('Booking')
  const session = await lockSession(t, current.sessionId)
  return { session, booking: await requireBooking(t, bookingId, { forUpdate: true }) }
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

export async function hasBookedOverlap(t: Db, providerId: string, startsAt: Date, endsAt: Date, excludeSessionId: string): Promise<boolean> {
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [providerId])
  return Boolean(await maybeOne(t,
    `SELECT 1 FROM sessions s JOIN bookings b ON b.session_id = s.id AND b.status IN ${SEAT_SQL}
     WHERE s.provider_id = $1 AND s.id <> $2 AND s.status = 'scheduled' AND s.starts_at < $4 AND s.ends_at > $3
     UNION ALL ${HOSTED_EVENT_DAY_SQL('$1', '$3', '$4')}
     LIMIT 1`,
    [providerId, excludeSessionId, startsAt, endsAt]))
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

async function notifyProvider(t: Db, session: SessionView, kind: string, title: string, body: string, dedupe?: string) {
  await enqueue(t, { userId: session.providerUserId, kind, title, body, link: `/sessions/${session.id}`, dedupeKey: dedupe ?? null })
}

function offerExpiry(session: SessionView, now = Date.now()): Date {
  const latest = new Date(session.startsAt).getTime() - 3_600_000
  return new Date(Math.max(now + HOLD_MS, Math.min(now + OFFER_MS, latest)))
}

const INVITE_CONFIRM_BEFORE_MS = 24 * 3_600_000
const INVITE_REMINDER_BEFORE_MS = 48 * 3_600_000

function inviteExpiry(session: SessionView, now = Date.now()): Date {
  const start = new Date(session.startsAt).getTime()
  const dayBefore = start - INVITE_CONFIRM_BEFORE_MS
  return new Date(dayBefore >= now + HOLD_MS ? dayBefore : Math.max(now + HOLD_MS, start - 2 * 3_600_000))
}

export async function remindUnconfirmedInvites(db: Db, now = new Date()): Promise<number> {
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

async function decideAllocation(t: Db, session: SessionView, choice: PayChoice, payerUserId: string, useCredit: boolean, holdStatus: 'held' | 'offered' | 'invited'): Promise<Allocation> {
  const confirmed = (paymentStatus: PaymentStatus, packagePurchaseId: string | null = null): Allocation =>
    ({ status: 'confirmed', paymentStatus, packagePurchaseId, expiresAt: null, checkout: null })
  if (session.priceCents <= 0) return confirmed('none')
  if (session.acceptsCredits && useCredit) {
    const credit = await lockUsableCredit(t, payerUserId, session.providerId, session.kind)
    if (credit) {
      await spendCredit(t, credit)
      return confirmed('credit', credit)
    }
  }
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
const payable = (session: SessionView) => ({ priceCents: session.priceCents, methods: session.methods, cardTiming: session.cardTiming, takesCards: session.takesCards })

async function applyAllocation(t: Db, bookingId: string, session: SessionView, bookedByUserId: string, a: Allocation): Promise<string | null> {
  await t.query(
    `UPDATE bookings SET status = $2, payment_status = $3, package_purchase_id = $4,
       hold_expires_at = CASE WHEN $2 = 'held' THEN $5::timestamptz END,
       offer_expires_at = CASE WHEN $2 IN ('offered','invited') THEN $5::timestamptz END, updated_at = now()
     WHERE id = $1`, [bookingId, a.status, a.paymentStatus, a.packagePurchaseId, a.expiresAt])
  if (a.paymentStatus === 'credit' || a.paymentStatus === 'none') await setChoice(t, bookingId, { payMethod: null, cardTiming: null })
  if (!a.checkout || a.status !== 'held') return null
  return createCheckoutPayment(t, {
    providerId: session.providerId, payerUserId: bookedByUserId, purpose: a.checkout,
    amountCents: a.checkout === 'booking' ? session.priceCents : 0, bookingId,
  })
}

function outcomeMessage(status: BookingStatus, session: SessionView, checkout: string | null, choice: PayChoice): string {
  switch (status) {
    case 'confirmed': return `You’re booked for ${session.title}.`
    case 'waitlisted': return 'The session is full, so you’re on the waitlist. We’ll let you know the moment a spot opens.'
    case 'requested': return `Request sent. ${session.providerName} will confirm your spot.`
    case 'invited': return 'Added. The player will be asked to confirm.'
    default: return checkout === null ? 'Saved.' : collectionOf(choice) === 'card_now' ? 'Complete payment to confirm your spot.' : 'Save a card to confirm. You’ll be charged after the session.'
  }
}

export interface PlaceResult { booking: Booking; paymentId: string | null; message: string }

export async function placeBooking(t: Db, input: {
  session: SessionView; player: Player; bookedByUserId: string; useCredit: boolean; byProvider?: boolean; method?: PayMethod | null
}): Promise<PlaceResult> {
  const { session, player, bookedByUserId } = input
  const existing = await maybeOne<Booking>(t,
    `SELECT ${BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.player_id = $2 AND b.status = ANY($3)`,
    [session.id, player.id, OPEN_STATUSES])
  if (existing) {
    const pending = await maybeOne<{ id: string }>(t, `SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'`, [existing.id])
    return { booking: existing, paymentId: pending?.id ?? null, message: outcomeMessage(existing.status, session, pending?.id ?? null, choiceOf(existing)) }
  }
  if (session.status !== 'scheduled') throw fail.conflict('This session was cancelled.')
  if (session.offeringStatus !== 'active') throw fail.conflict('This session is no longer offered.')
  if (new Date(session.startsAt).getTime() <= Date.now()) throw fail.conflict('This session has already started.')
  await assertJuniorBookable(t, player)

  const genders = await seatGenders(t, session.id)
  const eligibility = checkEligibility(session, player, genders.filter((g) => g === player.gender).length)
  if (!eligibility.ok) throw fail.forbidden(eligibility.reason)

  const id = newId('bkg')
  await t.query(
    `INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'requested', $8)`,
    [id, session.id, session.offeringId, session.providerId, player.id, player.displayName, bookedByUserId, session.priceCents])
  if (!input.byProvider) await addClient(t, session.providerId, player.id, 'booking')

  let paymentId: string | null = null
  if (eligibility.needsApproval && !input.byProvider) {
    await setChoice(t, id, choosePayMethod(payable(session), input.method))
    await notifyProvider(t, session, 'booking.requested', `${player.displayName} asked to join`, `${session.title}, ${when(session)}. ${eligibility.reason}`)
  } else if (genders.length >= session.capacity) {
    if (input.byProvider) throw fail.conflict('This session is full. Raise its capacity first.')
    await setChoice(t, id, choosePayMethod(payable(session), input.method))
    await t.query(`UPDATE bookings SET status = 'waitlisted', waitlisted_at = clock_timestamp() WHERE id = $1`, [id])
  } else {
    if (await oneOnOneClash(t, session)) throw fail.conflict('That time was just taken. Pick another slot.')
    let allocation: Allocation
    if (input.byProvider) {
      allocation = { status: 'invited', paymentStatus: session.priceCents <= 0 ? 'none' : 'due', packagePurchaseId: null, expiresAt: inviteExpiry(session), checkout: null }
    } else {
      const creditInstead = session.acceptsCredits && input.useCredit && (await creditBalance(t, bookedByUserId, session.providerId, session.kind)) > 0
      const choice = choosePayMethod(payable(session), input.method, creditInstead)
      await setChoice(t, id, choice)
      allocation = await decideAllocation(t, session, choice, bookedByUserId, input.useCredit, 'held')
    }
    paymentId = await applyAllocation(t, id, session, bookedByUserId, allocation)
    if (allocation.status === 'confirmed') {
      const by = input.byProvider ? `${session.providerName} booked ${player.displayName}` : `You’re booked`
      await notifyBooker(t, { id, bookedByUserId }, 'booking.confirmed', `${by}: ${session.title}`, `${when(session)}${session.locationName ? ` at ${session.locationName}` : ''}.`)
      if (!input.byProvider) await notifyProvider(t, session, 'booking.new', `${player.displayName} booked`, `${session.title}, ${when(session)}.`)
    } else if (allocation.status === 'invited') {
      await notifyBooker(t, { id, bookedByUserId }, 'booking.invited', `${session.providerName} added ${player.displayName} to ${session.title}`,
        `${when(session)}${session.priceCents <= 0 ? '' : `, ${formatMoney(session.priceCents)}`}. Confirm to keep your spot.`)
    }
  }
  const booking = (await getBooking(t, id))!
  return { booking, paymentId, message: outcomeMessage(booking.status, session, paymentId, choiceOf(booking)) }
}

export async function promoteWaitlist(t: Db, session: SessionView): Promise<void> {
  if (session.status !== 'scheduled' || new Date(session.startsAt).getTime() <= Date.now()) return
  if (await oneOnOneClash(t, session)) return
  const waiting = await t.query<Booking>(
    `SELECT ${BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.status = 'waitlisted' ORDER BY b.waitlisted_at, b.created_at FOR UPDATE`, [session.id])
  for (const candidate of waiting) {
    const genders = await seatGenders(t, session.id)
    if (genders.length >= session.capacity) return
    const player = candidate.playerId ? await getPlayer(t, candidate.playerId) : null
    if (!player || !checkEligibility(session, player, genders.filter((g) => g === player.gender).length).ok) continue
    const allocation = await decideAllocation(t, session, choiceOf(candidate), candidate.bookedByUserId, true, 'offered')
    await applyAllocation(t, candidate.id, session, candidate.bookedByUserId, allocation)
    if (allocation.status === 'confirmed') {
      await notifyBooker(t, candidate, 'waitlist.confirmed', `A spot opened: you’re in ${session.title}`, `${when(session)}.`)
    } else {
      await notifyBooker(t, candidate, 'waitlist.offered', `A spot opened in ${session.title}`,
        `${when(session)}. Claim it by ${formatDateTime(allocation.expiresAt!, session.timezone)}.`)
    }
  }
}

export interface CancellationTerms {
  late: boolean
  newStatus: 'cancelled' | 'late_cancelled'
  refundCents: number
  returnCredit: boolean
  feeCents: number
  outsideBackCents: number
  claimBackCents: number
  summary: string
}

const pct = (cents: number, percent: number) => Math.round((cents * percent) / 100)

function cardFeeText(cents: number): string {
  return `${formatMoney(cents)} (+ ${formatMoney(processingFeeCents(cents))} processing fee)`
}

export function cancellationTerms(booking: Booking, session: SessionView, opts: { byProvider: boolean; waiveFee?: boolean; claim?: SentClaim | null }, now = Date.now()): CancellationTerms {
  const base = baseCancellationTerms(booking, session, opts, now)
  const claim = opts.claim ?? null
  if (!claim) return base
  const keepPct = base.late && !opts.waiveFee ? session.lateCancelFeePct : 0
  const back = claim.amountCents - pct(claim.amountCents, keepPct)
  return { ...base, claimBackCents: back, summary: claimPreviewText(session.providerName, claim, back) }
}

function baseCancellationTerms(booking: Booking, session: SessionView, opts: { byProvider: boolean; waiveFee?: boolean }, now: number): CancellationTerms {
  const late = !opts.byProvider && booking.status === 'confirmed'
    && new Date(session.startsAt).getTime() - now < session.cancelWindowHours * 3_600_000
  const feePct = late && !opts.waiveFee ? session.lateCancelFeePct : 0
  const fee = pct(booking.priceCents, feePct)
  const base = { late, newStatus: late ? 'late_cancelled' as const : 'cancelled' as const, outsideBackCents: 0, claimBackCents: 0 }
  switch (booking.paymentStatus) {
    case 'paid': {
      const cardFee = processingFeeCents(booking.priceCents)
      if (opts.byProvider) return { ...base, refundCents: booking.priceCents, returnCredit: false, feeCents: 0, summary: `Full refund of ${formatMoney(booking.priceCents + cardFee)}.` }
      const keptFee = cardFee ? ` The ${formatMoney(cardFee)} processing fee isn’t refunded.` : ''
      return { ...base, refundCents: booking.priceCents - fee, returnCredit: false, feeCents: 0,
        summary: fee ? `Late cancellation: ${formatMoney(booking.priceCents - fee)} back (${feePct}% fee).${keptFee}` : `Full refund: ${formatMoney(booking.priceCents + cardFee)} back to your card.` }
    }
    case 'credit':
      return { ...base, refundCents: 0, returnCredit: feePct === 0, feeCents: 0,
        summary: feePct ? 'Late cancellation: the package credit is used.' : 'Your package credit is returned.' }
    case 'due':
      return { ...base, refundCents: 0, returnCredit: false, feeCents: collectionOf(booking) === 'card_after' ? fee : 0,
        summary: fee ? (collectionOf(booking) === 'card_after' ? `Late cancellation fee: ${cardFeeText(fee)}.` : `Late cancellation: ${session.providerName} may ask for ${formatMoney(fee)}.`) : 'No charge.' }
    case 'paid_external': {
      const back = booking.priceCents - fee
      const ask = `ask ${session.providerName} for your ${formatMoney(back)} back.`
      return { ...base, refundCents: 0, returnCredit: false, feeCents: 0, outsideBackCents: back,
        summary: back <= 0 ? 'Late cancellation: no refund.' : fee ? `Late cancellation (${feePct}% fee): ${ask}` : `Full refund: ${ask}` }
    }
    default:
      return { ...base, refundCents: 0, returnCredit: false, feeCents: 0, summary: 'No charge.' }
  }
}

async function cancelPendingCheckouts(t: Db, bookingId: string) {
  await t.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'`, [bookingId])
}

async function chargeLater(t: Db, booking: Booking, session: SessionView, purpose: 'booking' | 'late_cancel_fee' | 'no_show_fee', amountCents: number, effects: Effects): Promise<PaymentStatus> {
  const outcome = await createOffSessionPayment(t, { providerId: booking.providerId, payerUserId: booking.bookedByUserId, purpose, amountCents, bookingId: booking.id })
  await t.query(`UPDATE bookings SET balance_due_cents = $2 WHERE id = $1`, [booking.id, amountCents])
  if ('blocked' in outcome) {
    await notifyBooker(t, booking, 'payment.card_needed', `Add a card for ${session.title}`, `${cardFeeText(amountCents)} is due to ${session.providerName}. Add a card from your booking.`)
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

async function settleEnd(t: Db, booking: Booking, session: SessionView, terms: Pick<CancellationTerms, 'refundCents' | 'returnCredit' | 'feeCents'>, feePurpose: 'late_cancel_fee' | 'no_show_fee', byCoach: boolean): Promise<{ effects: Effects; paymentStatus: PaymentStatus }> {
  const effects = noEffects()
  let paymentStatus = booking.paymentStatus
  if (booking.paymentStatus === 'paid' && terms.refundCents > 0) {
    const payment = await bookingPayment(t, booking.id)
    if (payment) {
      await requestRefund(t, payment.id, terms.refundCents, { withFee: byCoach || terms.refundCents >= booking.priceCents })
      effects.refunds.push(payment.id)
    }
    if (terms.refundCents >= booking.priceCents) paymentStatus = 'refunded'
  }
  if (booking.paymentStatus === 'credit' && booking.packagePurchaseId && terms.returnCredit) {
    await returnCredit(t, booking.packagePurchaseId)
    paymentStatus = 'refunded'
  }
  if (booking.paymentStatus === 'due') {
    paymentStatus = 'none'
    if (terms.feeCents > 0) paymentStatus = await chargeLater(t, booking, session, feePurpose, terms.feeCents, effects)
  }
  await cancelPendingCheckouts(t, booking.id)
  return { effects, paymentStatus }
}

async function owesBack(t: Db, booking: Pick<Booking, 'id' | 'providerId' | 'payMethod'>, claim: SentClaim | null, cents: number, reason: string): Promise<void> {
  const method = claim?.method ?? (booking.payMethod === 'venmo' || booking.payMethod === 'zelle' ? booking.payMethod : 'cash')
  await addRefundDue(t, { providerId: booking.providerId, target: { bookingId: booking.id }, cents, method, reason, fromClaim: Boolean(claim) })
}

export async function cancelBooking(t: Db, bookingId: string, opts: { byProvider: boolean; waiveFee?: boolean }): Promise<{ booking: Booking; terms: CancellationTerms; effects: Effects }> {
  const { session, booking } = await lockBooking(t, bookingId)
  if (!OPEN_STATUSES.includes(booking.status)) throw fail.conflict('This booking is already closed.')
  if (new Date(session.startsAt).getTime() <= Date.now()) {
    if (opts.byProvider) throw fail.conflict('This session has started, so players can’t be removed. Mark attendance instead.', { reason: 'session_started' })
    throw fail.conflict('This session has started; ask the coach to update it.')
  }
  const claim = sentClaimOf((await claimFor(t, 'bookings', booking.id))!)
  const terms = cancellationTerms(booking, session, { ...opts, claim })
  const { effects, paymentStatus } = await settleEnd(t, booking, session, terms, 'late_cancel_fee', opts.byProvider)
  await closeBooking(t, booking.id, terms.newStatus, paymentStatus)
  const claimBack = terms.claimBackCents
  const playerBack = claim ? askBackText(session.providerName, claimBack) : ''
  const coachBack = claim ? claimCoachText(booking.playerName, claim, claimBack) : terms.outsideBackCents ? ` Give ${booking.playerName} ${formatMoney(terms.outsideBackCents)} back; they paid you outside the app.` : ''
  const keptSome = claim ? claimBack < claim.amountCents : terms.outsideBackCents < booking.priceCents
  await owesBack(t, booking, claim, claim ? claimBack : terms.outsideBackCents, opts.byProvider ? 'Removed by coach' : terms.late ? (keptSome ? 'Late cancel (fee kept)' : 'Late cancel') : 'Cancelled')
  if (opts.byProvider) {
    await notifyBooker(t, booking, 'booking.removed', `${session.providerName} removed ${booking.playerName} from ${session.title}`, `${when(session)}. ${claim ? playerBack.trim() : terms.summary}`)
    if (coachBack) await notifyProvider(t, session, 'payment.refund_directly', `Refund ${booking.playerName} directly`, `${session.title}, ${when(session)}.${coachBack}`, `payment.refund_directly:${booking.id}`)
  } else {
    await notifyBooker(t, booking, 'booking.cancelled', `Cancelled: ${session.title}`, `${when(session)}. ${claim ? (playerBack.trim() || terms.summary) : terms.summary}`)
    await notifyProvider(t, session, 'booking.cancelled', `${booking.playerName} cancelled`, `${session.title}, ${when(session)}.${terms.late ? ' Late cancellation.' : ''}${coachBack}`)
  }
  if (SEAT_STATUSES.includes(booking.status)) await promoteWaitlist(t, session)
  return { booking: (await getBooking(t, booking.id))!, terms, effects }
}

export async function cancelSession(t: Db, providerId: string, sessionId: string, reason: string | null): Promise<{ notified: number; effects: Effects }> {
  const session = await lockSession(t, sessionId)
  if (session.providerId !== providerId) throw fail.notFound('Session')
  if (session.status !== 'scheduled') throw fail.conflict('This session is not scheduled.')
  if (new Date(session.endsAt).getTime() <= Date.now()) throw fail.conflict('This session has ended, so it can’t be cancelled.', { reason: 'session_ended' })
  const effects = noEffects()
  const open = await t.query<Booking>(`SELECT ${BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.status = ANY($2) FOR UPDATE`, [sessionId, OPEN_STATUSES])
  for (const booking of open) {
    const claim = sentClaimOf((await claimFor(t, 'bookings', booking.id))!)
    const settled = await settleEnd(t, booking, session, { refundCents: booking.priceCents, returnCredit: true, feeCents: 0 }, 'late_cancel_fee', true)
    addEffects(effects, settled.effects)
    await closeBooking(t, booking.id, 'cancelled', settled.paymentStatus)
    const outside = booking.paymentStatus === 'paid_external' ? booking.priceCents : claim?.amountCents ?? 0
    const money = booking.paymentStatus === 'paid' ? ' You’ll get a full refund.' : booking.paymentStatus === 'credit' ? ' Your package credit is returned.' : askBackText(session.providerName, outside)
    await notifyBooker(t, booking, 'session.cancelled', `Cancelled: ${session.title}, ${when(session)}`, `${reason ? `${reason}. ` : ''}${session.providerName} cancelled this session.${money}`, `session.cancelled:${booking.id}`)
    await owesBack(t, booking, claim, outside, 'Session cancelled')
    if (outside > 0) {
      const why = claim ? claimCoachText(booking.playerName, claim, claim.amountCents) : ` Give ${booking.playerName} ${formatMoney(outside)} back; they paid you outside the app.`
      await notifyProvider(t, session, 'payment.refund_directly', `Refund ${booking.playerName} directly`, `${session.title}, ${when(session)}.${why}`, `payment.refund_directly:${booking.id}`)
    }
  }
  await t.query(`UPDATE sessions SET status = 'cancelled', cancel_reason = $2, updated_at = now() WHERE id = $1`, [sessionId, reason])
  return { notified: open.length, effects }
}

export async function notifySessionMoved(t: Db, session: SessionView): Promise<number> {
  const open = await t.query<Booking>(`SELECT ${BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.status = ANY($2)`, [session.id, OPEN_STATUSES])
  for (const booking of open) {
    await notifyBooker(t, booking, 'session.moved', `${session.title} moved`, `Now ${when(session)}${session.locationName ? ` at ${session.locationName}` : ''}. Can’t make it? Cancel free from your booking.`)
  }
  return open.length
}

export async function approveRequest(t: Db, providerId: string, bookingId: string): Promise<Booking> {
  const { session, booking } = await lockBooking(t, bookingId, providerId)
  if (booking.status !== 'requested') throw fail.conflict('This request was already handled.')
  if (await oneOnOneClash(t, session)) throw fail.conflict('You already have a booked session at that time.')
  if ((await seatGenders(t, session.id)).length >= session.capacity) {
    await t.query(`UPDATE bookings SET status = 'waitlisted', waitlisted_at = clock_timestamp(), updated_at = now() WHERE id = $1`, [booking.id])
    await notifyBooker(t, booking, 'booking.approved', `Approved for ${session.title}`, `${when(session)}. It’s full right now, so you’re first in line on the waitlist.`)
  } else {
    const allocation = await decideAllocation(t, session, choiceOf(booking), booking.bookedByUserId, true, 'offered')
    await applyAllocation(t, booking.id, session, booking.bookedByUserId, allocation)
    await notifyBooker(t, booking, 'booking.approved', `Approved for ${session.title}`,
      allocation.status === 'confirmed' ? `${when(session)}. You’re booked.` : `${when(session)}. Confirm by ${formatDateTime(allocation.expiresAt!, session.timezone)}.`)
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

export async function acceptInvite(t: Db, bookingId: string, method?: PayMethod | null): Promise<{ booking: Booking; needsPayment: boolean }> {
  const { session, booking } = await lockBooking(t, bookingId)
  if (booking.status !== 'invited') throw fail.conflict('This invite was already answered.')
  const creditInstead = session.acceptsCredits && (await creditBalance(t, booking.bookedByUserId, session.providerId, session.kind)) > 0
  const choice = choosePayMethod(payable(session), method ?? booking.payMethod, creditInstead)
  await setChoice(t, booking.id, choice)
  const allocation = await decideAllocation(t, session, choice, booking.bookedByUserId, true, 'invited')
  await applyAllocation(t, booking.id, session, booking.bookedByUserId,
    allocation.status === 'invited' ? { ...allocation, expiresAt: booking.offerExpiresAt ?? inviteExpiry(session) } : allocation)
  if (allocation.status === 'confirmed') {
    await notifyProvider(t, session, 'booking.new', `${booking.playerName} confirmed`, `${session.title}, ${when(session)}.`)
  }
  return { booking: (await getBooking(t, booking.id))!, needsPayment: allocation.status !== 'confirmed' }
}

export async function declineInvite(t: Db, bookingId: string): Promise<Booking> {
  const { session, booking } = await lockBooking(t, bookingId)
  if (booking.status !== 'invited') throw fail.conflict('This invite was already answered.')
  await cancelPendingCheckouts(t, booking.id)
  await t.query(`UPDATE bookings SET status = 'declined', offer_expires_at = NULL, updated_at = now() WHERE id = $1`, [booking.id])
  await notifyProvider(t, session, 'booking.declined', `${booking.playerName} can’t make it`, `${session.title}, ${when(session)}.`)
  await promoteWaitlist(t, session)
  return (await getBooking(t, booking.id))!
}

export async function markAttendance(t: Db, providerId: string, bookingId: string, outcome: 'attended' | 'no_show', waiveFee = false): Promise<{ booking: Booking; effects: Effects }> {
  const booking = await lockOwnBooking(t, providerId, bookingId)
  const session = await requireSession(t, booking.sessionId)
  if (new Date(session.startsAt).getTime() > Date.now()) throw fail.conflict('Mark attendance once the session starts.')
  if (!['confirmed', 'attended', 'no_show'].includes(booking.status)) throw fail.conflict('Only booked players can be marked.')
  if (booking.status === outcome) return { booking, effects: noEffects() }
  if (booking.status !== 'confirmed' && (booking.payMethod === 'card' || ['credit', 'paid_external', 'waived'].includes(booking.paymentStatus))) {
    throw fail.conflict('Attendance is final once payment is settled. Use Waive fee if needed.')
  }
  const effects = noEffects()
  let paymentStatus = booking.paymentStatus
  const claim = booking.paymentStatus === 'due' ? sentClaimOf((await claimFor(t, 'bookings', booking.id))!) : null
  const keptFee = waiveFee ? 0 : pct(booking.priceCents, session.noShowFeePct)
  const claimBack = claim && outcome === 'no_show' ? Math.max(0, claim.amountCents - keptFee) : 0
  const paidOutside = !claim && outcome === 'no_show' && booking.paymentStatus === 'paid_external'
  const outsideBack = paidOutside ? Math.max(0, booking.priceCents - keptFee) : 0
  if (claim && outcome === 'no_show') {
    await cancelPendingCheckouts(t, booking.id)
    paymentStatus = keptFee > 0 ? 'paid_external' : 'waived'
    await t.query(`UPDATE bookings SET ${PAID_WITH_CLAIMED_METHOD}, balance_due_cents = $2, paid_external_at = CASE WHEN $2::int > 0 THEN now() END WHERE id = $1`, [booking.id, keptFee])
  } else if (booking.paymentStatus === 'due' && collectionOf(booking) === 'card_after') {
    const amount = outcome === 'attended' ? booking.priceCents : waiveFee ? 0 : pct(booking.priceCents, session.noShowFeePct)
    paymentStatus = amount > 0 ? await chargeLater(t, booking, session, outcome === 'attended' ? 'booking' : 'no_show_fee', amount, effects) : 'waived'
  } else if (paidOutside) {
    await t.query(`UPDATE bookings SET balance_due_cents = $2 WHERE id = $1`, [booking.id, keptFee])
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
    await owesBack(t, booking, claim, claimBack, keptFee > 0 ? 'No-show (fee kept)' : 'No-show')
    const feeLine = keptFee ? `No-show fee: ${formatMoney(keptFee)}, kept from what you sent.` : 'No fee this time.'
    await notifyBooker(t, booking, 'booking.no_show', `Missed: ${session.title}`, `${when(session)}. ${feeLine}${askBackText(session.providerName, claimBack)}`)
    await notifyProvider(t, session, 'payment.refund_directly', claimBack ? `Refund ${booking.playerName} directly` : `${booking.playerName} said they paid you`,
      `${session.title}, ${when(session)}. No-show.${claimCoachText(booking.playerName, claim, claimBack)}`, `payment.refund_directly:${booking.id}`)
  } else if (paidOutside) {
    await owesBack(t, booking, null, outsideBack, keptFee > 0 ? 'No-show (fee kept)' : 'No-show')
    const feeLine = keptFee ? `No-show fee: ${formatMoney(keptFee)}, kept from what you paid.` : 'No fee this time.'
    await notifyBooker(t, booking, 'booking.no_show', `Missed: ${session.title}`, `${when(session)}. ${feeLine}${askBackText(session.providerName, outsideBack)}`)
    if (outsideBack) {
      await notifyProvider(t, session, 'payment.refund_directly', `Refund ${booking.playerName} directly`,
        `${session.title}, ${when(session)}. No-show. ${booking.playerName} paid you ${formatMoney(booking.priceCents)} outside the app; refund them ${formatMoney(outsideBack)} directly.`, `payment.refund_directly:${booking.id}`)
    }
  } else if (outcome === 'no_show') {
    const feeCents = pct(booking.priceCents, session.noShowFeePct)
    const chargedByCard = booking.paymentStatus === 'due' && collectionOf(booking) === 'card_after'
    const feeLine = waiveFee || !feeCents ? 'No fee this time.' : chargedByCard ? `No-show fee: ${cardFeeText(feeCents)}.` : `No-show fee: ${formatMoney(feeCents)} (${session.noShowFeePct}% of the price).`
    await notifyBooker(t, booking, 'booking.no_show', `Missed: ${session.title}`, `${when(session)}. ${feeLine}`)
  }
  return { booking: (await getBooking(t, bookingId))!, effects }
}

export async function waiveFee(t: Db, providerId: string, bookingId: string): Promise<Booking> {
  const booking = await lockOwnBooking(t, providerId, bookingId)
  if (!BALANCE_STATUSES.includes(booking.status)) throw fail.conflict('Nothing is owed on this booking.', { reason: 'nothing_owed' })
  await t.query(
    `UPDATE payments SET status = 'canceled', updated_at = now()
     WHERE booking_id = $1 AND purpose IN ('late_cancel_fee','no_show_fee') AND status IN ('pending','failed')`, [bookingId])
  if (booking.paymentStatus === 'due' || booking.paymentStatus === 'failed') {
    await t.query(`UPDATE bookings SET payment_status = 'waived', ${CLEAR_CLAIM}, updated_at = now() WHERE id = $1`, [bookingId])
  }
  return (await getBooking(t, bookingId))!
}

export async function markPaidExternally(t: Db, providerId: string, bookingId: string): Promise<Booking> {
  const booking = await lockOwnBooking(t, providerId, bookingId)
  if ((booking.paymentStatus !== 'due' && booking.paymentStatus !== 'failed') || !BALANCE_STATUSES.includes(booking.status)) throw fail.conflict('Nothing is owed on this booking.', { reason: 'nothing_owed' })
  await t.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE booking_id = $1 AND status IN ('pending','failed')`, [bookingId])
  await t.query(`UPDATE bookings SET payment_status = 'paid_external', paid_external_at = now(), ${PAID_WITH_CLAIMED_METHOD}, ${CLEAR_CLAIM}, updated_at = now() WHERE id = $1`, [bookingId])
  return (await getBooking(t, bookingId))!
}

export async function expireHolds(db: Db): Promise<number> {
  const expired = await db.query<{ id: string; sessionId: string; status: string }>(
    `SELECT id, session_id AS "sessionId", status FROM bookings
     WHERE (status = 'held' AND hold_expires_at < now()) OR (status IN ('offered','invited') AND offer_expires_at < now()) LIMIT 500`)
  const statusBefore = new Map(expired.map((r) => [r.id, r.status]))
  await forEachIsolated(expired, 'bookings.expire_failed', (row) => row.id, (row) =>
    tx(async (t) => {
      const session = await lockSession(t, row.sessionId)
      const updated = await t.query<Booking>(
        `UPDATE bookings b SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now()
         WHERE b.id = $1 AND ((b.status = 'held' AND b.hold_expires_at < now()) OR (b.status IN ('offered','invited') AND b.offer_expires_at < now()))
         RETURNING ${BOOKING_COLUMNS}`, [row.id])
      if (!updated[0]) return
      await cancelPendingCheckouts(t, row.id)
      await notifyBooker(t, updated[0], 'booking.expired', `Spot released: ${session.title}`, 'The time to confirm ran out, so the spot went to the next player. Book again any time.')
      if (statusBefore.get(row.id) === 'invited') {
        const date = formatDateTime(session.startsAt, session.timezone, { hour: undefined, minute: undefined })
        await notifyProvider(t, session, 'booking.unconfirmed', `${updated[0].playerName} didn’t confirm`,
          `${updated[0].playerName} didn’t confirm ${session.title} on ${date}, so the spot is open again.`, `booking.unconfirmed:${row.id}`)
      }
      await promoteWaitlist(t, session)
    }))
  return expired.length
}

export async function completeSessions(db: Db): Promise<Effects> {
  const effects = noEffects()
  const due = await db.query<{ id: string; providerId: string }>(
    `SELECT id, provider_id AS "providerId" FROM sessions WHERE status = 'scheduled' AND ends_at < now() - interval '2 hours'
     ORDER BY ends_at LIMIT 200`)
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

export async function onBookingPaid(t: Db, payment: Payment, kind: 'paid' | 'card_saved'): Promise<Effects> {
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
    && session.status === 'scheduled' && new Date(session.startsAt).getTime() > Date.now() && !(await oneOnOneClash(t, session)))
  if (canTakeSeat) {
    await t.query(`UPDATE bookings SET status = 'confirmed', payment_status = $2, hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1`, [booking.id, paymentStatus])
    await notifyBooker(t, booking, 'booking.confirmed', `You’re booked: ${session.title}`, `${when(session)}${session.locationName ? ` at ${session.locationName}` : ''}.`, `booking.confirmed:${booking.id}`)
    await notifyProvider(t, session, 'booking.new', `${booking.playerName} booked`, `${session.title}, ${when(session)}.`, `booking.new:${booking.id}`)
  } else if (kind === 'paid' && booking.status !== 'confirmed') {
    await requestRefund(t, payment.id, payment.amountCents, { withFee: true })
    effects.refunds.push(payment.id)
    await t.query(`UPDATE bookings SET payment_status = 'refunded', updated_at = now() WHERE id = $1`, [booking.id])
    await notifyBooker(t, booking, 'booking.refunded', `Refunded: ${session.title}`, 'The spot was taken before your payment finished, so we refunded you in full.')
  }
  await reconcileBookingClaim(t, booking.id, { byCard: true })
  return effects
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
  await t.query(`UPDATE bookings SET payment_status = $2, updated_at = now() WHERE id = $1`, [booking.id, ok ? 'paid' : 'failed'])
  await reconcileBookingClaim(t, booking.id, { byCard: true })
  if (!ok) {
    const session = await requireSession(t, booking.sessionId)
    await notifyBooker(t, booking, 'payment.failed', `Payment didn’t go through: ${session.title}`,
      `${message ?? 'Your card was declined.'} Update your card from your booking so ${session.providerName} gets paid.`, `payment.failed:${payment.id}`)
    await notifyProvider(t, session, 'payment.failed', `Payment failed for a ${KIND_LABELS[session.kind].toLowerCase()}`, `${formatMoney(payment.amountCents)} for ${when(session)}. We’ve asked the player to update their card.`)
  }
}
