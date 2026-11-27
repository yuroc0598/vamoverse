import { formatMoney, PAY_METHOD_LABELS } from '@/lib/format'
import type { SentMethod } from '@/lib/pay-methods'
import { formatDateTime } from '@/lib/time'
import type { Db } from '../../db'
import { fail } from '../../errors'
import { enqueue } from '../notifications/outbox'
import { checkSentMethod, getPayee, howToPay, notMarkedSent, notReceivedText, payNote, sentText, type HowToPay } from '../payments/direct'
import { lockOwnBooking, requireBooking, type Booking } from './engine'
import { bookingPath } from './links'
import { getOwed, type OwedBooking } from './owed'

const day = (o: OwedBooking) => formatDateTime(o.startsAt, o.timezone, { hour: undefined, minute: undefined })

export async function bookingHowToPay(db: Db, booking: Pick<Booking, 'payMethod' | 'playerName'>, owed: OwedBooking | null): Promise<HowToPay | null> {
  if (!owed) return null
  return howToPay({
    payee: await getPayee(db, owed.providerId), accepted: owed.acceptedMethods, chosen: booking.payMethod, amountCents: owed.amountCents,
    note: payNote(owed.sessionTitle, owed.startsAt, owed.timezone, booking.playerName), claim: owed,
  })
}

export async function markBookingSent(t: Db, bookingId: string, method: SentMethod): Promise<void> {
  await requireBooking(t, bookingId, { forUpdate: true })
  const owed = await getOwed(t, bookingId)
  if (!owed) throw fail.conflict('Nothing is owed on this booking.', { reason: 'nothing_owed' })
  if (owed.sentAt && !owed.lapsedAt) return
  const payee = await getPayee(t, owed.providerId)
  checkSentMethod(payee, owed.acceptedMethods, method)
  const [{ sentAt }] = await t.query<{ sentAt: Date }>(
    `UPDATE bookings SET sent_method = $2, sent_at = now(), sent_cents = $3, lapsed_at = NULL, not_received_at = NULL, updated_at = now() WHERE id = $1 RETURNING sent_at AS "sentAt"`,
    [bookingId, method, owed.amountCents])
  await enqueue(t, {
    userId: payee.userId, kind: 'payment.sent', title: sentText(owed.playerName, owed.amountCents, method),
    body: `${owed.sessionTitle}, ${day(owed)}. Check your ${PAY_METHOD_LABELS[method]} and mark it paid.`,
    link: `/sessions/${owed.sessionId}`, dedupeKey: `payment.sent:${bookingId}:${new Date(sentAt).getTime()}`,
  })
}

export async function bookingNotReceived(t: Db, providerId: string, bookingId: string): Promise<Booking> {
  await lockOwnBooking(t, providerId, bookingId)
  const owed = await getOwed(t, bookingId)
  if (!owed?.sentAt || owed.lapsedAt) notMarkedSent()
  const [{ at }] = await t.query<{ at: Date }>(
    `UPDATE bookings SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, lapsed_at = NULL, not_received_at = now(), updated_at = now() WHERE id = $1 RETURNING not_received_at AS at`, [bookingId])
  await enqueue(t, {
    userId: owed.bookedByUserId, kind: 'payment.not_received', title: notReceivedText(owed.providerName),
    body: `${owed.sessionTitle} · ${day(owed)} · ${formatMoney(owed.amountCents)}. Check that it went to ${owed.providerName}, or pay another way.`,
    link: bookingPath(bookingId), dedupeKey: `payment.not_received:${bookingId}:${new Date(at).getTime()}`,
  })
  return requireBooking(t, bookingId)
}
