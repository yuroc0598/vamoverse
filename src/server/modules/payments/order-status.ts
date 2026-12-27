import { formatMoney, LEDGER_COPY, markPaidConfirm, lessonWhat, nameList, PAY_COPY, PAY_METHOD_LABELS } from '@/lib/format'
import { processingFeeCents, cardFeeNow } from '@/lib/fees'
import { eventDateRange } from '@/lib/events-format'
import { formatDateTime } from '@/lib/time'
import type { PayMethod } from '@/lib/pay-methods'
import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import type { Actor } from '../users/accounts'
import { canRemind, COACH_OWED_SQL, EARLY_COACH_SQL, MANUAL_GAP_MS, OWED_AMOUNT_SQL, OWED_SQL, payWindowOpen, PLAYER_OWES_SQL } from '../bookings/owed'
import { markPaidWaysFor, outsideMethods, type OutsideMethod } from './paid-fix'
import { REG_OWED_SQL, campDayViewPath } from '../events/events'
import { regDaysSql } from '../events/coverage'
import { orderPaymentSnapshot, REGISTRATION_OUTSIDE_CENTS_SQL } from './order-payment-snapshot'

const first = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] || ''
const method = (m: string | null | undefined): PayMethod | null => (m === 'card' || m === 'venmo' || m === 'zelle' || m === 'cash' ? m : null)
const methodLabel = (m: string) => PAY_METHOD_LABELS[m as PayMethod] ?? m

const GENERIC_LESSONS = new Set(['private lesson', 'group lesson', 'semi-private lesson', 'semi private lesson', 'paid hitting'])
const playersText = (names: string[]) => nameList(names.map((n) => first(n)))
const billTitle = (title: string, people: [string, boolean][], registration: boolean): string => {
  const named = people.filter(([name]) => name)
  if (named.length > 1) {
    const names = [...new Set(named.map(([name]) => name))]
    const suffix = playersText(names)
    return suffix && title.endsWith(`· ${suffix}`) ? title : (names.length ? `${title} · ${suffix}` : title)
  }
  if (named.length === 1) {
    const [name, kid] = named[0]
    if (!kid) return title
    if (registration) return title.endsWith(`· ${name}`) ? title : `${title} · ${name}`
    if (title.startsWith(`${name}’s `)) return title
    const small = GENERIC_LESSONS.has(title.toLowerCase()) ? title.toLowerCase() : title
    return `${name}’s ${small}`
  }
  return title
}
const gotItWhat = (kind: string, title: string, eventTitle: string | null, people: [string, boolean][]): string => {
  if (kind === 'registration') {
    const names = playersText(people.map(([name]) => name))
    const base = eventTitle ?? title
    if (names && base.endsWith(`(${names})`)) return base
    return names ? `${base} (${names})` : base
  }
  const named = people.filter(([name]) => name)
  if (named.length === 1 && !named[0][1] && GENERIC_LESSONS.has(title.toLowerCase())) return `a ${title.toLowerCase()}`
  return billTitle(title, people, false)
}
const campDaysText = (days: Date[], timeZone: string): string => nameList(days.map((d) => formatDateTime(d, timeZone, { weekday: undefined, hour: undefined, minute: undefined })))
const gotItConfirm = (payer: string, cents: number, methodName: string | null, what: string, day: string | null): string => {
  const how = methodName === 'cash' ? ' in cash' : methodName === 'venmo' || methodName === 'zelle' ? ` by ${methodLabel(methodName)}` : ''
  return `Received ${formatMoney(cents)} from ${payer}${how} for ${what}${day ? `, ${day}` : ''}?`
}
const memberCancelled = (m: PendingMember): boolean => {
  if (m.kind === 'registration') return m.bookingStatus === 'cancelled' || (m.campDays ?? []).length < (m.billedDays ?? []).length
  return m.bookingStatus === 'cancelled' || m.bookingStatus === 'late_cancelled'
}
const keptOwed = (m: PendingMember): number => (m.bookingStatus === 'cancelled' ? 0 : m.baseCents)
const cancelBackText = (group: PendingMember[]): string | null => {
  const members = group.filter((m) => (m.kind === 'booking' || m.kind === 'registration') && m.role === 'receive')
  const back = members.reduce((n, m) => n + Math.max(0, (m.sentCents ?? 0) - keptOwed(m)), 0)
  if (back <= 0 || !members.some((m) => memberCancelled(m))) return null
  if (members.every((m) => keptOwed(m) <= 0)) return ` The booking was cancelled, so ${formatMoney(back)} has to go back next.`
  return ` Part of it was cancelled, so ${formatMoney(back)} has to go back next.`
}
const needsClaimAnswer = (group: PendingMember[]): boolean => group.some((m) => (m.kind === 'booking' || m.kind === 'registration') && m.role === 'receive' && memberCancelled(m))
const groupPeople = (group: PendingMember[]): [string, boolean][] => {
  const seen = new Map(group.map((m) => [m.id, [first(m.player), m.isKid] as [string, boolean]]))
  return [...seen.values()]
}

