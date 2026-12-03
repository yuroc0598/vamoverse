import { ERROR_REASONS, formatMoney, LEDGER_COPY, monthLabel, PAY_METHOD_LABELS } from '@/lib/format'
import { processingFeeCents, cardFeeNow } from '@/lib/fees'
import { eventDateRange } from '@/lib/events-format'
import { formatDateTime, zonedParts, zonedToUtc } from '@/lib/time'
import type { PayMethod } from '@/lib/pay-methods'
import type { Db } from '../../db'
import { AppError } from '../../errors'
import type { Actor } from '../users/accounts'
import { COACH_OWED_SQL, OWED_AMOUNT_SQL, OWED_SQL, PLAYER_OWES_SQL } from '../bookings/owed'
import { REG_OWED_SQL } from '../events/events'
import { fallbackZone, validTimeZone } from '../calendar/list'
import { playersText } from './orders'

export type LedgerState = 'due' | 'sent' | 'failed' | 'paid' | 'refunded'

export interface LedgerRow {
  id: string
  kind: 'order' | 'booking' | 'registration' | 'purchase' | 'payment'
  ref: string
  side: 'receive' | 'pay'
  amountCents: number
  amountText: string
  person: string
  title: string
  whenText: string
  at: Date
  state: LedgerState
  label: string
  method: PayMethod | null
}

export interface MoneyLedger {
  timezone: string
  pendingCount: number
  pending: LedgerRow[]
  completed: { month: string; monthText: string; rows: LedgerRow[] }[]
  nextBefore: string | null
}

const MONTHS_PER_PAGE = 6
const EVENT_CAP = 2000
const first = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] || ''
const signed = (cents: number) => `${cents < 0 ? '−' : '+'}${formatMoney(Math.abs(cents))}`
const method = (m: string | null | undefined): PayMethod | null => (m === 'card' || m === 'venmo' || m === 'zelle' || m === 'cash' ? m : null)
const methodLabel = (m: string) => PAY_METHOD_LABELS[m as PayMethod] ?? m

interface Member {
  kind: 'booking' | 'registration'
  id: string
  orderId: string | null
  role: 'pay' | 'receive'
  state: 'due' | 'sent' | 'failed' | 'held'
  method: string | null
  cardTiming: string | null
  baseCents: number
  priceCents: number
  feeShareCents: number | null
  sentCents: number | null
  sentMethod: string | null
  heldCents: number
  person: string
  player: string
  title: string
  whenText: string
  at: Date
}

interface PendingRaw {
  id: string; orderId: string | null; asPayer: boolean; asProvider: boolean; status: string; paymentStatus: string; payMethod: string | null; cardTiming: string | null
  base: number; price: number; feeShare: number | null; sentAt: Date | null; sentCents: number | null; sentMethod: string | null; heldCents: number
  providerName: string; payerName: string; isKid: boolean; player: string; title: string; startsAt: Date | null; timezone: string; firstDay: string | null; lastDay: string | null
}

