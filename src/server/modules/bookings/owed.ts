import { formatMoney, PAYMENT_REMINDER_COPY, type OfferingKind } from '@/lib/format'
import type { PayMethod } from '@/lib/pay-methods'
import { addDays, formatDateTime, formatTime, zonedParts, zonedToUtc } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import { claimColumns, clearClaimIfSettled, paidByCardTooText, sentClaimOf, type ClaimColumns } from '../payments/direct'
import { providerTimeZone } from '../providers/profile'
import { bookingPath } from './links'
import { postDisputeUpdate, postPaymentRemindUpdate } from './booking-updates'

export const CHARGE_AFTER_END_HOURS = 2

const CARD_AFTER_SQL = `(b.pay_method = 'card' AND b.card_timing = 'after_session')`

const CHARGE_AT_SQL = `s.ends_at + make_interval(hours => ${CHARGE_AFTER_END_HOURS})`

export const OWED_SQL = `b.payment_status IN ('due','failed') AND b.status IN ('confirmed','attended','late_cancelled','no_show')
  AND (b.pay_method IN ('venmo','zelle','cash') OR b.payment_status = 'failed' OR CASE WHEN ${CARD_AFTER_SQL} THEN ${CHARGE_AT_SQL} ELSE s.starts_at END < now())`

const WINDOW_SQL = `(SELECT make_interval(hours => pr2.cancel_window_hours) FROM providers pr2 WHERE pr2.id = b.provider_id)`

export const payDeadlineSql = (window: string) => `CASE WHEN b.pay_method = 'cash' THEN s.starts_at WHEN ${CARD_AFTER_SQL} THEN ${CHARGE_AT_SQL} ELSE s.starts_at - ${window} END`

const PAY_OPEN_SQL = `(${payDeadlineSql(WINDOW_SQL)} <= now() OR b.payment_status = 'failed' OR b.status IN ('late_cancelled','no_show'))`


export const COACH_OWED_SQL = `(${OWED_SQL}) AND ${PAY_OPEN_SQL}`

export const EARLY_COACH_SQL = `((${OWED_SQL}) AND NOT ${PAY_OPEN_SQL} AND b.pay_method IN ('venmo','zelle','cash'))`

export const UPCOMING_UNPAID_SQL = `(((${OWED_SQL}) AND NOT ${PAY_OPEN_SQL})
  OR (b.payment_status = 'due' AND b.status = 'confirmed' AND b.card_timing = 'day_before' AND s.starts_at > now())
  OR (b.payment_status = 'charging' AND b.status IN ('confirmed','attended')))`

export const PLAYER_OWES_SQL = `(b.pay_method IN ('venmo','zelle','cash') OR b.payment_status = 'failed')`

export const OWED_AMOUNT_SQL = `COALESCE(b.balance_due_cents, b.price_cents)`

export async function failedChargeAt(db: Db, bookingId: string): Promise<Date | null> {
  return (await maybeOne<{ at: Date | null }>(db, `SELECT charge_failed_at AS at FROM bookings WHERE id = $1`, [bookingId]))?.at ?? null
}

export function cashWhen(at: Date | string, timeZone: string): string {
  const minutes = new Intl.DateTimeFormat('en-US', { timeZone, minute: 'numeric' }).format(new Date(at))
  return formatDateTime(at, timeZone, { month: undefined, day: undefined, minute: Number(minutes) ? '2-digit' : undefined }).replace(',', '').replace(/\u202f/g, ' ')
}

export function payDeadline(at: { startsAt: Date | string; endsAt: Date | string }, windowHours: number, method: string | null | undefined, cardTiming?: string | null): Date {
  if (method === 'cash') return new Date(at.startsAt)
  if (method === 'card' && cardTiming === 'after_session') return new Date(new Date(at.endsAt).getTime() + CHARGE_AFTER_END_HOURS * 3_600_000)
  return new Date(new Date(at.startsAt).getTime() - windowHours * 3_600_000)
}

export const dueAfterFailure = (deadline: Date, failedAt: Date | string | null | undefined): Date =>
  failedAt && new Date(failedAt).getTime() > deadline.getTime() ? new Date(failedAt) : deadline

const REMINDER_DAYS = [1, 3, 7] as const
const REMINDER_HOUR = '09:00'
export const MANUAL_GAP_MS = 24 * 3_600_000