export interface PendingMember {
  kind: 'booking' | 'registration' | 'purchase'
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
  counterpartUserId: string
  player: string
  title: string
  whenText: string
  firstDay: string | null
  at: Date
  paymentStatus: string
  bookingStatus: string
  startsAt: Date | null
  endsAt: Date | null
  cancelWindowHours: number | null
  providerZone: string
  eventTitle: string | null
  timezone: string
  sessionId: string | null
  eventId: string | null
  orderPayer: boolean
  bookedByViewer: boolean
  early: boolean
  cardOk: boolean
  sentWays: string[]
  accepted: string[]
  playerOwes: boolean
  lastRemindedAt: Date | null
  isGroup: boolean | null
  packCredits: number | null
  isKid: boolean
  campDays: Date[] | null
  billedDays: Date[] | null
}

interface PendingRaw {
  id: string; orderId: string | null; asPayer: boolean; asProvider: boolean; status: string; paymentStatus: string; payMethod: string | null; cardTiming: string | null
  base: number; price: number; feeShare: number | null; sentAt: Date | null; sentCents: number | null; sentMethod: string | null; heldCents: number
  providerName: string; payerName: string; providerUserId: string; payerUserId: string; isKid: boolean; player: string; title: string; startsAt: Date | null; timezone: string; firstDay: string | null; lastDay: string | null
  campDays: Date[] | null; billedDays: Date[] | null
  sessionId: string | null; eventId: string | null; endsAt: Date | null; cancelWindowHours: number | null; providerZone: string; eventTitle: string | null; orderPayer: boolean; bookedByViewer: boolean; asEarly: boolean; cardOk: boolean; sentWays: string[]; accepted: string[]; playerOwes: boolean; lastRemindedAt: Date | null; isGroup: boolean | null
}

export const PAYER_SQL = (row: string, player: string, viewer: string) => `(${row}.booked_by_user_id = ${viewer} OR COALESCE(${player}.guardian_user_id = ${viewer}, false))`

export type StatusViewer = Pick<Actor, 'userId' | 'providerId'>

export interface StatusScope { bookingIds?: string[]; registrationIds?: string[] }