async function pendingMembers(db: Db, actor: Actor): Promise<Member[]> {
  const bookings = await db.query<PendingRaw>(
    `SELECT b.id, b.order_id AS "orderId",
       ((b.booked_by_user_id = $1 OR pl.guardian_user_id = $1) AND ((${OWED_SQL} AND ${PLAYER_OWES_SQL}) OR (b.status = 'held' AND b.hold_expires_at > now()))) AS "asPayer",
       (b.provider_id = $2 AND ${COACH_OWED_SQL}) AS "asProvider",
       b.status, b.payment_status AS "paymentStatus", b.pay_method AS "payMethod", b.card_timing AS "cardTiming",
       ${OWED_AMOUNT_SQL} AS base, b.price_cents AS price, b.fee_share_cents AS "feeShare", b.sent_at AS "sentAt", b.sent_cents AS "sentCents", b.sent_method AS "sentMethod",
       (SELECT COALESCE(sum(x.amount_cents + x.processing_fee_cents), 0)::int FROM payments x WHERE x.booking_id = b.id AND x.status = 'pending' AND x.purpose <> 'card_setup') AS "heldCents",
       pu.display_name AS "providerName", ub.display_name AS "payerName", (pl.guardian_user_id IS NOT NULL) AS "isKid", b.player_name AS player, o.title,
       s.starts_at AS "startsAt", o.timezone, NULL::text AS "firstDay", NULL::text AS "lastDay"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
       JOIN providers pr ON pr.id = b.provider_id JOIN users pu ON pu.id = pr.user_id JOIN users ub ON ub.id = b.booked_by_user_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE (b.booked_by_user_id = $1 OR pl.guardian_user_id = $1 OR b.provider_id = $2)
       AND ((${OWED_SQL}) OR (b.status = 'held' AND b.hold_expires_at > now()))`, [actor.userId, actor.providerId ?? null])
  const registrations = await db.query<PendingRaw>(
    `SELECT r.id, r.order_id AS "orderId",
       ((r.booked_by_user_id = $1 OR pl.guardian_user_id = $1) AND (${REG_OWED_SQL} OR (r.status = 'held' AND r.hold_expires_at > now()))) AS "asPayer",
       (r.provider_id = $2 AND ${REG_OWED_SQL}) AS "asProvider",
       r.status, r.payment_status AS "paymentStatus", r.pay_method AS "payMethod", NULL::text AS "cardTiming",
       COALESCE(r.balance_due_cents, r.price_cents) AS base, r.price_cents AS price, r.fee_share_cents AS "feeShare", r.sent_at AS "sentAt", r.sent_cents AS "sentCents", r.sent_method AS "sentMethod",
       (SELECT COALESCE(sum(x.amount_cents + x.processing_fee_cents), 0)::int FROM payments x WHERE x.registration_id = r.id AND x.status = 'pending' AND x.purpose <> 'card_setup') AS "heldCents",
       pu.display_name AS "providerName", ub.display_name AS "payerName", (pl.guardian_user_id IS NOT NULL) AS "isKid", r.player_name AS player, e.title || ' · ' || o.label AS title,
       NULL::timestamptz AS "startsAt", e.timezone,
       (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY(o.day_ids)) AS "firstDay", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY(o.day_ids)) AS "lastDay"
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
       JOIN providers pr ON pr.id = r.provider_id JOIN users pu ON pu.id = pr.user_id JOIN users ub ON ub.id = r.booked_by_user_id LEFT JOIN players pl ON pl.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR pl.guardian_user_id = $1 OR r.provider_id = $2)
       AND (${REG_OWED_SQL} OR (r.status = 'held' AND r.hold_expires_at > now()))`, [actor.userId, actor.providerId ?? null])
  const members: Member[] = []
  const add = (kind: Member['kind'], raw: PendingRaw) => {
    const held = raw.status === 'held'
    const state: Member['state'] = held ? 'held' : raw.sentAt ? 'sent' : raw.paymentStatus === 'failed' ? 'failed' : 'due'
    const at = raw.startsAt ?? new Date(`${raw.firstDay ?? '1970-01-01'}T00:00:00Z`)
    const whenText = raw.startsAt ? formatDateTime(raw.startsAt, raw.timezone, { hour: undefined, minute: undefined }) : raw.firstDay && raw.lastDay ? eventDateRange(raw.firstDay, raw.lastDay) : ''
    const common = { kind, id: raw.id, orderId: raw.orderId, state, method: raw.payMethod, cardTiming: raw.cardTiming, baseCents: raw.base, priceCents: raw.price, feeShareCents: raw.feeShare, sentCents: raw.sentCents, sentMethod: raw.sentMethod, heldCents: raw.heldCents, player: raw.player, title: raw.title, whenText, at }
    if (raw.asPayer) members.push({ ...common, role: 'pay', person: first(raw.providerName) })
    if (raw.asProvider && !held) members.push({ ...common, role: 'receive', person: first(raw.payerName) })
  }
  bookings.forEach((r) => add('booking', r))
  registrations.forEach((r) => add('registration', r))
  return members
}

