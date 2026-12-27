import { paidFixes, type PaidFix } from './paid-fix'
import { countText, formatMoney, MONEY_ROW_COPY, PAY_METHOD_LABELS, PAYMENT_PURPOSE_LABELS, MONEY_LINE_LABELS } from '@/lib/format'
import { addDays, formatDateTime, zonedParts, zonedToUtc } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { requireProvider } from '../providers/profile'
import { feeLabel } from './plans'
import { whoText } from '../bookings/owed'

type MoneyRowType = 'payment' | 'refund' | 'dispute' | 'paid_outside' | 'sent_back'

export interface MoneyRow {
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
  detail: string | null
  whoText: string
  fix: PaidFix | null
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
  paidOutsideCount: number
  monthText: string
  feeLabel: string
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
  COALESCE(pp.name, pk.name), ev.title, initcap(replace(p.purpose, '_', ' ')))`
const PAYMENT_JOINS = `JOIN users u ON u.id = p.payer_user_id
  LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN offerings o ON o.id = b.offering_id LEFT JOIN sessions s ON s.id = b.session_id
  LEFT JOIN package_purchases pp ON pp.id = p.package_purchase_id LEFT JOIN packages pk ON pk.id = pp.package_id
  LEFT JOIN event_registrations er ON er.id = p.registration_id LEFT JOIN events ev ON ev.id = er.event_id
  LEFT JOIN players pl ON pl.id = COALESCE(b.player_id, er.player_id)`

interface RawRow extends Omit<MoneyRow, 'description' | 'detail' | 'whoText' | 'fix'> { description: string; sessionAt: Date | null; method: string | null; playerName: string; parentName: string | null }

export async function moneyRows(db: Db, providerId: string, tz: string, from: Date, to: Date): Promise<MoneyRow[]> {
  const raw = await db.query<RawRow>(
    `SELECT p.paid_at AS at, 'payment' AS type, p.id AS "paymentId", p.purpose, ${DESCRIPTION_SQL} AS description, s.starts_at AS "sessionAt",
       u.display_name AS "payerName", p.amount_cents AS "amountCents", p.processing_fee_cents AS "processingFeeCents", p.platform_fee_cents AS "platformFeeCents",
       p.amount_cents - p.platform_fee_cents AS "netCents", NULL AS method, COALESCE(b.player_name, er.player_name, u.display_name) AS "playerName", CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END AS "parentName"
     FROM payments p ${PAYMENT_JOINS}
     WHERE p.provider_id = $1 AND p.purpose <> 'card_setup' AND p.paid_at >= $2 AND p.paid_at < $3
     UNION ALL
     SELECT r.refunded_at, 'refund', p.id, p.purpose, ${DESCRIPTION_SQL}, s.starts_at, u.display_name,
       -r.amount_cents, -r.processing_fee_cents, -r.platform_fee_refunded_cents, -(r.amount_cents - r.platform_fee_refunded_cents), NULL, COALESCE(b.player_name, er.player_name, u.display_name), CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END
     FROM payment_refunds r JOIN payments p ON p.id = r.payment_id ${PAYMENT_JOINS}
     WHERE p.provider_id = $1 AND r.refunded_at >= $2 AND r.refunded_at < $3
     UNION ALL
     SELECT p.disputed_at, 'dispute', p.id, p.purpose, ${DESCRIPTION_SQL}, s.starts_at, u.display_name, p.amount_cents, 0, 0, 0, NULL, COALESCE(b.player_name, er.player_name, u.display_name), CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END
     FROM payments p ${PAYMENT_JOINS}
     WHERE p.provider_id = $1 AND p.disputed_at >= $2 AND p.disputed_at < $3
     UNION ALL
     SELECT rc.received_at, 'paid_outside', rc.id,
       CASE WHEN rc.registration_id IS NOT NULL THEN 'event' WHEN b.status = 'late_cancelled' THEN 'late_cancel_fee' WHEN b.status = 'no_show' THEN 'no_show_fee' ELSE 'booking' END,
       COALESCE(o.title, ev.title), s.starts_at, u.display_name, rc.amount_cents, 0, 0, rc.amount_cents, rc.method, COALESCE(b.player_name, er.player_name, u.display_name), CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END
     FROM outside_receipts rc LEFT JOIN bookings b ON b.id = rc.booking_id LEFT JOIN offerings o ON o.id = b.offering_id LEFT JOIN sessions s ON s.id = b.session_id
       LEFT JOIN event_registrations er ON er.id = rc.registration_id LEFT JOIN events ev ON ev.id = er.event_id
       JOIN users u ON u.id = COALESCE(b.booked_by_user_id, er.booked_by_user_id) LEFT JOIN players pl ON pl.id = COALESCE(b.player_id, er.player_id)
     WHERE rc.provider_id = $1 AND rc.received_at >= $2 AND rc.received_at < $3 AND rc.reverses_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = rc.id)
     UNION ALL
     SELECT d.sent_at, 'sent_back', NULL, CASE WHEN d.booking_id IS NULL THEN 'event' ELSE 'booking' END,
       COALESCE(o.title, ev.title), s.starts_at, u.display_name, -d.amount_cents, 0, 0, -d.amount_cents, d.method, COALESCE(b.player_name, er.player_name, u.display_name), CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END
     FROM refunds_due d LEFT JOIN bookings b ON b.id = d.booking_id LEFT JOIN offerings o ON o.id = b.offering_id LEFT JOIN sessions s ON s.id = b.session_id
       LEFT JOIN event_registrations er ON er.id = d.registration_id LEFT JOIN events ev ON ev.id = er.event_id
       JOIN users u ON u.id = COALESCE(b.booked_by_user_id, er.booked_by_user_id) LEFT JOIN players pl ON pl.id = COALESCE(b.player_id, er.player_id)
     WHERE d.provider_id = $1 AND d.sent_at >= $2 AND d.sent_at < $3
     ORDER BY 1, 2`, [providerId, from, to])
  const receiptIds = raw.filter((r) => r.type === 'paid_outside' && r.paymentId).map((r) => r.paymentId!)
  const targets = receiptIds.length ? await db.query<{ id: string; bookingId: string | null; registrationId: string | null }>(
    `SELECT id, booking_id AS "bookingId", registration_id AS "registrationId" FROM outside_receipts WHERE id = ANY($1)`, [receiptIds]) : []
  const byReceipt = new Map(targets.map((t) => [t.id, t]))
  const fixes = await paidFixes(db, { bookingIds: targets.flatMap((t) => (t.bookingId ? [t.bookingId] : [])), registrationIds: targets.flatMap((t) => (t.registrationId ? [t.registrationId] : [])) })
  return raw.map(({ sessionAt, method, playerName, parentName, ...r }) => ({
    ...r,
    paymentId: r.type === 'paid_outside' ? null : r.paymentId,
    fix: r.type === 'paid_outside' && r.paymentId ? fixes.get(byReceipt.get(r.paymentId)?.bookingId ?? byReceipt.get(r.paymentId)?.registrationId ?? '') ?? null : null,
    whoText: whoText(playerName, parentName),
    description: `${r.type === 'paid_outside' && (r.purpose === 'no_show_fee' || r.purpose === 'late_cancel_fee') ? `${PAYMENT_PURPOSE_LABELS[r.purpose]} · ` : ''}${sessionAt ? `${r.description} · ${formatDateTime(sessionAt, tz, { weekday: undefined, hour: undefined, minute: undefined })}` : r.description}`,
    detail: rowDetail(r.type, r.amountCents, r.processingFeeCents, method),
  }))
}

function rowDetail(type: MoneyRowType, amountCents: number, feeCents: number, method: string | null): string | null {
  const how = method && method in PAY_METHOD_LABELS ? PAY_METHOD_LABELS[method as keyof typeof PAY_METHOD_LABELS] : null
  if (type === 'refund') {
    const total = -(amountCents + feeCents)
    return feeCents ? MONEY_ROW_COPY.refundedWithFee.replace('{amount}', formatMoney(total)).replace('{fee}', formatMoney(-feeCents)) : MONEY_ROW_COPY.refunded.replace('{amount}', formatMoney(total))
  }
  if (type === 'dispute') return MONEY_ROW_COPY.disputed
  if (type === 'paid_outside') return how ? MONEY_ROW_COPY.markedPaidBy.replace('{method}', how) : MONEY_ROW_COPY.markedPaid
  if (type === 'sent_back') return how ? MONEY_ROW_COPY.sentBackBy.replace('{method}', how) : MONEY_ROW_COPY.sentBack
  return null
}

export function moneyTotals(rows: MoneyRow[]) {
  const sum = (types: MoneyRowType[], key: 'amountCents' | 'platformFeeCents' | 'processingFeeCents') => rows.filter((r) => types.includes(r.type)).reduce((n, r) => n + r[key], 0)
  const collectedCents = sum(['payment', 'paid_outside'], 'amountCents')
  const refundedCents = 0 - sum(['refund', 'sent_back'], 'amountCents')
  const platformFeesCents = sum(['payment', 'refund'], 'platformFeeCents')
  return {
    collectedCents, refundedCents, platformFeesCents, netCents: collectedCents - refundedCents - platformFeesCents,
    processingFeesCents: sum(['payment', 'refund'], 'processingFeeCents'),
    disputedCents: sum(['dispute'], 'amountCents'), paidOutsideCents: sum(['paid_outside'], 'amountCents'), paidOutsideCount: rows.filter((r) => r.type === 'paid_outside').length,
  }
}

export async function moneyMonth(db: Db, providerId: string, month: string): Promise<MoneyMonth> {
  if (!MONTH_PATTERN.test(month)) throw fail.badRequest('Use a month like 2026-11.')
  const provider = await requireProvider(db, providerId)
  const tz = provider.timezone
  const { from, to } = monthRange(month, tz)
  const rows = await moneyRows(db, providerId, tz, from, to)
  const sessions = await maybeOne<{ n: number }>(db,
    `SELECT count(*)::int AS n FROM sessions s
     WHERE s.provider_id = $1 AND s.starts_at >= $2 AND s.starts_at < $3 AND s.status <> 'cancelled'
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','attended','no_show'))`, [providerId, from, to])
  const first = await maybeOne<{ at: Date }>(db,
    `SELECT LEAST(pr.created_at, (SELECT min(p.paid_at) FROM payments p WHERE p.provider_id = pr.id),
       (SELECT min(r.refunded_at) FROM payment_refunds r JOIN payments p ON p.id = r.payment_id WHERE p.provider_id = pr.id)) AS at
     FROM providers pr WHERE pr.id = $1`, [providerId])
  return {
    month, timezone: tz, ...moneyTotals(rows), feeLabel: feeLabel(provider.plan),
    monthText: [countText(MONEY_LINE_LABELS.sessionsTaught, sessions?.n ?? 0),
      moneyTotals(rows).paidOutsideCount ? MONEY_LINE_LABELS.paidOutsideCount.replace('{n}', String(moneyTotals(rows).paidOutsideCount)).replace('{amount}', formatMoney(moneyTotals(rows).paidOutsideCents)) : null].filter(Boolean).join(' · '),
    sessionsCount: sessions?.n ?? 0,
    eventDaysCount: (await maybeOne<{ n: number }>(db,
      `SELECT count(*)::int AS n FROM event_days d JOIN events e ON e.id = d.event_id
       WHERE e.creator_provider_id = $1 AND d.status = 'scheduled' AND e.status IN ('published','completed') AND d.starts_at >= $2 AND d.starts_at < $3`, [providerId, from, to]))?.n ?? 0,
    firstMonth: zonedParts(new Date(first!.at), tz).date.slice(0, 7),
    rows,
  }
}

const TYPE_LABELS: Record<MoneyRowType, string> = { payment: 'Payment', refund: 'Refund', dispute: 'Dispute', paid_outside: 'Paid by cash, Venmo or Zelle', sent_back: 'Sent back by cash, Venmo or Zelle' }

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
      dollars(r.type === 'dispute' ? 0 : r.netCents), cell(r.paymentId ?? '', false),
    ].join(','))
  }
  return { filename: `vamoverse-${month}.csv`, csv: `${lines.join('\r\n')}\r\n` }
}

export const monthOf = (date: string) => date.slice(0, 7)
export const previousMonthOf = (month: string) => monthOf(addDays(`${month}-01`, -1))