export interface OwedBooking extends ClaimColumns {
  bookingId: string
  sessionId: string
  acceptedMethods: PayMethod[]
  providerId: string
  bookedByUserId: string
  playerName: string
  payerName: string | null
  sessionTitle: string
  sessionKind: OfferingKind
  startsAt: Date
  endsAt: Date
  timezone: string
  providerName: string
  amountCents: number
  payMethod: PayMethod | null
  cardTiming: string | null
  cancelWindowHours: number
  paymentStatus: string
  status: string
  playerOwes: boolean
  canPayByCard: boolean
  lastRemindedAt: Date | null
  remindersSent: number
}

const EARLY_CARD_SQL = `(b.payment_status = 'due' AND b.card_timing = 'day_before' AND b.status = 'confirmed' AND s.starts_at > now())`

const OWED_SELECT = `
  SELECT b.id AS "bookingId", b.session_id AS "sessionId", o.pay_methods AS "acceptedMethods", ${claimColumns('b')}, b.provider_id AS "providerId", b.booked_by_user_id AS "bookedByUserId", b.player_name AS "playerName",
    CASE WHEN pl.guardian_user_id IS NOT NULL THEN ub.display_name END AS "payerName",
    o.title AS "sessionTitle", o.kind AS "sessionKind", s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, u.display_name AS "providerName",
    ${OWED_AMOUNT_SQL} AS "amountCents", b.pay_method AS "payMethod", b.card_timing AS "cardTiming", b.payment_status AS "paymentStatus", b.status, pr.cancel_window_hours AS "cancelWindowHours",
    ${PLAYER_OWES_SQL} AS "playerOwes",
    ((${PLAYER_OWES_SQL} OR ${EARLY_CARD_SQL}) AND pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AND 'card' = ANY(o.pay_methods)) AS "canPayByCard",
    (SELECT max(r.sent_at) FROM payment_reminders r WHERE r.booking_id = b.id AND NOT r.skipped) AS "lastRemindedAt",
    (SELECT count(*) FROM payment_reminders r WHERE r.booking_id = b.id AND NOT r.skipped)::int AS "remindersSent"
  FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
  JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
  LEFT JOIN players pl ON pl.id = b.player_id JOIN users ub ON ub.id = b.booked_by_user_id`

export async function listOwed(db: Db, providerId: string, limit = 100, at?: Date | null): Promise<OwedBooking[]> {
  const where = `${OWED_SELECT} WHERE b.provider_id = $1 AND ${COACH_OWED_SQL} ORDER BY s.starts_at DESC, b.id DESC LIMIT $2`
  if (at === undefined) return db.query<OwedBooking>(where, [providerId, limit])
  return db.query<OwedBooking>(where.replace(/\bnow\(\)/gi, 'COALESCE($3::timestamptz, now())'), [providerId, limit, at])
}

export async function listUpcomingUnpaid(db: Db, providerId: string, limit = 100, at?: Date | null): Promise<OwedBooking[]> {
  const where = `${OWED_SELECT} WHERE b.provider_id = $1 AND ${UPCOMING_UNPAID_SQL} ORDER BY s.starts_at, b.id LIMIT $2`
  if (at === undefined) return db.query<OwedBooking>(where, [providerId, limit])
  return db.query<OwedBooking>(where.replace(/\bnow\(\)/gi, 'COALESCE($3::timestamptz, now())'), [providerId, limit, at])
}

export const payWindowOpen = (o: { startsAt: Date | string; endsAt: Date | string; paymentStatus: string; status: string; cancelWindowHours: number; payMethod: string | null; cardTiming: string | null }, now = Date.now()) =>
  payDeadline(o, o.cancelWindowHours, o.payMethod, o.cardTiming).getTime() <= now || o.paymentStatus === 'failed' || o.status === 'late_cancelled' || o.status === 'no_show'

export async function getOwed(db: Db, bookingId: string, at?: Date | null): Promise<OwedBooking | null> {
  const where = `${OWED_SELECT} WHERE b.id = $1 AND ((${OWED_SQL} AND ${PLAYER_OWES_SQL}) OR ${EARLY_CARD_SQL})`
  if (at === undefined) return maybeOne<OwedBooking>(db, where, [bookingId])
  return maybeOne<OwedBooking>(db, where.replace(/\bnow\(\)/gi, 'COALESCE($2::timestamptz, now())'), [bookingId, at])
}

export const whoText = (playerName: string, parentName: string | null) => (parentName && parentName !== playerName ? `${playerName} · parent ${parentName}` : playerName)

export function remindedText(at: Date | string | null, timeZone: string): string | null {
  return at ? PAYMENT_REMINDER_COPY.reminded.replace('{when}', formatDateTime(at, timeZone, { weekday: undefined })) : null
}