async function pendingMembers(db: Db, actor: StatusViewer, scope?: StatusScope, early = false): Promise<PendingMember[]> {
  const bookingIds = scope ? scope.bookingIds ?? [] : null
  const registrationIds = scope ? scope.registrationIds ?? [] : null
  const bookings = await db.query<PendingRaw>(
    `SELECT b.id, b.order_id AS "orderId",
       (${PAYER_SQL('b', 'pl', '$1')} AND ((${OWED_SQL} AND ${PLAYER_OWES_SQL}) OR (b.status = 'held' AND b.hold_expires_at > now()))) AS "asPayer",
       (b.provider_id = $2 AND ${COACH_OWED_SQL}) AS "asProvider",
       (${early ? `b.provider_id = $2 AND ${EARLY_COACH_SQL} AND ${OWED_AMOUNT_SQL} > 0` : 'false'}) AS "asEarly",
       b.status, b.payment_status AS "paymentStatus", b.pay_method AS "payMethod", b.card_timing AS "cardTiming",
       ${OWED_AMOUNT_SQL} AS base, b.price_cents AS price, b.fee_share_cents AS "feeShare", b.sent_at AS "sentAt", b.sent_cents AS "sentCents", b.sent_method AS "sentMethod",
       (SELECT COALESCE(sum(x.amount_cents + x.processing_fee_cents), 0)::int FROM payments x WHERE x.booking_id = b.id AND x.status = 'pending' AND x.purpose <> 'card_setup') AS "heldCents",
       pu.display_name AS "providerName", ub.display_name AS "payerName", pu.id AS "providerUserId", ub.id AS "payerUserId", (pl.guardian_user_id IS NOT NULL) AS "isKid", b.player_name AS player, o.title,
       s.starts_at AS "startsAt", o.timezone, NULL::text AS "firstDay", NULL::text AS "lastDay", NULL::timestamptz[] AS "campDays", NULL::timestamptz[] AS "billedDays",
       s.id AS "sessionId", NULL::text AS "eventId", s.ends_at AS "endsAt", pr.cancel_window_hours AS "cancelWindowHours", pr.timezone AS "providerZone", NULL::text AS "eventTitle", COALESCE((SELECT od.payer_user_id = $1 FROM orders od WHERE od.id = b.order_id), false) AS "orderPayer",
       (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AND 'card' = ANY(o.pay_methods)) AS "cardOk",
       ARRAY_REMOVE(ARRAY[CASE WHEN 'venmo' = ANY(o.pay_methods) AND pr.venmo_handle IS NOT NULL THEN 'venmo' END, CASE WHEN 'zelle' = ANY(o.pay_methods) AND (pr.zelle_contact IS NOT NULL OR pr.zelle_qr IS NOT NULL) THEN 'zelle' END], NULL) AS "sentWays",
       o.pay_methods AS accepted, (${PLAYER_OWES_SQL}) AS "playerOwes", (b.booked_by_user_id = $1) AS "bookedByViewer",
       (SELECT max(x.sent_at) FROM payment_reminders x WHERE x.booking_id = b.id AND NOT x.skipped) AS "lastRemindedAt",
       (o.kind IN ('group', 'semi_private')) AS "isGroup"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
       JOIN providers pr ON pr.id = b.provider_id JOIN users pu ON pu.id = pr.user_id JOIN users ub ON ub.id = b.booked_by_user_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE (${PAYER_SQL('b', 'pl', '$1')} OR b.provider_id = $2)
       AND ((${OWED_SQL}) OR (b.status = 'held' AND b.hold_expires_at > now()))
       AND ($3::text[] IS NULL OR b.id = ANY($3) OR b.order_id IN (SELECT x.order_id FROM bookings x WHERE x.id = ANY($3) AND x.order_id IS NOT NULL))
     ORDER BY b.order_position, b.created_at, b.id`, [actor.userId, actor.providerId ?? null, bookingIds])
  const registrations = await db.query<PendingRaw>(
    `SELECT r.id, r.order_id AS "orderId",
       (${PAYER_SQL('r', 'pl', '$1')} AND (${REG_OWED_SQL} OR (r.status = 'held' AND r.hold_expires_at > $4::timestamptz))) AS "asPayer",
       (r.provider_id = $2 AND ${REG_OWED_SQL}) AS "asProvider",
       false AS "asEarly",
       r.status, r.payment_status AS "paymentStatus", r.pay_method AS "payMethod", NULL::text AS "cardTiming",
       ${early ? `CASE WHEN r.order_id IS NOT NULL AND r.provider_id = $2 THEN ${REGISTRATION_OUTSIDE_CENTS_SQL} ELSE COALESCE(r.balance_due_cents, r.price_cents) END` : 'COALESCE(r.balance_due_cents, r.price_cents)'} AS base,
       r.price_cents AS price, r.fee_share_cents AS "feeShare", r.sent_at AS "sentAt", r.sent_cents AS "sentCents", r.sent_method AS "sentMethod",
       (SELECT COALESCE(sum(x.amount_cents + x.processing_fee_cents), 0)::int FROM payments x WHERE x.registration_id = r.id AND x.status = 'pending' AND x.purpose <> 'card_setup') AS "heldCents",
       pu.display_name AS "providerName", ub.display_name AS "payerName", pu.id AS "providerUserId", ub.id AS "payerUserId", (pl.guardian_user_id IS NOT NULL) AS "isKid", r.player_name AS player, e.title || ' · ' || o.label AS title,
       NULL::timestamptz AS "startsAt", e.timezone,
       (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')})) AS "firstDay", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')})) AS "lastDay",
       (SELECT COALESCE(array_agg(d.starts_at ORDER BY d.starts_at), '{}') FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')}) AND d.status = 'scheduled') AS "campDays",
       (SELECT COALESCE(array_agg(d.starts_at ORDER BY d.starts_at), '{}') FROM event_days d WHERE d.id = ANY(COALESCE(r.billed_day_ids, ${regDaysSql('r', 'o')}))) AS "billedDays",
       NULL::text AS "sessionId", e.id AS "eventId", NULL::timestamptz AS "endsAt", NULL::int AS "cancelWindowHours", pr.timezone AS "providerZone", e.title AS "eventTitle", COALESCE((SELECT od.payer_user_id = $1 FROM orders od WHERE od.id = r.order_id), false) AS "orderPayer",
       (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AND 'card' = ANY(e.pay_methods)) AS "cardOk",
       ARRAY_REMOVE(ARRAY[CASE WHEN 'venmo' = ANY(e.pay_methods) AND ep.venmo_handle IS NOT NULL THEN 'venmo' END, CASE WHEN 'zelle' = ANY(e.pay_methods) AND (ep.zelle_contact IS NOT NULL OR ep.zelle_qr IS NOT NULL) THEN 'zelle' END], NULL) AS "sentWays",
       e.pay_methods AS accepted, true AS "playerOwes", (r.booked_by_user_id = $1) AS "bookedByViewer",
       (SELECT max(x.sent_at) FROM payment_reminders x WHERE x.registration_id = r.id AND NOT x.skipped) AS "lastRemindedAt",
       (e.kind IN ('camp', 'match')) AS "isGroup"
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
       JOIN providers pr ON pr.id = r.provider_id JOIN providers ep ON ep.id = e.creator_provider_id JOIN users pu ON pu.id = pr.user_id JOIN users ub ON ub.id = r.booked_by_user_id LEFT JOIN players pl ON pl.id = r.player_id
     WHERE (${PAYER_SQL('r', 'pl', '$1')} OR r.provider_id = $2)
       AND (${REG_OWED_SQL} OR (r.status = 'held' AND r.hold_expires_at > $4::timestamptz))
       AND ($3::text[] IS NULL OR r.id = ANY($3) OR r.order_id IN (SELECT x.order_id FROM event_registrations x WHERE x.id = ANY($3) AND x.order_id IS NOT NULL))
     ORDER BY r.order_position, r.created_at, r.id`, [actor.userId, actor.providerId ?? null, registrationIds, businessNow()])
  const members: PendingMember[] = []
  const add = (kind: PendingMember['kind'], raw: PendingRaw) => {
    const held = raw.status === 'held'
    const state: PendingMember['state'] = held ? 'held' : raw.sentAt ? 'sent' : raw.paymentStatus === 'failed' ? 'failed' : 'due'
    const at = raw.startsAt ?? new Date(`${raw.firstDay ?? '1970-01-01'}T00:00:00Z`)
    const whenText = raw.startsAt ? formatDateTime(raw.startsAt, raw.timezone, { hour: undefined, minute: undefined }) : raw.firstDay && raw.lastDay ? eventDateRange(raw.firstDay, raw.lastDay) : ''
    const common = { kind, id: raw.id, orderId: raw.orderId, state, method: raw.payMethod, cardTiming: raw.cardTiming, baseCents: raw.base, priceCents: raw.price, feeShareCents: raw.feeShare, sentCents: raw.sentCents, sentMethod: raw.sentMethod, heldCents: raw.heldCents, player: raw.player, title: raw.title, whenText, firstDay: raw.firstDay, at, paymentStatus: raw.paymentStatus, bookingStatus: raw.status, startsAt: raw.startsAt, endsAt: raw.endsAt, cancelWindowHours: raw.cancelWindowHours, providerZone: raw.providerZone, eventTitle: raw.eventTitle, timezone: raw.timezone, sessionId: raw.sessionId, eventId: raw.eventId, orderPayer: raw.orderPayer, bookedByViewer: raw.bookedByViewer, early: false, cardOk: raw.cardOk, sentWays: raw.sentWays, accepted: raw.accepted, playerOwes: raw.playerOwes, lastRemindedAt: raw.lastRemindedAt, isGroup: raw.isGroup, packCredits: null, isKid: raw.isKid, campDays: raw.campDays, billedDays: raw.billedDays }
    if (raw.asPayer) members.push({ ...common, role: 'pay', person: first(raw.providerName), counterpartUserId: raw.providerUserId })
    if (raw.asProvider && !held) members.push({ ...common, role: 'receive', person: first(raw.payerName), counterpartUserId: raw.payerUserId })
    else if (raw.asEarly && !held) members.push({ ...common, early: true, role: 'receive', person: first(raw.payerName), counterpartUserId: raw.payerUserId })
  }
  bookings.forEach((r) => add('booking', r))
  registrations.forEach((r) => add('registration', r))
  const purchases = await db.query<{
    id: string; providerId: string; asPayer: boolean; asProvider: boolean; payMethod: string; price: number; pack: string
    providerName: string; ownerName: string; providerUserId: string; payerUserId: string; createdAt: Date; credits: number; providerZone: string
  }>(
    `SELECT pp.id, pp.provider_id AS "providerId", (pp.owner_user_id = $1) AS "asPayer", (pp.provider_id = $2) AS "asProvider",
       pp.pay_method AS "payMethod", COALESCE(pp.price_cents, k.price_cents) AS price, COALESCE(pp.name, k.name) AS pack,
       pu.display_name AS "providerName", ub.display_name AS "ownerName", pu.id AS "providerUserId", ub.id AS "payerUserId",
       pp.created_at AS "createdAt", pp.credits_total AS credits, pr.timezone AS "providerZone"
     FROM package_purchases pp JOIN packages k ON k.id = pp.package_id
       JOIN providers pr ON pr.id = pp.provider_id JOIN users pu ON pu.id = pr.user_id JOIN users ub ON ub.id = pp.owner_user_id
     WHERE pp.status = 'pending' AND pp.pay_method IS NOT NULL AND pp.pay_method <> 'card'
       AND (pp.owner_user_id = $1 OR pp.provider_id = $2)
     ORDER BY pp.created_at, pp.id`, [actor.userId, actor.providerId ?? null])
  for (const p of purchases) {
    const at = new Date(p.createdAt)
    const whenText = formatDateTime(at, p.providerZone, { hour: undefined, minute: undefined })
    const base = { kind: 'purchase' as const, id: p.id, orderId: null, state: 'due' as const, method: p.payMethod, cardTiming: null, baseCents: p.price, priceCents: p.price, feeShareCents: null, sentCents: null, sentMethod: null, heldCents: 0, player: p.ownerName, title: p.pack, whenText, firstDay: null, at, paymentStatus: 'pending', bookingStatus: 'pending', startsAt: at, endsAt: null, cancelWindowHours: null, providerZone: p.providerZone, eventTitle: null, timezone: p.providerZone, sessionId: null, eventId: null, orderPayer: false, bookedByViewer: false, early: false, cardOk: false, sentWays: [], accepted: [], playerOwes: true, lastRemindedAt: null, isGroup: null, packCredits: p.credits, isKid: false, campDays: null, billedDays: null }
    if (p.asPayer) members.push({ ...base, role: 'pay', person: first(p.providerName), counterpartUserId: p.providerUserId })
    if (p.asProvider) members.push({ ...base, role: 'receive', person: first(p.ownerName), counterpartUserId: p.payerUserId })
  }
  return members
}

