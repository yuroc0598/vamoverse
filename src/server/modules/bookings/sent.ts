import { PAY_METHOD_LABELS } from '@/lib/format'
import type { SentMethod } from '@/lib/pay-methods'
import { formatDateTime } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { enqueue } from '../notifications/outbox'
import { checkSentMethod, getPayee, howToPay, payNote, sentText, type HowToPay } from '../payments/direct'
import { lockBooking, lockOwnBooking, type Booking } from './engine'
import { refuseWhileCheckoutPending } from './pending-checkout'
import { bookingPath } from './links'
import { markRefundSent, refundSentText} from '../payments/refunds-due'
import { getOwed, type OwedBooking } from './owed'
import { postPaymentSentUpdate, postRefundUpdate } from './booking-updates'
import { fail } from '../../errors'

const day = (o: OwedBooking) => formatDateTime(o.startsAt, o.timezone, { hour: undefined, minute: undefined })

export async function bookingHowToPay(db: Db, booking: Pick<Booking, 'payMethod' | 'playerName'>, owed: OwedBooking | null): Promise<HowToPay | null> {
  if (!owed) return null
  return howToPay({
    payee: await getPayee(db, owed.providerId), accepted: owed.acceptedMethods, chosen: booking.payMethod, amountCents: owed.amountCents,
    note: payNote(owed.sessionTitle, owed.startsAt, owed.timezone, booking.playerName), claim: owed,
  })
}

export async function markBookingSent(t: Db, bookingId: string, method: SentMethod): Promise<void> {
  const { booking } = await lockBooking(t, bookingId)
  const members = booking.orderId
    ? (await t.query<{ id: string }>(`SELECT id FROM bookings WHERE order_id = $1 ORDER BY order_position, created_at, id FOR UPDATE`, [booking.orderId])).map((m) => m.id)
    : [bookingId]
  const owed = await getOwed(t, bookingId)
  if (!owed) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
  if (owed.sentAt) return
  await refuseWhileCheckoutPending(t, { bookingIds: members, orderId: booking.orderId ?? null })
  const payee = await getPayee(t, owed.providerId)
  checkSentMethod(payee, owed.acceptedMethods, method)
  const [{ sentAt }] = await t.query<{ sentAt: Date }>(
    `UPDATE bookings SET sent_method = $2, sent_at = now(), sent_cents = $3, not_received_at = NULL, updated_at = now() WHERE id = $1 RETURNING sent_at AS "sentAt"`,
    [bookingId, method, owed.amountCents])
  await enqueue(t, {
    userId: payee.userId, kind: 'payment.sent', title: sentText(owed.playerName, owed.amountCents, method),
    body: `${owed.sessionTitle}, ${day(owed)}. Check your ${PAY_METHOD_LABELS[method]} and mark it paid.`,
    link: `/sessions/${owed.sessionId}`, dedupeKey: `payment.sent:${bookingId}:${new Date(sentAt).getTime()}`,
  })
  await postPaymentSentUpdate(t, booking, { providerId: owed.providerId, providerName: owed.providerName, kind: owed.sessionKind, title: owed.sessionTitle }, owed.amountCents, method)
}

export async function bookingRefundSent(t: Db, providerId: string, bookingId: string, byUserId: string, refundId?: string): Promise<boolean> {
  const booking = await lockOwnBooking(t, providerId, bookingId)
  const done = await markRefundSent(t, { bookingId }, byUserId, refundId)
  if (!done) return false
  const coach = await maybeOne<{ name: string; title: string }>(t,
    `SELECT u.display_name AS name, o.title FROM bookings b JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1`, [bookingId])
  await enqueue(t, {
    userId: booking.bookedByUserId, kind: 'payment.refund_sent', title: refundSentText(coach!.name, done.amountCents, done.method),
    body: `${coach!.title} · ${booking.playerName}.`, link: bookingPath(bookingId), dedupeKey: `payment.refund_sent:${done.ids.join(',')}`,
  })
  const [sess] = await t.query<{ startsAt: Date; timezone: string }>(
    `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [booking.sessionId])
  if (sess) {
    await postRefundUpdate(t, booking,
      { providerId: booking.providerId, providerName: coach!.name, startsAt: sess.startsAt, timezone: sess.timezone },
      done.amountCents, done.ids[0]?.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 60) || 'sent')
  }
  return true
}