async function liveCounts(db: Db, orderIds: string[]): Promise<Map<string, number>> {
  if (!orderIds.length) return new Map()
  const rows = await db.query<{ orderId: string; n: number }>(
    `SELECT order_id AS "orderId", count(*)::int AS n FROM (
       SELECT order_id FROM bookings WHERE order_id = ANY($1) AND status IN ('confirmed','attended','late_cancelled','no_show','held')
       UNION ALL SELECT order_id FROM event_registrations WHERE order_id = ANY($1) AND status IN ('confirmed','held')) x GROUP BY order_id`, [orderIds])
  return new Map(rows.map((r) => [r.orderId, r.n]))
}

const payLater = (m: Member) => m.method === 'card' && (m.cardTiming === 'after_session' || m.cardTiming === 'day_before')

function memberCents(m: Member): number {
  if (m.role === 'receive') return m.state === 'sent' ? m.sentCents ?? m.baseCents : m.baseCents
  if (m.state === 'held') return m.heldCents
  if (m.state === 'sent') return m.sentCents ?? m.baseCents
  if (m.method !== 'card') return m.baseCents
  const fee = m.kind === 'booking' ? cardFeeNow(m.baseCents, { priceCents: m.priceCents, feeShareCents: m.feeShareCents }) : cardFeeNow(m.baseCents)
  return m.baseCents + fee
}

function pendingRow(group: Member[], orderId: string | null): LedgerRow {
  const lead = group[0]
  const pay = lead.role === 'pay'
  const state = lead.state === 'held' ? 'due' : lead.state
  const whole = orderId !== null && group.length > 1
  let cents = group.reduce((n, m) => n + memberCents(m), 0)
  if (whole && pay && lead.method === 'card' && lead.state !== 'held' && lead.state !== 'sent') cents = group.reduce((n, m) => n + m.baseCents, 0) + processingFeeCents(group.reduce((n, m) => n + m.baseCents, 0))
  const amountCents = pay ? -cents : cents
  const label = pay
    ? state === 'sent' ? LEDGER_COPY.iSent.replace('{amount}', formatMoney(cents)).replace('{person}', lead.person) : LEDGER_COPY.toPay
    : state === 'sent' ? LEDGER_COPY.sentWaiting.replace('{method}', methodLabel(lead.sentMethod ?? lead.method ?? 'venmo')) : LEDGER_COPY.waitingForPayment
  const names = pay || whole ? playersText([...new Set(group.map((m) => first(m.player)))]) : first(lead.player)
  const title = whole ? `${lead.title.split(' · ')[0]} · ${names}` : `${lead.title} · ${first(lead.player)}`
  return {
    id: whole ? `pending:order:${orderId}:${lead.role}` : `pending:${lead.kind}:${lead.id}:${lead.role}`,
    kind: whole ? 'order' : lead.kind, ref: whole ? orderId! : lead.id, side: pay ? 'pay' : 'receive',
    amountCents, amountText: signed(amountCents), person: lead.person, title, whenText: lead.whenText, at: lead.at, state, label, method: method(state === 'sent' ? lead.sentMethod ?? lead.method : lead.method),
  }
}

export interface PendingResult { rows: LedgerRow[]; omitted: number }

export async function pendingWithInventory(db: Db, actor: Actor): Promise<PendingResult> {
  const members = await pendingMembers(db, actor)
  const orderIds = [...new Set(members.flatMap((m) => (m.orderId ? [m.orderId] : [])))]
  const live = await liveCounts(db, orderIds)
  const byOrder = new Map<string, Member[]>()
  const single: Member[] = []
  for (const m of members) {
    if (!m.orderId) { single.push(m); continue }
    const key = `${m.orderId}:${m.role}`
    byOrder.set(key, [...(byOrder.get(key) ?? []), m])
  }
  const rows: LedgerRow[] = single.map((m) => pendingRow([m], null))
  let omitted = 0
  for (const [key, group] of byOrder) {
    const orderId = key.split(':')[0]
    const covers = group.length === live.get(orderId)
    const later = group.filter(payLater).length
    if (covers && later === group.length) {
      for (const m of group) rows.push(pendingRow([m], null))
    } else if (covers && later === 0 && group.every((m) => m.state === group[0].state && m.method === group[0].method)) {
      rows.push(pendingRow(group, group.length > 1 ? orderId : null))
    } else omitted += group.length
  }
  rows.sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))
  return { rows, omitted }
}