async function orderCounts(db: Db, orderIds: string[]): Promise<Map<string, { live: number; size: number }>> {
  if (!orderIds.length) return new Map()
  const rows = await db.query<{ orderId: string; live: number; size: number }>(
    `SELECT order_id AS "orderId", count(*) FILTER (WHERE live)::int AS live, count(*)::int AS size FROM (
       SELECT order_id, status IN ('confirmed','attended','late_cancelled','no_show','held') AS live FROM bookings WHERE order_id = ANY($1)
       UNION ALL SELECT order_id, status IN ('confirmed','held') FROM event_registrations WHERE order_id = ANY($1)) x GROUP BY order_id`, [orderIds])
  return new Map(rows.map(({ orderId, live, size }) => [orderId, { live, size }]))
}

const payLater = (m: PendingMember) => m.method === 'card' && (m.cardTiming === 'after_session' || m.cardTiming === 'day_before')

function memberCents(m: PendingMember): number {
  if (m.role === 'receive') return m.state === 'sent' ? m.sentCents ?? m.baseCents : m.baseCents
  if (m.state === 'held') return m.heldCents
  if (m.state === 'sent') return m.sentCents ?? m.baseCents
  if (m.method !== 'card') return m.baseCents
  const fee = m.kind === 'booking' ? cardFeeNow(m.baseCents, { priceCents: m.priceCents, feeShareCents: m.feeShareCents }) : cardFeeNow(m.baseCents)
  return m.baseCents + fee
}


