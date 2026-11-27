import { PAYMENT_PURPOSE_LABELS } from '@/lib/format'
import { addDays, formatDateTime, zonedParts, zonedToUtc } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { requireProvider } from '../providers/profile'

type MoneyRowType = 'payment' | 'refund' | 'dispute' | 'paid_outside'

interface MoneyRow {
  at: Date
  type: MoneyRowType
  paymentId: string | null
  purpose: string
  description: string
  payerName: string
  amountCents: number
  processingFeeCents: number
  platformFeeCents: number
  netCents: number
}

export interface MoneyMonth {
  month: string
  timezone: string
  collectedCents: number
  refundedCents: number
  platformFeesCents: number
  processingFeesCents: number
  netCents: number
  disputedCents: number
  paidOutsideCents: number
  sessionsCount: number
  eventDaysCount: number
  firstMonth: string
  rows: MoneyRow[]
}

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

function monthRange(month: string, timeZone: string): { from: Date; to: Date } {
  return { from: zonedToUtc(`${month}-01`, '00:00', timeZone), to: zonedToUtc(`${nextMonth(month)}-01`, '00:00', timeZone) }
}

const DESCRIPTION_SQL = `COALESCE(
  CASE WHEN p.purpose IN ('late_cancel_fee','no_show_fee') THEN o.title || ' · ' || CASE p.purpose WHEN 'late_cancel_fee' THEN 'late-cancel fee' ELSE 'no-show fee' END
       ELSE o.title END,
  pk.name, ev.title || ' · ' || er.player_name, initcap(replace(p.purpose, '_', ' ')))`
const PAYMENT_JOINS = `JOIN users u ON u.id = p.payer_user_id
  LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN offerings o ON o.id = b.offering_id LEFT JOIN sessions s ON s.id = b.session_id
  LEFT JOIN package_purchases pp ON pp.id = p.package_purchase_id LEFT JOIN packages pk ON pk.id = pp.package_id
  LEFT JOIN event_registrations er ON er.id = p.registration_id LEFT JOIN events ev ON ev.id = er.event_id`

interface RawRow extends Omit<MoneyRow, 'description'> { description: string; sessionAt: Date | null }

