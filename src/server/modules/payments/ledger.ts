import { ERROR_REASONS, formatMoney, LEDGER_COPY, monthLabel, PAY_METHOD_LABELS } from '@/lib/format'
import { cardFeeNow, processingFeeCents } from '@/lib/fees'
import { eventDateRange } from '@/lib/events-format'
import { formatDateTime, zonedParts, zonedToUtc } from '@/lib/time'
import type { PayMethod } from '@/lib/pay-methods'
import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import { AppError } from '../../errors'
import type { Actor } from '../users/accounts'
import { fallbackZone, validTimeZone } from '../calendar/list'
import { remindedText } from '../bookings/owed'
import { playersText } from './orders'
import { issueMessageRef } from './message-ref'
import { pendingGroups, type StatusAction, type StatusDestination, type StatusGroup } from './order-status'
import { campDayViewPath } from '../events/events'
import { regDaysSql } from '../events/coverage'
import { paidFixes, type PaidFix } from './paid-fix'

export type LedgerState = 'due' | 'sent' | 'failed' | 'paid' | 'refunded'

export interface LedgerRow {
  id: string
  kind: 'order' | 'booking' | 'registration' | 'purchase' | 'payment'
  ref: string
  side: 'receive' | 'pay'
  amountCents: number
  amountText: string
  person: string
  what: string
  photoUrl: string | null
  title: string
  whenText: string
  dateText: string
  at: Date
  state: LedgerState
  label: string
  method: PayMethod | null
  remindedText: string | null
  actions: StatusAction[]
  destination: StatusDestination | null
  group?: true
  messageRef?: string
}

export interface MoneyLedger {
  timezone: string
  pendingCount: number
  pendingIncomplete: boolean
  pending: LedgerRow[]
  completed: { month: string; monthText: string; rows: LedgerRow[] }[]
  nextBefore: string | null
}

const MONTHS_PER_PAGE = 6
const counterpart = new WeakMap<LedgerRow, string>()
const counterparts = new WeakMap<LedgerRow, Set<string>>()

export function distinctPerson(people: Iterable<string>): string | null {
  const all = new Set(people)
  if (all.size !== 1) return null
  const [only] = all
  return only ? only : null
}

export function soleCounterpart(row: LedgerRow): string | null {
  const people = counterparts.get(row)
  return people ? distinctPerson(people) : null
}

export function messageableCounterpart(row: LedgerRow, viewer: string): string | null {
  if (row.kind === 'purchase' || row.kind === 'payment') return null
  const person = soleCounterpart(row)
  return person && person !== viewer ? person : null
}

const NO_TIME: Intl.DateTimeFormatOptions = { hour: undefined, minute: undefined }
function calendarDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
}
export function occurrenceDate(e: { startsAt: Date | null; timezone: string | null; firstDay: string | null }, fallback: Date, zone: string): string {
  if (e.startsAt && e.timezone) return formatDateTime(e.startsAt, e.timezone, NO_TIME)
  if (e.firstDay) return calendarDay(e.firstDay)
  return formatDateTime(fallback, zone, NO_TIME)
}
const EVENT_CAP = 2000
const first = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] || ''
const signed = (cents: number) => `${cents < 0 ? '−' : '+'}${formatMoney(Math.abs(cents))}`
const method = (m: string | null | undefined): PayMethod | null => (m === 'card' || m === 'venmo' || m === 'zelle' || m === 'cash' ? m : null)
const methodLabel = (m: string) => PAY_METHOD_LABELS[m as PayMethod] ?? m

function fixActions(fix: PaidFix): StatusAction[] {
  const booking = 'bookingId' in fix.target
  const input: Record<string, string> = { ...fix.target }
  const ns = booking ? 'bookings' : 'events'
  const others = fix.methods.filter((m) => m !== fix.current)
  const out: StatusAction[] = []
  if (others.length) out.push({ key: 'changePaid', command: `${ns}.changePaid`, input, methods: others })
  out.push({ key: 'markNotPaid', command: `${ns}.markNotPaid`, input, confirm: fix.notPaidConfirm })
  return out
}