async function pendingRows(db: Db, actor: Actor): Promise<LedgerRow[]> {
  return (await pendingWithInventory(db, actor)).rows
}

interface MoneyEvent {
  rowId: string; key: string; at: Date; price: number; fee: number; method: string | null; providerId: string; payerId: string | null
  providerName: string; payerName: string | null; player: string | null; title: string | null; orderId: string | null; bookingId: string | null; registrationId: string | null; purchaseId: string | null
  startsAt: Date | null; timezone: string | null; firstDay: string | null; lastDay: string | null
}

const PAYMENT_FROM = `
  JOIN users u ON u.id = p.payer_user_id JOIN providers pr ON pr.id = p.provider_id JOIN users pu ON pu.id = pr.user_id
  LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN sessions s ON s.id = b.session_id LEFT JOIN offerings o ON o.id = b.offering_id
  LEFT JOIN event_registrations er ON er.id = p.registration_id LEFT JOIN events ev ON ev.id = er.event_id LEFT JOIN event_options eo ON eo.id = er.option_id
  LEFT JOIN package_purchases pp ON pp.id = p.package_purchase_id LEFT JOIN packages pk ON pk.id = pp.package_id`

const PAYMENT_COLUMNS = `
  COALESCE(p.order_id, p.checkout_lead_id, p.id) AS key, p.provider_id AS "providerId", p.payer_user_id AS "payerId", pu.display_name AS "providerName", u.display_name AS "payerName",
  COALESCE(b.player_name, er.player_name) AS player, COALESCE(o.title, ev.title || ' · ' || eo.label, pk.name) AS title, p.order_id AS "orderId", p.booking_id AS "bookingId",
  p.registration_id AS "registrationId", p.package_purchase_id AS "purchaseId", s.starts_at AS "startsAt", COALESCE(o.timezone, ev.timezone) AS timezone,
  (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY(eo.day_ids)) AS "firstDay", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY(eo.day_ids)) AS "lastDay"`

async function cardPayments(db: Db, actor: Actor, before: Date, cap: number): Promise<MoneyEvent[]> {
  return db.query<MoneyEvent>(
    `SELECT * FROM (SELECT p.id AS "rowId", p.paid_at AS at, p.amount_cents AS price, p.processing_fee_cents AS fee, 'card' AS method, ${PAYMENT_COLUMNS}
     FROM payments p ${PAYMENT_FROM}
     WHERE p.status IN ('succeeded','partially_refunded','refunded') AND p.paid_at IS NOT NULL AND p.purpose <> 'card_setup' AND p.paid_at < $3
       AND (p.payer_user_id = $1 OR p.provider_id = $2)) x ORDER BY at DESC, "rowId" LIMIT ${cap + 1}`, [actor.userId, actor.providerId ?? null, before])
}

async function cardRefunds(db: Db, actor: Actor, before: Date, cap: number): Promise<MoneyEvent[]> {
  return db.query<MoneyEvent>(
    `SELECT * FROM (SELECT r.id AS "rowId", r.refunded_at AS at, r.amount_cents AS price, r.processing_fee_cents AS fee, 'card' AS method, ${PAYMENT_COLUMNS}
     FROM payment_refunds r JOIN payments p ON p.id = r.payment_id ${PAYMENT_FROM}
     WHERE r.refunded_at < $3 AND (p.payer_user_id = $1 OR p.provider_id = $2)) x ORDER BY at DESC, "rowId" LIMIT ${cap + 1}`, [actor.userId, actor.providerId ?? null, before])
}

const DIRECT_FROM = (alias: string) => `
  LEFT JOIN bookings b ON b.id = ${alias}.booking_id LEFT JOIN sessions s ON s.id = b.session_id LEFT JOIN offerings o ON o.id = b.offering_id
  LEFT JOIN event_registrations er ON er.id = ${alias}.registration_id LEFT JOIN events ev ON ev.id = er.event_id LEFT JOIN event_options eo ON eo.id = er.option_id
  JOIN users u ON u.id = COALESCE(b.booked_by_user_id, er.booked_by_user_id) JOIN providers pr ON pr.id = ${alias}.provider_id JOIN users pu ON pu.id = pr.user_id`