export function remindedTodayError(lastRemindedAt: Date | string, timeZone: string, now = new Date()) {
  const nextAllowedAt = new Date(new Date(lastRemindedAt).getTime() + MANUAL_GAP_MS)
  const time = formatTime(nextAllowedAt, timeZone)
  const message = zonedParts(nextAllowedAt, timeZone).date === zonedParts(now, timeZone).date
    ? PAYMENT_REMINDER_COPY.againAt.replace('{time}', time)
    : PAYMENT_REMINDER_COPY.againOn.replace('{date}', formatDateTime(nextAllowedAt, timeZone, { weekday: undefined, hour: undefined, minute: undefined })).replace('{time}', time)
  return fail.conflict(message, { reason: 'reminded_today', nextAllowedAt })
}

export function canRemind(owed: Pick<OwedBooking, 'lastRemindedAt' | 'playerOwes'>, now = Date.now()): boolean {
  return owed.playerOwes && (!owed.lastRemindedAt || now - new Date(owed.lastRemindedAt).getTime() >= MANUAL_GAP_MS)
}

function reminderText(o: OwedBooking): { title: string; body: string } {
  const when = formatDateTime(o.startsAt, o.timezone, { hour: undefined, minute: undefined })
  const how = sentClaimOf(o) ? PAYMENT_REMINDER_COPY.checkPayment.replace('{coach}', o.providerName) : o.canPayByCard ? `Pay by card here, or pay ${o.providerName} another way.` : `Please pay ${o.providerName}.`
  return { title: PAYMENT_REMINDER_COPY.title.replace('{title}', o.sessionTitle).replace('{date}', formatDateTime(o.startsAt, o.timezone)), body: `${o.playerName} · ${when} · ${formatMoney(o.amountCents)}. ${how}` }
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
    throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
  }
  if (!payWindowOpen(owed)) throw fail.conflict(PAYMENT_REMINDER_COPY.notYet, { reason: 'not_started' })
  if (!canRemind(owed)) throw remindedTodayError(owed.lastRemindedAt!, await providerTimeZone(db, providerId))
  const id = newId('prm')
  const [{ sentAt }] = await db.query<{ sentAt: Date }>(
    `INSERT INTO payment_reminders (id, booking_id, kind, sent_by_user_id) VALUES ($1, $2, 'manual', $3) RETURNING sent_at AS "sentAt"`,
    [id, bookingId, byUserId])
  await send(db, owed, `unpaid-manual:${id}`)
  const lite = { id: bookingId, providerId: owed.providerId, playerId: null, playerName: owed.playerName, bookedByUserId: owed.bookedByUserId }
  const session = { providerId: owed.providerId, providerName: owed.providerName, kind: owed.sessionKind, title: owed.sessionTitle, startsAt: owed.startsAt, timezone: owed.timezone }
  const familyName = owed.payerName ?? owed.playerName
  const suffix = id.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 60) || 'manual'
  await postPaymentRemindUpdate(db, lite, session, owed.amountCents, suffix, familyName)
  await postDisputeUpdate(db, lite, session, owed.amountCents, suffix, familyName)
  return { remindedAt: sentAt, nextAllowedAt: new Date(new Date(sentAt).getTime() + MANUAL_GAP_MS) }
}

export function reminderTime(endsAt: Date, timeZone: string, index: number): Date {
  const endDate = zonedParts(new Date(endsAt), timeZone).date
  return zonedToUtc(addDays(endDate, REMINDER_DAYS[index]), REMINDER_HOUR, timeZone)
}

export async function enqueuePaymentReminders(db: Db, now = new Date()): Promise<number> {
  const candidates = await db.query<OwedBooking>(
    `${OWED_SELECT} WHERE ${OWED_SQL} AND ${PLAYER_OWES_SQL} AND s.ends_at < $1::timestamptz AND s.ends_at > $1::timestamptz - interval '9 days'
       AND (SELECT count(*) FROM payment_reminders r WHERE r.booking_id = b.id AND r.kind = 'auto') < ${REMINDER_DAYS.length}`, [now])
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
    if (o.sentAt) continue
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
  await clearClaimIfSettled(t, 'bookings', bookingId, owed?.amountCents ?? 0, opts.byCard ? async (claim) => {
    const c = await coach()
    await enqueue(t, { userId: c.userId, kind: 'payment.claim_cleared', ...paidByCardTooText(c.playerName, claim), link: `/sessions/${c.sessionId}`, dedupeKey: `payment.claim_cleared:${bookingId}:${new Date(claim.at).getTime()}` })
  } : undefined)
}