async function withCampReminders(db: Db, rows: LedgerRow[]): Promise<void> {
  const camp = rows.filter((r) => r.side === 'receive' && r.kind === 'registration' && r.state !== 'sent')
  if (!camp.length) return
  const found = await db.query<{ id: string; at: Date | null; timezone: string }>(
    `SELECT r.id, (SELECT max(p.sent_at) FROM payment_reminders p WHERE p.registration_id = r.id AND p.kind = 'manual' AND NOT p.skipped) AS at, e.timezone
     FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = ANY($1::text[]) AND e.kind = 'camp' AND r.order_id IS NULL`, [camp.map((r) => r.ref)])
  for (const row of camp) {
    const reminded = found.find((f) => f.id === row.ref)
    row.remindedText = reminded?.at ? remindedText(reminded.at, reminded.timezone) : null
  }
}

async function withPaidFixes(db: Db, rows: LedgerRow[]): Promise<void> {
  const single = rows.filter((r) => r.id.startsWith('outside:') && r.side === 'receive' && (r.kind === 'booking' || r.kind === 'registration'))
  if (!single.length) return
  const fixes = await paidFixes(db, { bookingIds: single.filter((r) => r.kind === 'booking').map((r) => r.ref), registrationIds: single.filter((r) => r.kind === 'registration').map((r) => r.ref) })
  for (const row of single) {
    const fix = fixes.get(row.ref)
    if (fix) row.actions = fixActions(fix)
  }
}

function pendingRow(group: StatusGroup): LedgerRow {
  const { status, members } = group
  const lead = members[0]
  const pay = status.side === 'pay'
  const whole = status.scope === 'order'
  const amountCents = pay ? -status.amountCents : status.amountCents
  const names = pay || whole ? playersText([...new Set(members.map((m) => first(m.player)))]) : first(lead.player)
  const title = lead.kind === 'purchase' ? lead.title : whole ? `${lead.title.split(' · ')[0]} · ${names}` : `${lead.title} · ${first(lead.player)}`
  const what = lead.kind === 'purchase' ? lead.title : lead.kind === 'registration' ? lead.eventTitle ?? '' : lead.title
  const reportedCents = members.reduce((sum, member) => sum + (member.sentCents ?? member.baseCents), 0)
  let feeCents = 0
  if (pay && lead.method === 'card' && members.every((m) => m.state === 'due' || m.state === 'failed' || m.state === 'held')) {
    feeCents = whole
      ? processingFeeCents(members.reduce((n, m) => n + m.baseCents, 0))
      : members.reduce((n, m) => n + (m.method === 'card' ? cardFeeNow(m.baseCents, m.kind === 'booking' ? m : null) : 0), 0)
  }
  const label = (!pay && status.state === 'sent'
    ? LEDGER_COPY.reportedPaid.replace('{person}', status.person).replace('{amount}', formatMoney(reportedCents))
    : status.label)
    + (feeCents > 0 ? LEDGER_COPY.inclFee.replace('{fee}', formatMoney(feeCents)) : '')
  const row: LedgerRow = {
    id: whole ? `pending:order:${status.ref}:${lead.role}` : `pending:${lead.kind}:${lead.id}:${lead.role}`,
    kind: status.scope, ref: status.ref, side: status.side,
    amountCents, amountText: signed(amountCents), person: status.person, what, photoUrl: null, title, whenText: lead.whenText, dateText: occurrenceDate(lead, lead.at, lead.providerZone), at: lead.at, state: status.state, label, method: status.method,
    remindedText: null,
    actions: group.actions, destination: group.destination,
  }
  if (allGroup(members)) row.group = true
  counterpart.set(row, lead.counterpartUserId)
  counterparts.set(row, new Set(members.map((m) => m.counterpartUserId || '')))
  return row
}

