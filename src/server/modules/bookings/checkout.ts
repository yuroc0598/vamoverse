import { formatDateTime } from '@/lib/time'
import { collectionOf } from '@/lib/pay-methods'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { createCheckoutPayment, openCheckout } from '../payments/core'
import { requireSession } from '../schedule/sessions'
import { requireBooking, type Booking } from './engine'
import { bookingPath } from './links'
import { returnUrl } from '../../return-url'
import { getOwed } from './owed'

const MIN_CHECKOUT_MS = 31 * 60_000
const MAX_CHECKOUT_MS = 23 * 3_600_000

export async function bookingCheckoutUrl(db: Db, bookingId: string): Promise<string> {
  const booking: Booking = await requireBooking(db, bookingId)
  if (!['held', 'offered', 'invited'].includes(booking.status) || booking.paymentStatus !== 'due') {
    throw fail.conflict(booking.status === 'confirmed' ? 'This booking is already confirmed.' : 'This booking can no longer be paid.')
  }
  const session = await requireSession(db, booking.sessionId)
  let pending = await maybeOne<{ id: string }>(db, `SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout' ORDER BY created_at DESC LIMIT 1`, [booking.id])
  if (!pending) {
    const id = await tx((t) => createCheckoutPayment(t, {
      providerId: booking.providerId, payerUserId: booking.bookedByUserId, bookingId: booking.id,
      purpose: collectionOf(booking) === 'card_now' ? 'booking' : 'card_setup', amountCents: collectionOf(booking) === 'card_now' ? booking.priceCents : 0,
    }))
    pending = { id }
  }
  const deadline = (booking.holdExpiresAt ?? booking.offerExpiresAt ?? new Date()).getTime()
  const expiresAt = new Date(Math.min(Date.now() + MAX_CHECKOUT_MS, Math.max(Date.now() + MIN_CHECKOUT_MS, deadline)))
  return openCheckout(db, pending.id, {
    description: `${session.title} · ${formatDateTime(session.startsAt, session.timezone)}`,
    successUrl: returnUrl(`${bookingPath(booking.id)}&paid=1`, 'paid'),
    cancelUrl: returnUrl(`/s/${session.id}`, 'cancelled'),
    expiresAt,
  })
}

export async function balanceCheckoutUrl(db: Db, bookingId: string): Promise<string> {
  const owed = await getOwed(db, bookingId)
  if (!owed) throw fail.conflict('Nothing is owed on this booking.', { reason: 'nothing_owed' })
  if (!owed.canPayByCard) throw fail.conflict(`${owed.providerName} doesn’t take card payments in the app. Please pay them directly.`, { reason: 'coach_cannot_take_cards' })
  const purpose = owed.status === 'late_cancelled' ? 'late_cancel_fee' : owed.status === 'no_show' ? 'no_show_fee' : 'booking'
  let pending = await maybeOne<{ id: string }>(db,
    `SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout' AND purpose = $2 AND amount_cents = $3
     ORDER BY created_at DESC LIMIT 1`, [bookingId, purpose, owed.amountCents])
  if (!pending) {
    const id = await tx((t) => createCheckoutPayment(t, { providerId: owed.providerId, payerUserId: owed.bookedByUserId, bookingId, purpose, amountCents: owed.amountCents }))
    pending = { id }
  }
  return openCheckout(db, pending.id, {
    description: `${owed.sessionTitle} · ${formatDateTime(owed.startsAt, owed.timezone)}`,
    successUrl: returnUrl(`${bookingPath(bookingId)}&paid=1`, 'paid'),
    cancelUrl: returnUrl(bookingPath(bookingId), 'cancelled'),
    expiresAt: new Date(Date.now() + MAX_CHECKOUT_MS),
  })
}