const DIRECT_COLUMNS = (alias: string) => `
  COALESCE(b.order_id, er.order_id, ${alias}.id) AS key, ${alias}.provider_id AS "providerId", u.id AS "payerId", pu.display_name AS "providerName", u.display_name AS "payerName",
  COALESCE(b.player_name, er.player_name) AS player, COALESCE(o.title, ev.title || ' · ' || eo.label) AS title, COALESCE(b.order_id, er.order_id) AS "orderId", ${alias}.booking_id AS "bookingId",
  ${alias}.registration_id AS "registrationId", NULL::text AS "purchaseId", s.starts_at AS "startsAt", COALESCE(o.timezone, ev.timezone) AS timezone,
  (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY(eo.day_ids)) AS "firstDay", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY(eo.day_ids)) AS "lastDay"`

async function outsideReceipts(db: Db, actor: Actor, before: Date, cap: number): Promise<MoneyEvent[]> {
  return db.query<MoneyEvent>(
    `SELECT * FROM (SELECT x.id AS "rowId", x.received_at AS at, x.amount_cents AS price, 0 AS fee, COALESCE(x.method, 'cash') AS method, ${DIRECT_COLUMNS('x')}
     FROM outside_receipts x ${DIRECT_FROM('x')}
     WHERE x.reverses_id IS NULL AND x.amount_cents > 0 AND x.received_at < $3 AND NOT EXISTS (SELECT 1 FROM outside_receipts y WHERE y.reverses_id = x.id)
       AND (u.id = $1 OR x.provider_id = $2)) q ORDER BY at DESC, "rowId" LIMIT ${cap + 1}`, [actor.userId, actor.providerId ?? null, before])
}

async function directRefundsSent(db: Db, actor: Actor, before: Date, cap: number): Promise<MoneyEvent[]> {
  return db.query<MoneyEvent>(
    `SELECT * FROM (SELECT d.id AS "rowId", d.sent_at AS at, d.amount_cents AS price, 0 AS fee, d.method AS method, ${DIRECT_COLUMNS('d')}
     FROM refunds_due d ${DIRECT_FROM('d')}
     WHERE d.sent_at IS NOT NULL AND d.sent_at < $3 AND (u.id = $1 OR d.provider_id = $2)) q ORDER BY at DESC, "rowId" LIMIT ${cap + 1}`, [actor.userId, actor.providerId ?? null, before])
}

type Kind = 'pay' | 'outside' | 'refund' | 'directRefund'