export interface OrderStatus {
  ref: string
  scope: 'order' | 'booking' | 'registration' | 'purchase'
  side: 'pay' | 'receive'
  state: 'due' | 'sent' | 'failed'
  held: boolean
  method: PayMethod | null
  amountCents: number
  person: string
  label: string
}

export interface StatusAction {
  key: 'pay' | 'iPaid' | 'gotIt' | 'notReceived' | 'iRefunded' | 'remind' | 'checkout' | 'letGo' | 'changeMethod' | 'changePaid' | 'markNotPaid'
  command: string
  input: Record<string, string>
  methods?: string[]
  defaultMethod?: string | null
  confirm?: string | null
}

export interface StatusDestination { kind: 'lesson' | 'event'; path: string }

export interface StatusGroup {
  status: OrderStatus
  members: PendingMember[]
  orderId: string | null
  actions: StatusAction[]
  destination: StatusDestination | null
}

const everyone = (group: PendingMember[], test: (m: PendingMember) => boolean) => group.every(test)
const common = (group: PendingMember[], pick: (m: PendingMember) => string[]) => pick(group[0]).filter((v) => group.every((m) => pick(m).includes(v)))
const cardTrouble = (m: PendingMember) => m.paymentStatus === 'failed' || (m.method === 'card' && m.startsAt !== null && new Date(m.startsAt).getTime() <= businessNow().getTime())