export interface PendingResult { rows: LedgerRow[]; omitted: number }

export async function pendingWithInventory(db: Db, actor: Actor): Promise<PendingResult> {
  const { groups, omitted } = await pendingGroups(db, actor, undefined, { early: true })
  const rows = groups.map(pendingRow).sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))
  return { rows, omitted }
}

interface MoneyEvent {
  rowId: string; key: string; at: Date; price: number; fee: number; method: string | null; providerId: string; payerId: string | null
  providerName: string; payerName: string | null; providerUserId: string; what: string | null; player: string | null; title: string | null; orderId: string | null; bookingId: string | null; registrationId: string | null; purchaseId: string | null
  startsAt: Date | null; timezone: string | null; firstDay: string | null; lastDay: string | null; isGroup: boolean | null
}

const GROUP_SQL = `CASE WHEN o.id IS NOT NULL THEN o.kind IN ('group', 'semi_private') WHEN ev.id IS NOT NULL THEN ev.kind IN ('camp', 'match') END`

export const allGroup = (members: { isGroup: boolean | null }[]): boolean => members.length > 0 && members.every((m) => m.isGroup === true)

const PAYMENT_FROM = `
  JOIN users u ON u.id = p.payer_user_id JOIN providers pr ON pr.id = p.provider_id JOIN users pu ON pu.id = pr.user_id
  LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN sessions s ON s.id = b.session_id LEFT JOIN offerings o ON o.id = b.offering_id
  LEFT JOIN event_registrations er ON er.id = p.registration_id LEFT JOIN events ev ON ev.id = er.event_id LEFT JOIN event_options eo ON eo.id = er.option_id
  LEFT JOIN package_purchases pp ON pp.id = p.package_purchase_id LEFT JOIN packages pk ON pk.id = pp.package_id`

