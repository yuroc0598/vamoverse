import { formatMoney } from '@/lib/format'
import type { PayMethod } from '@/lib/pay-methods'
import { addDays, formatDateTime, zonedParts, zonedToUtc } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import { claimColumns, lapsedText, paidByCardTooText, reconcileClaim, type ClaimColumns } from '../payments/direct'
import { bookingPath } from './links'

export const OWED_SQL = `b.payment_status IN ('due','failed') AND b.status IN ('confirmed','attended','late_cancelled','no_show')
  AND (b.pay_method IN ('venmo','zelle','cash') OR b.payment_status = 'failed' OR s.starts_at < now())`

export const PLAYER_OWES_SQL = `(b.pay_method IN ('venmo','zelle','cash') OR b.payment_status = 'failed')`

export const OWED_AMOUNT_SQL = `COALESCE(b.balance_due_cents, b.price_cents)`

const REMINDER_DAYS = [1, 3, 7] as const
const REMINDER_HOUR = '09:00'
const MANUAL_GAP_MS = 24 * 3_600_000

export interface OwedBooking extends ClaimColumns {
  bookingId: string
  sessionId: string
  acceptedMethods: PayMethod[]
  providerId: string
  bookedByUserId: string
  playerName: string
  sessionTitle: string
  startsAt: Date
  endsAt: Date
  timezone: string
  providerName: string
  amountCents: number
  payMethod: PayMethod | null
  paymentStatus: string
  status: string
  playerOwes: boolean
  canPayByCard: boolean
  lastRemindedAt: Date | null
  remindersSent: number
}

const OWED_SELECT = `
  SELECT b.id AS "bookingId", b.session_id AS "sessionId", o.pay_methods AS "acceptedMethods", ${claimColumns('b')}, b.provider_id AS "providerId", b.booked_by_user_id AS "bookedByUserId", b.player_name AS "playerName",
    o.title AS "sessionTitle", s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, u.display_name AS "providerName",
    ${OWED_AMOUNT_SQL} AS "amountCents", b.pay_method AS "payMethod", b.payment_status AS "paymentStatus", b.status,
    ${PLAYER_OWES_SQL} AS "playerOwes",
    (${PLAYER_OWES_SQL} AND pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AND 'card' = ANY(o.pay_methods)) AS "canPayByCard",
    (SELECT max(r.sent_at) FROM payment_reminders r WHERE r.booking_id = b.id AND NOT r.skipped) AS "lastRemindedAt",
    (SELECT count(*) FROM payment_reminders r WHERE r.booking_id = b.id AND NOT r.skipped)::int AS "remindersSent"
  FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
  JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id`

export async function listOwed(db: Db, providerId: string, limit = 100): Promise<OwedBooking[]> {
  return db.query<OwedBooking>(`${OWED_SELECT} WHERE b.provider_id = $1 AND ${OWED_SQL} ORDER BY s.starts_at DESC LIMIT $2`, [providerId, limit])
}

export async function getOwed(db: Db, bookingId: string): Promise<OwedBooking | null> {
  return maybeOne<OwedBooking>(db, `${OWED_SELECT} WHERE b.id = $1 AND ${OWED_SQL} AND ${PLAYER_OWES_SQL}`, [bookingId])
}

export function canRemind(owed: Pick<OwedBooking, 'lastRemindedAt' | 'playerOwes'>, now = Date.now()): boolean {
  return owed.playerOwes && (!owed.lastRemindedAt || now - new Date(owed.lastRemindedAt).getTime() >= MANUAL_GAP_MS)
}

function reminderText(o: OwedBooking): { title: string; body: string } {
  const when = formatDateTime(o.startsAt, o.timezone, { hour: undefined, minute: undefined })
  const how = o.canPayByCard ? `Pay by card from the link, or pay ${o.providerName} directly.` : `Please pay ${o.providerName} directly.`
  return { title: `Payment reminder: ${o.sessionTitle}`, body: `${o.playerName} · ${when} · ${formatMoney(o.amountCents)}. ${how}` }
}

async function send(db: Db, o: OwedBooking, dedupeKey: string): Promise<void> {
  await enqueue(db, { userId: o.bookedByUserId, kind: 'payment.reminder', ...reminderText(o), link: bookingPath(o.bookingId), dedupeKey })
}