function canRemindNow(m: PendingMember): boolean {
  if (m.kind === 'booking') {
    if (!m.startsAt || !m.endsAt || m.cancelWindowHours === null) return false
    const reminder = { lastRemindedAt: m.lastRemindedAt, playerOwes: m.playerOwes }
    const timing = { startsAt: m.startsAt, endsAt: m.endsAt, paymentStatus: m.paymentStatus, status: m.bookingStatus, cancelWindowHours: m.cancelWindowHours, payMethod: m.method, cardTiming: m.cardTiming }
    return payWindowOpen(timing) && canRemind(reminder)
  }
  return m.lastRemindedAt === null || Date.now() - new Date(m.lastRemindedAt).getTime() >= MANUAL_GAP_MS
}

function confinedTo(group: PendingMember[], whole: boolean, orderLive: number): boolean {
  return whole || !group[0].orderId || orderLive === 1
}

function methodChangeOptions(lead: PendingMember, whole: boolean): OutsideMethod[] {
  if (whole || lead.orderId || lead.kind !== 'booking' || lead.state === 'sent' || !lead.method || lead.method === 'card') return []
  if (!['confirmed', 'attended', 'no_show', 'late_cancelled'].includes(lead.bookingStatus)) return []
  if (lead.accepted.includes(lead.method) || !['due', 'failed'].includes(lead.paymentStatus) || lead.baseCents <= 0) return []
  return outsideMethods(lead.accepted)
}

function heldActionsOf(group: PendingMember[], whole: boolean): StatusAction[] {
  const lead = group[0]
  if (lead.role !== 'pay' || whole || group.length !== 1 || lead.orderId) return []
  const input: Record<string, string> = lead.kind === 'booking' ? { bookingId: lead.id } : { registrationId: lead.id }
  const out: StatusAction[] = [{ key: 'checkout', command: lead.kind === 'booking' ? 'bookings.checkout' : 'events.checkout', input }]
  if (lead.bookedByViewer) out.push({ key: 'letGo', command: 'checkout.letGo', input })
  return out
}