function completedRows(events: MoneyEvent[], kind: Kind, actor: Actor): LedgerRow[] {
  const groups = new Map<string, MoneyEvent[]>()
  for (const e of events) {
    const key = kind === 'refund' || kind === 'directRefund' ? `${e.key}:${new Date(e.at).toISOString()}` : e.key
    groups.set(key, [...(groups.get(key) ?? []), e])
  }
  const out: LedgerRow[] = []
  for (const [key, list] of groups) {
    const lead = list[0]
    const price = list.reduce((n, e) => n + e.price, 0)
    const fee = list.reduce((n, e) => n + e.fee, 0)
    const names = [...new Set(list.flatMap((e) => (e.player ? [first(e.player)] : [])))]
    const orderId = list.find((e) => e.orderId)?.orderId ?? null
    const refKind: LedgerRow['kind'] = orderId ? 'order' : lead.purchaseId ? 'purchase' : lead.bookingId ? 'booking' : lead.registrationId ? 'registration' : 'payment'
    const ref = orderId ?? lead.purchaseId ?? lead.bookingId ?? lead.registrationId ?? lead.key
    const whenText = lead.startsAt && lead.timezone ? formatDateTime(lead.startsAt, lead.timezone, { hour: undefined, minute: undefined }) : lead.firstDay && lead.lastDay ? eventDateRange(lead.firstDay, lead.lastDay) : ''
    const title = [lead.title ?? '', names.length && !lead.purchaseId ? playersText(names) : ''].filter(Boolean).join(' · ')
    const m = method(lead.method)
    const sides: ('pay' | 'receive')[] = [...(lead.payerId === actor.userId ? ['pay' as const] : []), ...(actor.providerId && lead.providerId === actor.providerId ? ['receive' as const] : [])]
    for (const side of sides) {
      const payer = side === 'pay'
      let cents: number
      let state: LedgerState = 'paid'
      let label: string
      if (kind === 'pay') {
        cents = payer ? -(price + fee) : price
        label = payer ? LEDGER_COPY.paidByCard : LEDGER_COPY.received
      } else if (kind === 'outside') {
        cents = payer ? -price : price
        label = payer ? (m === 'cash' ? LEDGER_COPY.paidAtCourt : LEDGER_COPY.paidBy.replace('{method}', methodLabel(lead.method ?? 'cash'))) : LEDGER_COPY.received
      } else {
        state = 'refunded'
        cents = payer ? price + (kind === 'refund' ? fee : 0) : -price
        label = payer ? LEDGER_COPY.refundReceived : LEDGER_COPY.refundSent
      }
      out.push({
        id: `${kind}:${refKind}:${key}:${side}`, kind: refKind, ref, side, amountCents: cents, amountText: signed(cents),
        person: first(payer ? lead.providerName : lead.payerName), title, whenText, at: new Date(lead.at), state, label, method: m,
      })
    }
  }
  return out
}

export async function moneyLedger(db: Db, actor: Actor, input: { timezone?: string | null; before?: string | null }, opts: { eventCap?: number } = {}): Promise<MoneyLedger> {
  const cap = opts.eventCap ?? EVENT_CAP
  const timezone = validTimeZone(input.timezone) ?? (await fallbackZone(db, actor)) ?? 'UTC'
  const upperMonth = input.before ?? null
  const upper = upperMonth ? zonedToUtc(`${upperMonth}-01`, '00:00', timezone) : new Date(Date.now() + 2 * 86_400_000)
  const [pay, refund, outside, direct, pending] = await Promise.all([
    cardPayments(db, actor, upper, cap), cardRefunds(db, actor, upper, cap), outsideReceipts(db, actor, upper, cap), directRefundsSent(db, actor, upper, cap),
    upperMonth ? Promise.resolve<LedgerRow[]>([]) : pendingRows(db, actor),
  ])
  const truncated = [pay, refund, outside, direct].filter((list) => list.length > cap)
  const boundary = truncated.length ? Math.max(...truncated.map((list) => Math.min(...list.map((e) => new Date(e.at).getTime())))) : null
  const rows = [
    ...completedRows(pay.slice(0, cap), 'pay', actor), ...completedRows(outside.slice(0, cap), 'outside', actor),
    ...completedRows(refund.slice(0, cap), 'refund', actor), ...completedRows(direct.slice(0, cap), 'directRefund', actor),
  ]
  const byMonth = new Map<string, LedgerRow[]>()
  for (const r of rows) {
    const month = zonedParts(r.at, timezone).date.slice(0, 7)
    byMonth.set(month, [...(byMonth.get(month) ?? []), r])
  }
  const months = [...byMonth.keys()].sort().reverse()
  const whole = boundary === null ? months : months.filter((month) => zonedToUtc(`${month}-01`, '00:00', timezone).getTime() > boundary)
  if (boundary !== null && !whole.length && months.length) throw new AppError('unavailable', ERROR_REASONS.ledger_month_too_large, { reason: 'ledger_month_too_large' })
  const shown = whole.slice(0, MONTHS_PER_PAGE)
  const completed = shown.map((month) => ({
    month, monthText: monthLabel(month),
    rows: (byMonth.get(month) ?? []).sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id)),
  }))
  const more = months.length > shown.length || boundary !== null
  return { timezone, pendingCount: pending.length, pending, completed, nextBefore: more && shown.length ? shown[shown.length - 1] : null }
}