export async function remindNow(db: Db, providerId: string, bookingId: string, byUserId: string): Promise<{ remindedAt: Date; nextAllowedAt: Date }> {
  await db.query(`SELECT 1 FROM bookings WHERE id = $1 AND provider_id = $2 FOR UPDATE`, [bookingId, providerId])
  const owed = await getOwed(db, bookingId)
  if (!owed || owed.providerId !== providerId) {
    const exists = await maybeOne(db, `SELECT 1 FROM bookings WHERE id = $1 AND provider_id = $2`, [bookingId, providerId])
    if (!exists) throw fail.notFound('Booking')
    throw fail.conflict('Nothing is owed on this booking.', { reason: 'nothing_owed' })
  }
  if (!canRemind(owed)) {
    const nextAllowedAt = new Date(new Date(owed.lastRemindedAt!).getTime() + MANUAL_GAP_MS)
    throw fail.conflict('You already reminded them today.', { reason: 'reminded_today', nextAllowedAt })
  }
  const id = newId('prm')
  const [{ sentAt }] = await db.query<{ sentAt: Date }>(
    `INSERT INTO payment_reminders (id, booking_id, kind, sent_by_user_id) VALUES ($1, $2, 'manual', $3) RETURNING sent_at AS "sentAt"`,
    [id, bookingId, byUserId])
  await send(db, owed, `unpaid-manual:${id}`)
  return { remindedAt: sentAt, nextAllowedAt: new Date(new Date(sentAt).getTime() + MANUAL_GAP_MS) }
}

export function reminderTime(endsAt: Date, timeZone: string, index: number): Date {
  const endDate = zonedParts(new Date(endsAt), timeZone).date
  return zonedToUtc(addDays(endDate, REMINDER_DAYS[index]), REMINDER_HOUR, timeZone)
}

export async function enqueuePaymentReminders(db: Db, now = new Date()): Promise<number> {
  const candidates = await db.query<OwedBooking>(
    `${OWED_SELECT} WHERE ${OWED_SQL} AND ${PLAYER_OWES_SQL} AND s.ends_at < now() AND s.ends_at > now() - interval '9 days'
       AND (SELECT count(*) FROM payment_reminders r WHERE r.booking_id = b.id AND r.kind = 'auto') < ${REMINDER_DAYS.length}`)
  let sent = 0
  for (const o of candidates) {
    const index = REMINDER_DAYS.findIndex((_, i) => {
      const start = reminderTime(o.endsAt, o.timezone, i)
      const end = i + 1 < REMINDER_DAYS.length ? reminderTime(o.endsAt, o.timezone, i + 1) : new Date(start.getTime() + 86_400_000)
      return now >= start && now < end
    })
    if (index < 0) continue
    const step = index + 1
    const done = await maybeOne(db, `SELECT 1 FROM payment_reminders WHERE booking_id = $1 AND kind = 'auto' AND step = $2`, [o.bookingId, step])
    if (done) continue
    if (o.sentAt && !o.lapsedAt) continue
    const recentManual = await maybeOne(db,
      `SELECT 1 FROM payment_reminders WHERE booking_id = $1 AND kind = 'manual' AND sent_at > $2`, [o.bookingId, new Date(now.getTime() - MANUAL_GAP_MS)])
    const inserted = await db.query(
      `INSERT INTO payment_reminders (id, booking_id, kind, step, skipped) VALUES ($1, $2, 'auto', $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
      [newId('prm'), o.bookingId, step, Boolean(recentManual)])
    if (!inserted.length || recentManual) continue
    await send(db, o, `unpaid:${o.bookingId}:${step}`)
    sent++
  }
  return sent
}


export async function reconcileBookingClaim(t: Db, bookingId: string, opts: { byCard?: boolean } = {}): Promise<void> {
  const owed = await getOwed(t, bookingId)
  const coach = async () => (await maybeOne<{ userId: string; sessionId: string; playerName: string }>(t,
    `SELECT pr.user_id AS "userId", b.session_id AS "sessionId", b.player_name AS "playerName" FROM bookings b JOIN providers pr ON pr.id = b.provider_id WHERE b.id = $1`, [bookingId]))!
  await reconcileClaim(t, 'bookings', bookingId, owed?.amountCents ?? 0, async (claim) => {
    if (!owed) return
    const c = await coach()
    await enqueue(t, { userId: c.userId, kind: 'payment.claim_lapsed', ...lapsedText(owed.playerName, claim, owed.amountCents), link: `/sessions/${owed.sessionId}`, dedupeKey: `payment.claim_lapsed:${bookingId}:${new Date(claim.at).getTime()}` })
  }, opts.byCard ? async (claim) => {
    const c = await coach()
    await enqueue(t, { userId: c.userId, kind: 'payment.claim_cleared', ...paidByCardTooText(c.playerName, claim), link: `/sessions/${c.sessionId}`, dedupeKey: `payment.claim_cleared:${bookingId}:${new Date(claim.at).getTime()}` })
  } : undefined)
}