function actionsOf(group: PendingMember[], whole: boolean, orderLive: number, money: boolean, shared: boolean, amountCents: number): StatusAction[] {
  const lead = group[0]
  if (lead.kind === 'purchase') {
    if (lead.role !== 'receive') return []
    const target = { purchaseId: lead.id }
    return [
      { key: 'gotIt', command: 'packages.markPaid', input: target, confirm: markPaidConfirm(lead.player, memberCents(lead), lead.title) },
      { key: 'notReceived', command: 'packages.markNotReceived', input: target, confirm: PAY_COPY.notReceivedConfirm.replace('{player}', lead.player) },
    ]
  }
  if (money && !whole && shared) return []
  if (lead.state === 'held') return heldActionsOf(group, whole)
  if (!confinedTo(group, whole, orderLive)) return []
  const target: Record<string, string> = whole ? { orderId: lead.orderId! } : lead.kind === 'booking' ? { bookingId: lead.id } : { registrationId: lead.id }
  const ns = whole ? 'orders' : lead.kind === 'booking' ? 'bookings' : 'events'
  const out: StatusAction[] = []
  if (lead.role === 'pay') {
    if (lead.state === 'sent') return []
    if (whole && !everyone(group, (m) => m.orderPayer)) return []
    if (everyone(group, (m) => m.cardOk)) out.push({ key: 'pay', command: whole ? 'orders.payByCard' : `${ns}.payBalance`, input: target })
    const ways = common(group, (m) => m.sentWays)
    if (ways.length) out.push({ key: 'iPaid', command: `${ns}.markSent`, input: target, methods: ways })
    const changeTo = methodChangeOptions(lead, whole)
    if (changeTo.length) out.push({ key: 'changeMethod', command: 'bookings.changeMethod', input: target, methods: changeTo })
    return out
  }
  const ways = common(group, (m) => markPaidWaysFor(m.accepted, cardTrouble(m)))
  if (ways.length && (!whole || lead.state === 'sent' || (money && everyone(group, (m) => m.baseCents > 0)))) {
    const defaultMethod = ways.find((w) => w === (lead.sentMethod ?? lead.method)) ?? null
    const pinned = money && whole
    const claimedCents = group.reduce((total, member) => total + memberCents(member), 0)
    const people = groupPeople(group)
    const receivedConfirm = (): string => {
      const methodSet = new Set(group.map((m) => m.sentMethod ?? m.method))
      const single = methodSet.size === 1 ? [...methodSet][0] : null
      const methodName = lead.state === 'sent' ? single : null
      const what = gotItWhat(lead.kind, lead.title, lead.eventTitle, people)
      const seen = new Map<number, Date>()
      for (const m of group) for (const raw of m.billedDays ?? []) {
        const d = raw instanceof Date ? raw : new Date(raw)
        seen.set(d.getTime(), d)
      }
      const days = [...seen.entries()].sort(([a], [b]) => a - b).map(([, d]) => d)
      const day = lead.kind === 'registration' && days.length ? campDaysText(days, lead.timezone) : null
      return gotItConfirm(first(lead.person), amountCents, methodName, what, day) + (cancelBackText(group) ?? '')
    }
    const confirm = pinned && amountCents !== claimedCents && !(lead.state === 'sent' && needsClaimAnswer(group))
      ? `Mark the whole order paid (${formatMoney(amountCents)})?`
      : !whole
        ? (lead.state === 'sent' ? null : markPaidConfirm(lead.player, memberCents(lead), lead.kind === 'booking' && lead.startsAt ? lessonWhat(lead.title, lead.startsAt, lead.providerZone) : lead.eventTitle))
        : pinned ? receivedConfirm() : null
    const input = pinned ? { ...target, ledgerSnapshot: orderPaymentSnapshot(lead.orderId!, amountCents, group.map((m) => m.id)) } : target
    out.push(lead.state === 'sent' || pinned
      ? { key: 'gotIt', command: `${ns}.markPaid`, input, confirm }
      : { key: 'gotIt', command: `${ns}.markPaid`, input, methods: ways, defaultMethod, confirm })
  }
  if ((whole ? money && everyone(group, (m) => !m.early && m.baseCents > 0 && canRemindNow(m)) : !lead.orderId && !lead.early && canRemindNow(lead))) {
    out.push({ key: 'remind', command: 'money.remind', input: target })
  }
  return out
}

async function destinationOf(db: Db, group: PendingMember[], whole: boolean, orderLive: number): Promise<StatusDestination | null> {
  const lead = group[0]
  if (lead.state === 'held') return null
  const eventPath = async (eventId: string, fallback: string): Promise<string> =>
    (await campDayViewPath(db, eventId, businessNow())) ?? fallback
  if (whole) {
    if (lead.role !== 'receive') return null
    if (lead.kind === 'booking') return lead.sessionId && group.every((m) => m.sessionId === lead.sessionId) ? { kind: 'lesson', path: `/sessions/${lead.sessionId}` } : null
    return lead.eventId && group.every((m) => m.eventId === lead.eventId) ? { kind: 'event', path: await eventPath(lead.eventId, `/events/${lead.eventId}`) } : null
  }
  if (!confinedTo(group, whole, orderLive)) return null
  if (lead.role === 'pay') return lead.kind === 'booking' ? { kind: 'lesson', path: `/b/${lead.id}` } : { kind: 'event', path: `/r/${lead.id}` }
  if (lead.kind === 'booking') return lead.sessionId ? { kind: 'lesson', path: `/sessions/${lead.sessionId}` } : null
  return lead.eventId ? { kind: 'event', path: await eventPath(lead.eventId, `/events/${lead.eventId}`) } : null
}

export function orderStatusLabel(i: { side: 'pay' | 'receive'; state: 'due' | 'sent' | 'failed'; amountCents: number; person: string; method: string | null }): string {
  if (i.side === 'pay') return i.state === 'sent' ? LEDGER_COPY.iSent.replace('{amount}', formatMoney(i.amountCents)).replace('{person}', i.person) : LEDGER_COPY.toPay
  return i.state === 'sent' ? LEDGER_COPY.sentWaiting.replace('{method}', methodLabel(i.method ?? 'venmo')) : LEDGER_COPY.waitingForPayment
}

