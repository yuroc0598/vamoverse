import { CLAIMS_COPY, formatMoney, lessonWhat, markPaidConfirm, PAY_METHOD_LABELS } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { eventDateRange } from '@/lib/events-format'
import type { Db } from '../../db'
import { whoText } from '../bookings/owed'
import { outsideMethods, type OutsideMethod } from './paid-fix'
import { playersText } from './orders'
import { regDaysSql } from '../events/coverage'
import { COACH_PHOTO_SQL } from '../users/players'

export interface ClaimRow {
  orderId: string | null
  bookingIds: string[]
  registrationIds: string[]
  bookingId: string | null
  registrationId: string | null
  sessionId: string | null
  eventId: string | null
  playerName: string
  payerName: string
  photoUrl: string | null
  whoText: string
  title: string
  whenText: string
  text: string
  amountCents: number
  markPaidConfirm: string
  markPaidMethods: OutsideMethod[]
  markPaidMethod: OutsideMethod | null
}

export interface ClaimRowInternal extends ClaimRow { sentMethod: string; payerLabel: string; payerIsPlayer: boolean }

export async function openClaims(db: Db, providerId: string): Promise<{ title: string; rows: ClaimRow[] } | null> {
  const read = await readClaims(db, providerId)
  if (!read) return null
  return { title: read.title, rows: read.rows.map(({ sentMethod: _m, payerLabel: _l, payerIsPlayer: _p, ...row }) => row) }
}

export async function readClaims(db: Db, providerId: string): Promise<{ title: string; rows: ClaimRowInternal[] } | null> {
  const lessons = await db.query<{ orderId: string | null; sentAt: Date; id: string; sessionId: string; playerName: string; payerName: string | null; payerLabel: string; payerIsPlayer: boolean; photoUrl: string | null; title: string; startsAt: Date; timezone: string; cents: number; method: 'venmo' | 'zelle'; methods: string[] }>(
    `SELECT b.order_id AS "orderId", b.sent_at AS "sentAt", b.id, b.session_id AS "sessionId", b.player_name AS "playerName", CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END AS "payerName",
       u.display_name AS "payerLabel", (pl.guardian_user_id IS NULL AND pl.user_id = b.booked_by_user_id) AS "payerIsPlayer",
       CASE WHEN pl.guardian_user_id IS NULL AND pl.user_id = b.booked_by_user_id THEN ${COACH_PHOTO_SQL('$1', 'pl')} END AS "photoUrl", o.title, s.starts_at AS "startsAt", o.timezone, COALESCE(b.sent_cents, b.price_cents) AS cents, b.sent_method AS method, o.pay_methods AS methods
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN users u ON u.id = b.booked_by_user_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE b.provider_id = $1 AND b.sent_at IS NOT NULL AND b.not_received_at IS NULL AND b.payment_status IN ('due','failed')
       AND b.status IN ('confirmed','attended','late_cancelled','no_show') ORDER BY s.starts_at, s.id`, [providerId])
  const camps = await db.query<{ orderId: string | null; sentAt: Date; id: string; eventId: string; playerName: string; payerName: string | null; payerLabel: string; payerIsPlayer: boolean; photoUrl: string | null; title: string; label: string; startDate: string | null; endDate: string | null; cents: number; method: 'venmo' | 'zelle'; methods: string[] }>(
    `SELECT r.order_id AS "orderId", r.sent_at AS "sentAt", r.id, r.event_id AS "eventId", r.player_name AS "playerName", CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END AS "payerName",
       u.display_name AS "payerLabel", (pl.guardian_user_id IS NULL AND pl.user_id = r.booked_by_user_id) AS "payerIsPlayer",
       CASE WHEN pl.guardian_user_id IS NULL AND pl.user_id = r.booked_by_user_id THEN ${COACH_PHOTO_SQL('$1', 'pl')} END AS "photoUrl", e.title, o.label, (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')})) AS "startDate", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')})) AS "endDate",
       COALESCE(r.sent_cents, r.price_cents) AS cents, r.sent_method AS method, e.pay_methods AS methods
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
     JOIN users u ON u.id = r.booked_by_user_id LEFT JOIN players pl ON pl.id = r.player_id
     WHERE e.creator_provider_id = $1 AND r.sent_at IS NOT NULL AND r.not_received_at IS NULL AND r.payment_status IN ('due','failed') AND r.status = 'confirmed'
     ORDER BY o.label, o.id`, [providerId])
  const said = (cents: number, method: string) => CLAIMS_COPY.says.replace('{amount}', formatMoney(cents)).replace('{method}', PAY_METHOD_LABELS[method as 'venmo'] ?? method)
  const rows: (ClaimRowInternal & { sentAt: Date })[] = [
    ...lessons.map((l) => ({
      orderId: l.orderId, sentAt: l.sentAt, sentMethod: l.method, payerLabel: l.payerLabel, payerIsPlayer: l.payerIsPlayer, bookingIds: [l.id], registrationIds: [] as string[], bookingId: l.id, registrationId: null, sessionId: l.sessionId, eventId: null, playerName: l.playerName, photoUrl: l.photoUrl, payerName: l.payerName ?? l.playerName, whoText: whoText(l.playerName, l.payerName), title: l.title,
      whenText: formatDateTime(l.startsAt, l.timezone, { hour: undefined, minute: undefined }), text: said(l.cents, l.method), amountCents: l.cents,
      markPaidConfirm: markPaidConfirm(l.playerName, l.cents, lessonWhat(l.title, l.startsAt, l.timezone)),
      markPaidMethods: outsideMethods(l.methods), markPaidMethod: outsideMethods(l.methods).find((m) => m === l.method) ?? null,
    })),
    ...camps.map((c) => ({
      orderId: c.orderId, sentAt: c.sentAt, sentMethod: c.method, payerLabel: c.payerLabel, payerIsPlayer: c.payerIsPlayer, bookingIds: [] as string[], registrationIds: [c.id], bookingId: null, registrationId: c.id, sessionId: null, eventId: c.eventId, playerName: c.playerName, photoUrl: c.photoUrl, payerName: c.payerName ?? c.playerName, whoText: whoText(c.playerName, c.payerName), title: `${c.title} · ${c.label}`,
      whenText: c.startDate && c.endDate ? eventDateRange(c.startDate, c.endDate) : '', text: said(c.cents, c.method), amountCents: c.cents,
      markPaidConfirm: markPaidConfirm(c.playerName, c.cents, c.title),
      markPaidMethods: outsideMethods(c.methods), markPaidMethod: outsideMethods(c.methods).find((m) => m === c.method) ?? null,
    })),
  ]
  const merged = mergeOrders(rows)
  return merged.length ? { title: CLAIMS_COPY.title.replace('{n}', String(merged.length)), rows: merged } : null
}

