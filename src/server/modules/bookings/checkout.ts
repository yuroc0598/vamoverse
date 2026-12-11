import { datesList, formatDateTime } from '@/lib/time'
import { cardWithFee, CLAIMS_COPY, INVITE_COPY, windowText } from '@/lib/format'
import { processingFeeCents, cardFeeNow } from '@/lib/fees'
import { collectionOf } from '@/lib/pay-methods'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { businessNow } from '../../business-clock'
import { createCheckoutPayment, openCheckout } from '../payments/core'
import { orderHasOpenClaim, orderIsPayLater } from '../payments/orders'
import { lockBookingOrder } from './orders'
import { requireSession } from '../schedule/sessions'
import { assertNotStarted, lockSession, requireBooking, type Booking } from './engine'
import { bookingPath } from './links'
import { returnUrl } from '../../return-url'
import { getOwed } from './owed'
import { sentClaimOf } from '../payments/direct'
import { isPerLesson } from './payment-scope'
import { repeatCardBookings, repeatCardCheckout } from './repeat-card'

const MIN_CHECKOUT_MS = 31 * 60_000
const MAX_CHECKOUT_MS = 23 * 3_600_000

export async function bookingCheckoutUrl(db: Db, bookingId: string): Promise<string> {
  let booking: Booking = await requireBooking(db, bookingId)
  if (!['held', 'offered', 'invited'].includes(booking.status) || booking.paymentStatus !== 'due') {
    throw fail.conflict(booking.status === 'confirmed' ? 'This booking is already confirmed.' : 'This booking can no longer be paid.')
  }
  let session = await requireSession(db, booking.sessionId)
  assertNotStarted(session)
  const repeat = isPerLesson(session) && booking.status === 'held' && booking.cardTiming === 'day_before' ? await repeatCardCheckout(db, booking.id) : null
  if (repeat && repeat.bookingId !== booking.id) {
    booking = await requireBooking(db, repeat.bookingId)
    session = await requireSession(db, booking.sessionId)
  }
  let pending = repeat ?? await maybeOne<{ id: string }>(db, `SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout' ORDER BY created_at DESC, id DESC LIMIT 1`, [booking.id])
  if (!pending) {
    const now = collectionOf(booking) === 'card_now'
    const id = await tx((t) => createCheckoutPayment(t, {
      providerId: booking.providerId, payerUserId: booking.bookedByUserId, bookingId: booking.id,
      purpose: now ? 'booking' : 'card_setup', amountCents: now ? booking.priceCents : 0,
      ...(now && booking.feeShareCents != null ? { processingFeeCents: booking.feeShareCents } : {}),
    }))
    pending = { id }
  }
  const deadline = (booking.holdExpiresAt ?? booking.offerExpiresAt ?? new Date()).getTime()
  const expiresAt = new Date(Math.min(Date.now() + MAX_CHECKOUT_MS, Math.max(Date.now() + MIN_CHECKOUT_MS, deadline)))
  const setup = collectionOf(booking) !== 'card_now'
  return openCheckout(db, pending.id, {
    description: setup ? await cardSetupText(db, booking, session, Boolean(repeat)) : `${session.title} · ${formatDateTime(session.startsAt, session.timezone)}`,
    successUrl: setup ? returnUrl(`${bookingPath(booking.id)}&saved=1`, 'card_saved') : returnUrl(`${bookingPath(booking.id)}&paid=1`, 'paid'),
    cancelUrl: returnUrl(`/s/${session.id}`, 'cancelled'),
    expiresAt,
  })
}