export async function moneyMonth(db: Db, providerId: string, month: string): Promise<MoneyMonth> {
  if (!MONTH_PATTERN.test(month)) throw fail.badRequest('Use a month like 2026-11.')
  const provider = await requireProvider(db, providerId)
  const tz = provider.timezone
  const { from, to } = monthRange(month, tz)
  const raw = await db.query<RawRow>(
    `SELECT p.paid_at AS at, 'payment' AS type, p.id AS "paymentId", p.purpose, ${DESCRIPTION_SQL} AS description, s.starts_at AS "sessionAt",
       u.display_name AS "payerName", p.amount_cents AS "amountCents", p.processing_fee_cents AS "processingFeeCents", p.platform_fee_cents AS "platformFeeCents",
       p.amount_cents - p.platform_fee_cents AS "netCents"
     FROM payments p ${PAYMENT_JOINS}
     WHERE p.provider_id = $1 AND p.purpose <> 'card_setup' AND p.paid_at >= $2 AND p.paid_at < $3
     UNION ALL
     SELECT r.refunded_at, 'refund', p.id, p.purpose, ${DESCRIPTION_SQL}, s.starts_at, u.display_name,
       -r.amount_cents, -r.processing_fee_cents, -r.platform_fee_refunded_cents, -(r.amount_cents - r.platform_fee_refunded_cents)
     FROM payment_refunds r JOIN payments p ON p.id = r.payment_id ${PAYMENT_JOINS}
     WHERE p.provider_id = $1 AND r.refunded_at >= $2 AND r.refunded_at < $3
     UNION ALL
     SELECT p.disputed_at, 'dispute', p.id, p.purpose, ${DESCRIPTION_SQL}, s.starts_at, u.display_name, p.amount_cents, 0, 0, 0
     FROM payments p ${PAYMENT_JOINS}
     WHERE p.provider_id = $1 AND p.disputed_at >= $2 AND p.disputed_at < $3
     UNION ALL
     SELECT b.paid_external_at, 'paid_outside', NULL,
       CASE b.status WHEN 'late_cancelled' THEN 'late_cancel_fee' WHEN 'no_show' THEN 'no_show_fee' ELSE 'booking' END,
       o.title, s.starts_at, u.display_name, COALESCE(b.balance_due_cents, b.price_cents), 0, 0, 0
     FROM bookings b JOIN offerings o ON o.id = b.offering_id JOIN sessions s ON s.id = b.session_id JOIN users u ON u.id = b.booked_by_user_id
     WHERE b.provider_id = $1 AND b.paid_external_at >= $2 AND b.paid_external_at < $3
     UNION ALL
     SELECT r.paid_external_at, 'paid_outside', NULL, 'event', ev.title || ' · ' || r.player_name, NULL, u.display_name,
       COALESCE(r.balance_due_cents, r.price_cents), 0, 0, 0
     FROM event_registrations r JOIN events ev ON ev.id = r.event_id JOIN users u ON u.id = r.booked_by_user_id
     WHERE r.provider_id = $1 AND r.paid_external_at >= $2 AND r.paid_external_at < $3
     ORDER BY 1, 2`, [providerId, from, to])
  const rows: MoneyRow[] = raw.map(({ sessionAt, ...r }) => ({
    ...r,
    description: sessionAt ? `${r.description} · ${formatDateTime(sessionAt, tz, { weekday: undefined, hour: undefined, minute: undefined })}` : r.description,
  }))
  const sum = (type: MoneyRowType, key: 'amountCents' | 'platformFeeCents' | 'processingFeeCents') => rows.filter((r) => r.type === type).reduce((n, r) => n + r[key], 0)
  const collectedCents = sum('payment', 'amountCents')
  const refundedCents = 0 - sum('refund', 'amountCents')
  const platformFeesCents = sum('payment', 'platformFeeCents') + sum('refund', 'platformFeeCents')
  const sessions = await maybeOne<{ n: number }>(db,
    `SELECT count(*)::int AS n FROM sessions s
     WHERE s.provider_id = $1 AND s.starts_at >= $2 AND s.starts_at < $3 AND s.status <> 'cancelled'
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ('attended','no_show'))`, [providerId, from, to])
  const first = await maybeOne<{ at: Date }>(db,
    `SELECT LEAST(pr.created_at, (SELECT min(p.paid_at) FROM payments p WHERE p.provider_id = pr.id),
       (SELECT min(r.refunded_at) FROM payment_refunds r JOIN payments p ON p.id = r.payment_id WHERE p.provider_id = pr.id)) AS at
     FROM providers pr WHERE pr.id = $1`, [providerId])
  return {
    month, timezone: tz,
    collectedCents, refundedCents, platformFeesCents, netCents: collectedCents - refundedCents - platformFeesCents,
    processingFeesCents: sum('payment', 'processingFeeCents') + sum('refund', 'processingFeeCents'),
    disputedCents: sum('dispute', 'amountCents'), paidOutsideCents: sum('paid_outside', 'amountCents'),
    sessionsCount: sessions?.n ?? 0,
    eventDaysCount: (await maybeOne<{ n: number }>(db,
      `SELECT count(*)::int AS n FROM event_days d JOIN events e ON e.id = d.event_id
       WHERE e.creator_provider_id = $1 AND d.status = 'scheduled' AND e.status IN ('published','completed') AND d.starts_at >= $2 AND d.starts_at < $3`, [providerId, from, to]))?.n ?? 0,
    firstMonth: zonedParts(new Date(first!.at), tz).date.slice(0, 7),
    rows,
  }
}

const TYPE_LABELS: Record<MoneyRowType, string> = { payment: 'Payment', refund: 'Refund', dispute: 'Dispute', paid_outside: 'Paid outside the app' }

function cell(value: string, text = true): string {
  const safe = text && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

const dollars = (cents: number) => `${cents < 0 ? '-' : ''}${(Math.abs(cents) / 100).toFixed(2)}`

export async function moneyMonthCsv(db: Db, providerId: string, month: string): Promise<{ filename: string; csv: string }> {
  const report = await moneyMonth(db, providerId, month)
  const local = (at: Date) => {
    const parts = zonedParts(new Date(at), report.timezone)
    return `${parts.date} ${parts.time}`
  }
  const lines = [['Date', 'Type', 'Description', 'Payer', 'Purpose', 'Price', 'Processing fee', 'Platform fee', 'Net', 'Payment ID'].join(',')]
  for (const r of report.rows) {
    lines.push([
      cell(local(r.at), false), cell(TYPE_LABELS[r.type]), cell(r.description), cell(r.payerName),
      cell(PAYMENT_PURPOSE_LABELS[r.purpose] ?? r.purpose), dollars(r.amountCents), dollars(r.processingFeeCents), dollars(r.platformFeeCents),
      dollars(r.type === 'payment' || r.type === 'refund' ? r.netCents : 0), cell(r.paymentId ?? '', false),
    ].join(','))
  }
  return { filename: `vamoverse-${month}.csv`, csv: `${lines.join('\r\n')}\r\n` }
}

export const monthOf = (date: string) => date.slice(0, 7)
export const previousMonthOf = (month: string) => monthOf(addDays(`${month}-01`, -1))