function mergeOrders(rows: (ClaimRowInternal & { sentAt: Date })[]): ClaimRowInternal[] {
  const out: ClaimRowInternal[] = []
  const seen = new Map<string, ClaimRowInternal>()
  for (const { sentAt, ...row } of rows) {
    const key = row.orderId ? `${row.orderId}:${new Date(sentAt).getTime()}` : null
    const into = key ? seen.get(key) : undefined
    if (!into) {
      const fresh = { ...row, orderId: null as string | null }
      if (key) seen.set(key, fresh)
      out.push(fresh)
      continue
    }
    into.orderId = row.orderId
    into.bookingIds.push(...row.bookingIds)
    into.registrationIds.push(...row.registrationIds)
    into.amountCents += row.amountCents
    into.payerIsPlayer = into.payerIsPlayer && row.payerIsPlayer
    into.playerName = `${into.playerName}, ${row.playerName}`
  }
  for (const row of out.filter((r) => r.orderId)) {
    const names = row.playerName.split(', ')
    row.playerName = playersText(names)
    row.whoText = whoText(row.playerName, row.payerName === names[0] ? null : row.payerName)
    row.text = CLAIMS_COPY.says.replace('{amount}', formatMoney(row.amountCents)).replace('{method}', PAY_METHOD_LABELS[row.sentMethod as 'venmo'] ?? row.sentMethod)
    row.markPaidConfirm = markPaidConfirm(row.playerName, row.amountCents, row.title)
    row.bookingId = null
    row.registrationId = null
  }
  return out
}