export async function balanceCheckoutUrl(db: Db, bookingId: string): Promise<string> {
  const { owed, pendingId } = await tx(async (t) => {
    const booking = await requireBooking(t, bookingId)
    if (booking.orderId) await lockBookingOrder(t, booking.orderId)
    else {
      await lockSession(t, booking.sessionId)
      await t.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [bookingId])
    }
    const owed = await getOwed(t, bookingId)
    if (!owed) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
    if (!owed.canPayByCard) throw fail.conflict(`${owed.providerName} doesn’t take cards. Pay them another way.`, { reason: 'coach_cannot_take_cards' })
    const waiting = () => fail.conflict(CLAIMS_COPY.waitingConfirm.replaceAll('{coach}', owed.providerName.trim().split(/\s+/)[0] || owed.providerName), { reason: 'claim_pending' })
    if (sentClaimOf(owed)) throw waiting()
    if (booking.orderId && !(await orderIsPayLater(t, booking.orderId)) && (await orderHasOpenClaim(t, 'bookings', booking.orderId))) throw waiting()
    const purpose = owed.status === 'late_cancelled' ? 'late_cancel_fee' : owed.status === 'no_show' ? 'no_show_fee' : 'booking'
    const amountCents = owed.amountCents
    let pending = await maybeOne<{ id: string }>(t,
      `SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout' AND purpose = $2 AND amount_cents = $3
       ORDER BY created_at DESC, id DESC LIMIT 1`, [bookingId, purpose, amountCents])
    if (!pending) {
      pending = { id: await createCheckoutPayment(t, {
        providerId: owed.providerId, payerUserId: owed.bookedByUserId, bookingId, purpose, amountCents,
        processingFeeCents: cardFeeNow(amountCents, purpose === 'booking' ? { priceCents: booking.priceCents, feeShareCents: booking.feeShareCents ?? null } : null),
      }) }
    }
    return { owed, pendingId: pending.id }
  })
  return openCheckout(db, pendingId, {
    description: `${owed.sessionTitle} · ${formatDateTime(owed.startsAt, owed.timezone)}`,
    successUrl: returnUrl(`${bookingPath(bookingId)}&paid=1`, 'paid'),
    cancelUrl: returnUrl(bookingPath(bookingId), 'cancelled'),
    expiresAt: new Date(Date.now() + MAX_CHECKOUT_MS),
  })
}

export async function cardSetupText(db: Db, booking: Booking, session: Awaited<ReturnType<typeof requireSession>>, repeat = false): Promise<string> {
  const amount = cardWithFee(booking.priceCents, booking.feeShareCents ?? processingFeeCents(booking.priceCents))
  if (booking.cardTiming !== 'day_before') return INVITE_COPY.saveCardAfter.replace('{amount}', amount)
  const windowMs = session.cancelWindowHours * 3_600_000
  const chargeOn = (at: Date) => new Date(Math.max(Date.now(), new Date(at).getTime() - windowMs))
  const repeatRows = repeat ? (await repeatCardBookings(db, booking.id)).filter((b) => b.status === 'held' && new Date(b.startsAt).getTime() > Date.now()) : null
  const isDueNow = (at: Date) => new Date(at).getTime() - windowMs <= Date.now()
  if (repeatRows?.some((b) => b.priceCents !== booking.priceCents || isDueNow(b.startsAt))) {
    const charges = repeatRows.map((b) => {
      const when = isDueNow(b.startsAt) ? 'after saving your card' : `on ${formatDateTime(chargeOn(b.startsAt), session.timezone, { hour: undefined, minute: undefined })}`
      return `${cardWithFee(b.priceCents, processingFeeCents(b.priceCents))} ${when}`
    })
    return `Save your card. Each lesson is charged separately: ${charges.join('; ')}.`
  }
  const dates = repeatRows ?? await db.query<{ startsAt: Date }>(
    `SELECT s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.offering_id = $1 AND b.player_id IS NOT DISTINCT FROM $2 AND b.status IN ('invited','confirmed') AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz ORDER BY s.starts_at, s.created_at, s.id`,
    [booking.offeringId, booking.playerId, businessNow()])
  const charges = (dates.length ? dates.map((d) => d.startsAt) : [session.startsAt]).map(chargeOn)
  if (charges.length === 1) return INVITE_COPY.saveCardOne.replace('{amount}', amount).replace('{date}', formatDateTime(charges[0], session.timezone, { hour: undefined, minute: undefined }))
  return INVITE_COPY.saveCardText.replace('{amount}', amount).replace('{window}', windowText(session.cancelWindowHours)).replace('{dates}', datesList(charges, session.timezone))
}