async function groupStatus(db: Db, group: PendingMember[], orderId: string | null, orderLive = 0, money = false, shared = false): Promise<StatusGroup> {
  const lead = group[0]
  const pay = lead.role === 'pay'
  const state = lead.state === 'held' ? 'due' : lead.state
  const whole = orderId !== null && (money || group.length > 1)
  let amountCents = group.reduce((n, m) => n + (money && whole && !pay ? m.baseCents : memberCents(m)), 0)
  if (whole && pay && lead.method === 'card' && lead.state !== 'held' && lead.state !== 'sent') {
    const base = group.reduce((n, m) => n + m.baseCents, 0)
    amountCents = base + processingFeeCents(base)
  }
  const shown = method(state === 'sent' ? lead.sentMethod ?? lead.method : lead.method)
  const status: OrderStatus = {
    ref: whole ? orderId! : lead.id, scope: whole ? 'order' : lead.kind, side: pay ? 'pay' : 'receive', state, held: lead.state === 'held', method: shown, amountCents, person: lead.person,
    label: lead.kind === 'purchase' && pay
      ? LEDGER_COPY.packWaiting.replace('{coach}', lead.person).replace('{lessons}', `${lead.packCredits ?? 0} lesson${lead.packCredits === 1 ? '' : 's'}`)
      : orderStatusLabel({ side: pay ? 'pay' : 'receive', state, amountCents, person: lead.person, method: lead.state === 'sent' ? lead.sentMethod ?? lead.method : lead.method }),
  }
  return { status, members: group, orderId: whole ? orderId : null, actions: actionsOf(group, whole, orderLive, money, shared, amountCents), destination: money && !whole && shared ? null : await destinationOf(db, group, whole, orderLive) }
}

export interface PendingGroups { groups: StatusGroup[]; omitted: number }

export async function pendingGroups(db: Db, actor: StatusViewer, scope?: StatusScope, opts: { early?: boolean } = {}): Promise<PendingGroups> {
  const money = opts.early === true
  const members = await pendingMembers(db, actor, scope, money)
  const orderIds = [...new Set(members.flatMap((m) => (m.orderId ? [m.orderId] : [])))]
  const counts = await orderCounts(db, orderIds)
  const byOrder = new Map<string, PendingMember[]>()
  const single: PendingMember[] = []
  for (const m of members) {
    if (!m.orderId) { single.push(m); continue }
    const key = `${m.orderId}:${m.role}`
    byOrder.set(key, [...(byOrder.get(key) ?? []), m])
  }
  const groups: StatusGroup[] = []
  for (const m of single) groups.push(await groupStatus(db, [m], null, 0))
  let omitted = 0
  for (const [key, group] of byOrder) {
    const orderId = key.split(':')[0]
    const { live, size } = counts.get(orderId) ?? { live: 0, size: 0 }
    const shared = size > 1
    const covers = group.length === live
    const later = group.filter(payLater).length
    if (covers && later === group.length) {
      for (const m of group) groups.push(await groupStatus(db, [m], null, live, money, shared))
    } else if (covers && later === 0 && group.every((m) => m.state === group[0].state && m.method === group[0].method)) {
      groups.push(await groupStatus(db, group, group.length > 1 || (money && shared) ? orderId : null, live, money, shared))
    } else omitted += group.length
  }
  return { groups, omitted }
}

export function groupStatusOf(groups: StatusGroup[], target: { kind: 'booking' | 'registration'; id: string }, side: 'pay' | 'receive'): OrderStatus | null {
  return groups.find((g) => g.status.side === side && g.members.some((m) => m.kind === target.kind && m.id === target.id))?.status ?? null
}

export async function orderStatusFor(db: Db, actor: StatusViewer, target: { kind: 'booking' | 'registration'; id: string }, side: 'pay' | 'receive'): Promise<OrderStatus | null> {
  const scope = target.kind === 'booking' ? { bookingIds: [target.id] } : { registrationIds: [target.id] }
  return groupStatusOf((await pendingGroups(db, actor, scope)).groups, target, side)
}

export async function payerStatuses(db: Db, userId: string, scope: StatusScope): Promise<(target: { kind: 'booking' | 'registration'; id: string }) => OrderStatus | null> {
  const { groups } = await pendingGroups(db, { userId, providerId: null }, scope)
  return (target) => groupStatusOf(groups, target, 'pay')
}
