import { CLAIMS_COPY, formatMoney, lessonWhat, markPaidConfirm, PAY_METHOD_LABELS } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { eventDateRange } from '@/lib/events-format'
import type { Db } from '../../db'
import { whoText } from '../bookings/owed'
import { outsideMethods, type OutsideMethod } from './paid-fix'

export interface ClaimRow {
  bookingId: string | null
  registrationId: string | null
  sessionId: string | null
  eventId: string | null
  playerName: string
  payerName: string
  whoText: string
  title: string
  whenText: string
  text: string
  amountCents: number
  markPaidConfirm: string
  markPaidMethods: OutsideMethod[]
  markPaidMethod: OutsideMethod | null
}

export async function openClaims(db: Db, providerId: string): Promise<{ title: string; rows: ClaimRow[] } | null> {
  const lessons = await db.query<{ id: string; sessionId: string; playerName: string; payerName: string | null; title: string; startsAt: Date; timezone: string; cents: number; method: 'venmo' | 'zelle'; methods: string[] }>(
    `SELECT b.id, b.session_id AS "sessionId", b.player_name AS "playerName", CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END AS "payerName",
       o.title, s.starts_at AS "startsAt", o.timezone, COALESCE(b.sent_cents, b.price_cents) AS cents, b.sent_method AS method, o.pay_methods AS methods
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN users u ON u.id = b.booked_by_user_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE b.provider_id = $1 AND b.sent_at IS NOT NULL AND b.not_received_at IS NULL AND b.payment_status IN ('due','failed')
       AND b.status IN ('confirmed','attended','late_cancelled','no_show') ORDER BY s.starts_at`, [providerId])
  const camps = await db.query<{ id: string; eventId: string; playerName: string; payerName: string | null; title: string; label: string; startDate: string | null; endDate: string | null; cents: number; method: 'venmo' | 'zelle'; methods: string[] }>(
    `SELECT r.id, r.event_id AS "eventId", r.player_name AS "playerName", CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END AS "payerName",
       e.title, o.label, (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY(o.day_ids)) AS "startDate", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY(o.day_ids)) AS "endDate",
       COALESCE(r.sent_cents, r.price_cents) AS cents, r.sent_method AS method, e.pay_methods AS methods
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
     JOIN users u ON u.id = r.booked_by_user_id LEFT JOIN players pl ON pl.id = r.player_id
     WHERE e.creator_provider_id = $1 AND r.sent_at IS NOT NULL AND r.not_received_at IS NULL AND r.payment_status IN ('due','failed') AND r.status = 'confirmed'
     ORDER BY 7`, [providerId])
  const said = (cents: number, method: string) => CLAIMS_COPY.says.replace('{amount}', formatMoney(cents)).replace('{method}', PAY_METHOD_LABELS[method as 'venmo'] ?? method)
  const rows: ClaimRow[] = [
    ...lessons.map((l) => ({
      bookingId: l.id, registrationId: null, sessionId: l.sessionId, eventId: null, playerName: l.playerName, payerName: l.payerName ?? l.playerName, whoText: whoText(l.playerName, l.payerName), title: l.title,
      whenText: formatDateTime(l.startsAt, l.timezone, { hour: undefined, minute: undefined }), text: said(l.cents, l.method), amountCents: l.cents,
      markPaidConfirm: markPaidConfirm(l.playerName, l.cents, lessonWhat(l.title, l.startsAt, l.timezone)),
      markPaidMethods: outsideMethods(l.methods), markPaidMethod: outsideMethods(l.methods).find((m) => m === l.method) ?? null,
    })),
    ...camps.map((c) => ({
      bookingId: null, registrationId: c.id, sessionId: null, eventId: c.eventId, playerName: c.playerName, payerName: c.payerName ?? c.playerName, whoText: whoText(c.playerName, c.payerName), title: `${c.title} · ${c.label}`,
      whenText: c.startDate && c.endDate ? eventDateRange(c.startDate, c.endDate) : '', text: said(c.cents, c.method), amountCents: c.cents,
      markPaidConfirm: markPaidConfirm(c.playerName, c.cents, c.title),
      markPaidMethods: outsideMethods(c.methods), markPaidMethod: outsideMethods(c.methods).find((m) => m === c.method) ?? null,
    })),
  ]
  return rows.length ? { title: CLAIMS_COPY.title.replace('{n}', String(rows.length)), rows } : null
}
