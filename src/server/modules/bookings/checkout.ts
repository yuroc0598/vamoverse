import { datesList, formatDateTime } from '@/lib/time'
import { cardWithFee, CLAIMS_COPY, INVITE_COPY, windowText } from '@/lib/format'
import { processingFeeCents, cardFeeNow } from '@/lib/fees'
import { collectionOf } from '@/lib/pay-methods'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { createCheckoutPayment, openCheckout } from '../payments/core'
import { requireSession } from '../schedule/sessions'
import { assertNotStarted, requireBooking, type Booking } from './engine'
import { bookingPath } from './links'
import { returnUrl } from '../../return-url'
import { getOwed } from './owed'
import { sentClaimOf, unclaimed } from '../payments/direct'

const MIN_CHECKOUT_MS = 31 * 60_000
const MAX_CHECKOUT_MS = 23 * 3_600_000

export async function bookingCheckoutUrl(db: Db, bookingId: string): Promise<string> {
  const booking: Booking = await requireBooking(db, bookingId)
  if (!['held', 'offered', 'invited'].includes(booking.status) || booking.paymentStatus !== 'due') {
    throw fail.conflict(booking.status === 'confirmed' ? 'This booking is already confirmed.' : 'This booking can no longer be paid.')
  }
  const session = await requireSession(db, booking.sessionId)
  assertNotStarted(session)
  let pending = await maybeOne<{ id: string }>(db, `SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout' ORDER BY created_at DESC LIMIT 1`, [booking.id])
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
    description: setup ? await cardSetupText(db, booking, session) : `${session.title} · ${formatDateTime(session.startsAt, session.timezone)}`,
    successUrl: setup ? returnUrl(`${bookingPath(booking.id)}&saved=1`, 'card_saved') : returnUrl(`${bookingPath(booking.id)}&paid=1`, 'paid'),
    cancelUrl: returnUrl(`/s/${session.id}`, 'cancelled'),
    expiresAt,
  })
}

export async function balanceCheckoutUrl(db: Db, bookingId: string): Promise<string> {
  const owed = await getOwed(db, bookingId)
  if (!owed) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
  if (!owed.canPayByCard) throw fail.conflict(`${owed.providerName} doesn’t take cards. Pay them another way.`, { reason: 'coach_cannot_take_cards' })
  const purpose = owed.status === 'late_cancelled' ? 'late_cancel_fee' : owed.status === 'no_show' ? 'no_show_fee' : 'booking'
  const amountCents = unclaimed(owed.amountCents, sentClaimOf(owed))
  if (amountCents <= 0) throw fail.conflict(CLAIMS_COPY.waitingConfirm.replace('{coach}', owed.providerName.trim().split(/\s+/)[0] || owed.providerName), { reason: 'claim_pending' })
  let pending = await maybeOne<{ id: string }>(db,
    `SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout' AND purpose = $2 AND amount_cents = $3
     ORDER BY created_at DESC LIMIT 1`, [bookingId, purpose, amountCents])
  if (!pending) {
    const owner = await requireBooking(db, bookingId)
    const id = await tx((t) => createCheckoutPayment(t, {
      providerId: owed.providerId, payerUserId: owed.bookedByUserId, bookingId, purpose, amountCents,
      processingFeeCents: cardFeeNow(amountCents, purpose === 'booking' ? { priceCents: owner.priceCents, feeShareCents: owner.feeShareCents ?? null } : null),
    }))
    pending = { id }
  }
  return openCheckout(db, pending.id, {
    description: `${owed.sessionTitle} · ${formatDateTime(owed.startsAt, owed.timezone)}`,
    successUrl: returnUrl(`${bookingPath(bookingId)}&paid=1`, 'paid'),
    cancelUrl: returnUrl(bookingPath(bookingId), 'cancelled'),
    expiresAt: new Date(Date.now() + MAX_CHECKOUT_MS),
  })
}

export async function cardSetupText(db: Db, booking: Booking, session: Awaited<ReturnType<typeof requireSession>>): Promise<string> {
  const amount = cardWithFee(booking.priceCents, booking.feeShareCents ?? processingFeeCents(booking.priceCents))
  if (booking.cardTiming !== 'day_before') return INVITE_COPY.saveCardAfter.replace('{amount}', amount)
  const dates = await db.query<{ startsAt: Date }>(
    `SELECT s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.offering_id = $1 AND b.player_id IS NOT DISTINCT FROM $2 AND b.status IN ('invited','confirmed') AND s.status = 'scheduled' AND s.starts_at > now() ORDER BY s.starts_at`,
    [booking.offeringId, booking.playerId])
  const windowMs = session.cancelWindowHours * 3_600_000
  const charges = (dates.length ? dates.map((d) => d.startsAt) : [session.startsAt]).map((at) => new Date(Math.max(Date.now(), new Date(at).getTime() - windowMs)))
  if (charges.length === 1) return INVITE_COPY.saveCardOne.replace('{amount}', amount).replace('{date}', formatDateTime(charges[0], session.timezone, { hour: undefined, minute: undefined }))
  return INVITE_COPY.saveCardText.replace('{amount}', amount).replace('{window}', windowText(session.cancelWindowHours)).replace('{dates}', datesList(charges, session.timezone))
}