const PAYMENT_COLUMNS = `
  COALESCE(p.order_id, p.checkout_lead_id, p.id) AS key, p.provider_id AS "providerId", p.payer_user_id AS "payerId", pu.display_name AS "providerName", u.display_name AS "payerName",
  COALESCE(b.player_name, er.player_name) AS player, COALESCE(o.title, ev.title || ' · ' || eo.label, pp.name, pk.name) AS title, COALESCE(o.title, ev.title, pp.name, pk.name) AS what, pu.id AS "providerUserId", p.order_id AS "orderId", p.booking_id AS "bookingId",
  p.registration_id AS "registrationId", p.package_purchase_id AS "purchaseId", s.starts_at AS "startsAt", COALESCE(o.timezone, ev.timezone) AS timezone,
  (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY(${regDaysSql('er', 'eo')})) AS "firstDay", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY(${regDaysSql('er', 'eo')})) AS "lastDay",
  ${GROUP_SQL} AS "isGroup"`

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
  COALESCE(b.player_name, er.player_name) AS player, COALESCE(o.title, ev.title || ' · ' || eo.label) AS title, COALESCE(o.title, ev.title) AS what, pu.id AS "providerUserId", COALESCE(b.order_id, er.order_id) AS "orderId", ${alias}.booking_id AS "bookingId",
  ${alias}.registration_id AS "registrationId", NULL::text AS "purchaseId", s.starts_at AS "startsAt", COALESCE(o.timezone, ev.timezone) AS timezone,
  (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY(${regDaysSql('er', 'eo')})) AS "firstDay", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY(${regDaysSql('er', 'eo')})) AS "lastDay",
  ${GROUP_SQL} AS "isGroup"`

async function outsideReceipts(db: Db, actor: Actor, before: Date, cap: number): Promise<MoneyEvent[]> {
  return db.query<MoneyEvent>(
    `SELECT * FROM (SELECT x.id AS "rowId", x.received_at AS at, x.amount_cents AS price, 0 AS fee, COALESCE(x.method, 'cash') AS method, ${DIRECT_COLUMNS('x')}
     FROM outside_receipts x ${DIRECT_FROM('x')}
     WHERE x.reverses_id IS NULL AND x.amount_cents > 0 AND x.received_at < $3 AND NOT EXISTS (SELECT 1 FROM outside_receipts y WHERE y.reverses_id = x.id)
       AND (u.id = $1 OR x.provider_id = $2)) q ORDER BY at DESC, "rowId" LIMIT ${cap + 1}`, [actor.userId, actor.providerId ?? null, before])
}

interface DirectRefundEvent extends MoneyEvent {
  createdAt: Date
  sentAt: Date | null
  needsAck: boolean
  ackRequired: boolean
  pending: boolean
  sessionId: string | null
  eventId: string | null
}

async function directRefundEvents(db: Db, actor: Actor, before: Date, cap: number, includePending: boolean): Promise<DirectRefundEvent[]> {
  return db.query<DirectRefundEvent>(
    `WITH visible AS NOT MATERIALIZED (
       SELECT d.id AS "rowId", COALESCE(d.sent_at, d.created_at) AS at, d.created_at AS "createdAt", d.sent_at AS "sentAt",
         d.payer_ack_required AS "ackRequired", (d.payer_ack_required AND d.payer_acknowledged_at IS NULL) AS "needsAck",
         b.session_id AS "sessionId", er.event_id AS "eventId", d.amount_cents AS price, 0 AS fee, d.method AS method, ${DIRECT_COLUMNS('d')}
       FROM refunds_due d ${DIRECT_FROM('d')}
       WHERE u.id = $1 OR d.provider_id = $2
     ), completed AS (
       SELECT * FROM visible WHERE "sentAt" < $3 AND ("providerId" = $2 OR ("payerId" = $1 AND NOT "needsAck"))
       ORDER BY at DESC, "rowId" LIMIT ${cap + 1}
     )
     SELECT *, false AS pending FROM completed
     UNION ALL
     SELECT *, true AS pending FROM visible WHERE $4::boolean AND
       (("sentAt" IS NULL AND "providerId" = $2) OR ("sentAt" IS NOT NULL AND "payerId" = $1 AND "needsAck"))
     ORDER BY pending, at DESC, "rowId"`,
    [actor.userId, actor.providerId ?? null, before, includePending])
}

async function directRefundRows(db: Db, events: DirectRefundEvent[], actor: Actor, zone: string): Promise<LedgerRow[]> {
  const out: LedgerRow[] = []
  for (const e of events) {
    const kind = e.bookingId ? 'booking' : 'registration'
    const ref = e.bookingId ?? e.registrationId!
    const player = first(e.player)
    const title = [e.title, player].filter(Boolean).join(' · ')
    const whenText = eventWhenText(e)
    const m = method(e.method)
    const sides = [] as LedgerRow[]
    // Camp registrations resolve to the upcoming camp day page; everything else keeps its link.
    const campPath = e.eventId ? await campDayViewPath(db, e.eventId, businessNow()) : null
    const row = (side: LedgerRow['side'], state: LedgerState, actions: StatusAction[]): LedgerRow => {
      const payer = side === 'pay'
      const person = first(payer ? e.providerName : e.payerName)
      const label = payer
        ? LEDGER_COPY.refundedBy.replace('{person}', person).replace('{amount}', formatMoney(e.price))
        : state === 'due' ? LEDGER_COPY.refundTo.replace('{person}', person) : LEDGER_COPY.refunded
      const amountCents = payer ? e.price : -e.price
      const path = payer
        ? (kind === 'booking' ? `/b/${ref}` : `/r/${ref}`)
        : (e.sessionId ? `/sessions/${e.sessionId}` : e.eventId ? (campPath ?? `/events/${e.eventId}`) : null)
      const built: LedgerRow = {
        id: `directRefund:${e.rowId}:${side}`, kind, ref, side, amountCents, amountText: signed(amountCents),
        person, what: e.what ?? '', photoUrl: null, title, whenText, dateText: formatDateTime(new Date(e.sentAt ?? e.createdAt), zone, NO_TIME), at: new Date(e.sentAt ?? e.createdAt), state, label, method: m, remindedText: null, actions,
        destination: path ? { kind: kind === 'booking' ? 'lesson' : 'event', path } : null,
      }
      if (allGroup([e])) built.group = true
      counterpart.set(built, (payer ? e.providerUserId : e.payerId) ?? '')
      counterparts.set(built, new Set([(payer ? e.providerUserId : e.payerId) ?? '']))
      return built
    }
    if (e.pending) {
      if (e.sentAt) {
        sides.push(row('pay', 'sent', [{ key: 'gotIt', command: 'money.refundGotIt', input: { refundId: e.rowId } }]))
      } else {
        const command = kind === 'booking' ? 'bookings.refundSent' : 'events.refundSent'
        const input = { [kind === 'booking' ? 'bookingId' : 'registrationId']: ref, refundId: e.rowId }
        sides.push(row('receive', 'due', [{ key: 'iRefunded', command, input }]))
      }
    } else {
      if (e.providerId === actor.providerId) sides.push(row('receive', 'refunded', []))
      if (e.payerId === actor.userId && !e.needsAck) sides.push(row('pay', 'refunded', []))
    }
    out.push(...sides)
  }
  return out
}

const eventWhenText = (e: MoneyEvent) => e.startsAt && e.timezone
  ? formatDateTime(e.startsAt, e.timezone, { hour: undefined, minute: undefined })
  : e.firstDay && e.lastDay ? eventDateRange(e.firstDay, e.lastDay) : ''

type Kind = 'pay' | 'outside' | 'refund' | 'directRefund'

function completedRows(events: MoneyEvent[], kind: Kind, actor: Actor, zone: string): LedgerRow[] {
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
    const whenText = eventWhenText(lead)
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
        label = kind === 'refund'
          ? (payer ? LEDGER_COPY.refundedBy.replace('{person}', first(lead.providerName)).replace('{amount}', formatMoney(cents)) : LEDGER_COPY.refunded)
          : (payer ? LEDGER_COPY.refundReceived : LEDGER_COPY.refundSent)
      }
      const built: LedgerRow = {
        id: `${kind}:${refKind}:${key}:${side}`, kind: refKind, ref, side, amountCents: cents, amountText: signed(cents),
        person: first(payer ? lead.providerName : lead.payerName), what: lead.what ?? '', photoUrl: null, title, whenText, dateText: kind === 'pay' || kind === 'refund' ? formatDateTime(new Date(lead.at), zone, NO_TIME) : occurrenceDate(lead, new Date(lead.at), zone), at: new Date(lead.at), state, label, method: m, remindedText: null, actions: [], destination: null,
      }
      if (allGroup(list)) built.group = true
      counterpart.set(built, (payer ? lead.providerUserId : lead.payerId) ?? '')
      counterparts.set(built, new Set(list.map((e) => (payer ? e.providerUserId : e.payerId) ?? '')))
      out.push(built)
    }
  }
  return out
}

const PHOTO_USER_OK = (viewer: string) => `(u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = ${viewer} AND ub.blocked_user_id = u.id) OR (ub.blocker_user_id = u.id AND ub.blocked_user_id = ${viewer}))
  AND NOT EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers bp ON bp.id = pb.provider_id WHERE (bp.user_id = ${viewer} AND pb.user_id = u.id) OR (bp.user_id = u.id AND pb.user_id = ${viewer})))`

async function withPhotos(db: Db, actor: Actor, rows: LedgerRow[]): Promise<void> {
  const providers = [...new Set(rows.filter((r) => r.side === 'pay').flatMap((r) => counterpart.get(r) || []))]
  const payers = actor.providerId ? [...new Set(rows.filter((r) => r.side === 'receive').flatMap((r) => counterpart.get(r) || []))] : []
  const [provider, payer] = await Promise.all([
    providers.length ? db.query<{ id: string; photoUrl: string | null }>(`SELECT u.id, u.avatar_url AS "photoUrl" FROM users u JOIN providers pr ON pr.user_id = u.id WHERE u.id = ANY($1::text[]) AND ${PHOTO_USER_OK('$2')}`, [providers, actor.userId]) : [],
    payers.length ? db.query<{ id: string; photoUrl: string | null }>(
      `SELECT u.id, u.avatar_url AS "photoUrl" FROM users u WHERE u.id = ANY($1::text[]) AND ${PHOTO_USER_OK('$2')}`, [payers, actor.userId]) : [],
  ])
  const pool = { pay: new Map(provider.map((r) => [r.id, r.photoUrl])), receive: new Map(payer.map((r) => [r.id, r.photoUrl])) }
  for (const row of rows) row.photoUrl = pool[row.side].get(counterpart.get(row) ?? '') ?? null
}

export async function moneyLedger(db: Db, actor: Actor, input: { timezone?: string | null; before?: string | null; messageRefs?: boolean | null }, opts: { eventCap?: number } = {}): Promise<MoneyLedger> {
  const cap = opts.eventCap ?? EVENT_CAP
  const timezone = validTimeZone(input.timezone) ?? (await fallbackZone(db, actor)) ?? 'UTC'
  const upperMonth = input.before ?? null
  const upper = upperMonth ? zonedToUtc(`${upperMonth}-01`, '00:00', timezone) : new Date(Date.now() + 2 * 86_400_000)
  const [pay, refund, outside, direct, pendingResult] = await Promise.all([
    cardPayments(db, actor, upper, cap), cardRefunds(db, actor, upper, cap), outsideReceipts(db, actor, upper, cap), directRefundEvents(db, actor, upper, cap, !upperMonth),
    upperMonth ? Promise.resolve<PendingResult>({ rows: [], omitted: 0 }) : pendingWithInventory(db, actor),
  ])
  await withCampReminders(db, pendingResult.rows)
  const pending = [...pendingResult.rows, ...(await directRefundRows(db, direct.filter((e) => e.pending), actor, timezone))]
    .sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))
  const directCompleted = direct.filter((e) => !e.pending)
  const truncated = [pay, refund, outside, directCompleted].filter((list) => list.length > cap)
  const boundary = truncated.length ? Math.max(...truncated.map((list) => Math.min(...list.map((e) => new Date(e.at).getTime())))) : null
  const directPage = directCompleted.slice(0, cap)
  const rows = [
    ...completedRows(pay.slice(0, cap), 'pay', actor, timezone), ...completedRows(outside.slice(0, cap), 'outside', actor, timezone),
    ...completedRows(refund.slice(0, cap), 'refund', actor, timezone), ...completedRows(directPage.filter((e) => !e.ackRequired), 'directRefund', actor, timezone),
    ...(await directRefundRows(db, directPage.filter((e) => e.ackRequired), actor, timezone)),
  ]
  await withPaidFixes(db, rows)
  await withPhotos(db, actor, [...pending, ...rows])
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
  if (input.messageRefs) {
    for (const row of [...pending, ...completed.flatMap((m) => m.rows)]) {
      if (messageableCounterpart(row, actor.userId)) row.messageRef = issueMessageRef({ viewer: actor.userId, rowId: row.id, before: upperMonth, timezone })
    }
  }
  return { timezone, pendingCount: pending.length, pendingIncomplete: pendingResult.omitted > 0, pending, completed, nextBefore: more && shown.length ? shown[shown.length - 1] : null }
}

export async function authorizedLedgerRow(db: Db, actor: Actor, page: { timezone: string; before: string | null; rowId: string }): Promise<LedgerRow | null> {
  const ledger = await moneyLedger(db, actor, { timezone: page.timezone, before: page.before })
  return [...ledger.pending, ...ledger.completed.flatMap((m) => m.rows)].find((row) => row.id === page.rowId) ?? null
}
