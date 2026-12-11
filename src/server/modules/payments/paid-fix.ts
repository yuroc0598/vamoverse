import { lessonWhat, PAID_FIX_COPY } from '@/lib/format'
import { PAY_METHODS } from '@/lib/pay-methods'
import { fail } from '../../errors'
import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import { payDeadlineSql } from '../bookings/owed'

export type OutsideMethod = 'cash' | 'venmo' | 'zelle'

export const outsideMethods = (methods: readonly string[]): OutsideMethod[] => PAY_METHODS.filter((m): m is OutsideMethod => m !== 'card' && methods.includes(m))

export const markPaidWaysFor = (methods: readonly string[], cardTrouble: boolean): OutsideMethod[] =>
  outsideMethods(methods).length || !cardTrouble ? outsideMethods(methods) : outsideMethods(['venmo', 'zelle', 'cash'])

export function checkOutsideMethod(methods: readonly string[], method: string | null, cardTrouble = false): void {
  const allowed = markPaidWaysFor(methods, cardTrouble)
  if (!allowed.length) throw fail.badRequest('This only takes card payments, so it can’t be marked paid another way.', { reason: 'card_only' })
  if (method && !allowed.includes(method as OutsideMethod)) throw fail.badRequest('That way to pay isn’t offered here.', { reason: 'method_not_accepted', method })
}

export interface PaidFix {
  target: { bookingId: string } | { registrationId: string }
  methods: OutsideMethod[]
  current: OutsideMethod | null
  changeLabel: string
  notPaidLabel: string
  notPaidConfirm: string
}

interface Row { id: string; methods: string[]; current: string | null; what: string; startsAt: Date | null; timezone: string; payer: string; reminds: boolean }

const view = (target: PaidFix['target'], r: Row): PaidFix => ({
  target,
  methods: outsideMethods(r.methods),
  current: r.current === 'cash' || r.current === 'venmo' || r.current === 'zelle' ? r.current : null,
  changeLabel: PAID_FIX_COPY.change,
  notPaidLabel: PAID_FIX_COPY.notPaid,
  notPaidConfirm: (r.reminds ? PAID_FIX_COPY.notPaidConfirmReminders : PAID_FIX_COPY.notPaidConfirm).replace('{what}', r.startsAt ? lessonWhat(r.what, r.startsAt, r.timezone) : r.what).replace('{name}', r.payer),
})

export async function paidFixes(db: Db, ids: { bookingIds?: string[]; registrationIds?: string[] }): Promise<Map<string, PaidFix>> {
  const out = new Map<string, PaidFix>()
  if (ids.bookingIds?.length) {
    const rows = await db.query<Row>(
      `SELECT b.id, o.pay_methods AS methods, b.pay_method AS current, b.player_name || '’s ' || o.title AS what, s.starts_at AS "startsAt", o.timezone, u.display_name AS payer,
         (${payDeadlineSql('make_interval(hours => pr.cancel_window_hours)')} <= $2::timestamptz) AS reminds
       FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN users u ON u.id = b.booked_by_user_id JOIN providers pr ON pr.id = b.provider_id
       WHERE b.id = ANY($1) AND b.payment_status = 'paid_external' AND NOT EXISTS (SELECT 1 FROM refunds_due d WHERE d.booking_id = b.id)`, [ids.bookingIds, businessNow()])
    for (const r of rows) out.set(r.id, view({ bookingId: r.id }, r))
  }
  if (ids.registrationIds?.length) {
    const rows = await db.query<Row>(
      `SELECT r.id, e.pay_methods AS methods, r.pay_method AS current, r.player_name || '’s ' || e.title AS what, NULL AS "startsAt", e.timezone, u.display_name AS payer, false AS reminds
       FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN users u ON u.id = r.booked_by_user_id
       WHERE r.id = ANY($1) AND r.payment_status = 'paid_external' AND NOT EXISTS (SELECT 1 FROM refunds_due d WHERE d.registration_id = r.id)`, [ids.registrationIds])
    for (const r of rows) out.set(r.id, view({ registrationId: r.id }, r))
  }
  return out
}

export async function markPaidWays(db: Db, ids: { bookingIds: string[]; registrationIds: string[] }): Promise<Map<string, { markPaidMethods: OutsideMethod[]; markPaidMethod: OutsideMethod | null }>> {
  const rows = await db.query<{ key: string; methods: string[]; method: string | null; trouble: boolean }>(
    `SELECT 'b:' || b.id AS key, o.pay_methods AS methods, COALESCE(b.sent_method, b.pay_method) AS method,
       (b.payment_status IN ('failed','charging') OR (b.pay_method = 'card' AND s.starts_at <= $3::timestamptz)) AS trouble
     FROM bookings b JOIN offerings o ON o.id = b.offering_id JOIN sessions s ON s.id = b.session_id WHERE b.id = ANY($1)
     UNION ALL
     SELECT 'r:' || r.id, e.pay_methods, COALESCE(r.sent_method, r.pay_method), r.payment_status = 'failed'
     FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = ANY($2)`, [ids.bookingIds, ids.registrationIds, businessNow()])
  return new Map(rows.map((r) => {
    const ways = markPaidWaysFor(r.methods, r.trouble)
    return [r.key, { markPaidMethods: ways, markPaidMethod: ways.find((m) => m === r.method) ?? null }]
  }))
}
