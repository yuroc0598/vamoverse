import { formatMoney, PAY_METHOD_LABELS, TO_PAY_COPY } from '@/lib/format'
import { cardFeeNow, processingFeeCents } from '@/lib/fees'
import { eventDateRange, optionDaysText } from '@/lib/events-format'
import { formatDateTime, formatTime } from '@/lib/time'
import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import { cashWhen, dueAfterFailure, OWED_AMOUNT_SQL, payDeadlineSql, OWED_SQL, PLAYER_OWES_SQL } from '../bookings/owed'
import { playersText } from './orders'
import { bookingPath } from '../bookings/links'
import { registrationPath } from '../events/links'
import { REG_OWED_SQL } from '../events/events'
import { unclaimedSql } from './direct'
import { regDaysSql } from '../events/coverage'

interface ToPayItem {
  orderId: string | null
  dueText: string | null
  bookingId: string | null
  registrationId: string | null
  playerName: string
  title: string
  whenText: string
  amountCents: number
  amountText: string
  howText: string | null
  link: string
  method: string | null
  names: string
  whose: string
  atCourt: boolean
  coachName: string
  note: string | null
  waiting: boolean
  cardFailed: boolean
  feeKind: 'no_show' | 'late_cancel' | null
}

export interface ToPay { title: string; totalCents: number; count: number; items: ToPayItem[] }

const first = (name: string) => name.trim().split(/\s+/)[0] || name

function payHowText(coach: string, method: string | null, failed = false): string {
  if (failed || method === 'card') return TO_PAY_COPY.byCard
  if (method === 'cash') return TO_PAY_COPY.cash.replace('{coach}', first(coach))
  if (method && method in PAY_METHOD_LABELS) return TO_PAY_COPY.by.replace('{coach}', first(coach)).replace('{method}', PAY_METHOD_LABELS[method as keyof typeof PAY_METHOD_LABELS])
  return TO_PAY_COPY.plain.replace('{coach}', first(coach))
}

const day = (at: Date, timeZone: string) => formatDateTime(at, timeZone, { hour: undefined, minute: undefined })

type Card = { priceCents: number; feeShareCents: number | null } | null
type OrCard = { ways: string[]; card: { priceCents: number; feeShareCents: number | null } | null } | null

const directWays = (methods: string[]) => ['venmo', 'zelle', 'cash'].filter((m) => methods.includes(m))
const nameOr = (ways: string[]) => {
  const words = ways.map((m) => (m === 'cash' ? 'cash' : PAY_METHOD_LABELS[m as keyof typeof PAY_METHOD_LABELS]))
  return words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`
}

interface Due { method: string | null; failed: boolean; failedAt: Date | null; dueAt: Date; startsAt: Date; timeZone: string; event: boolean }

function dueText(d: Due, amountCents: number): string {
  const cash = d.method === 'cash' && !d.failed
  const due = dueAfterFailure(new Date(cash ? d.startsAt : d.dueAt), d.failedAt)
  if (new Date(due).getTime() <= businessNow().getTime()) return TO_PAY_COPY.wasDue.replace('{when}', day(due, d.timeZone))
  if (cash) return d.event ? TO_PAY_COPY.bringCashCamp.replace('{amount}', formatMoney(amountCents)).replace('{when}', day(d.startsAt, d.timeZone)) : TO_PAY_COPY.bringCash.replace('{amount}', formatMoney(amountCents)).replace('{when}', cashWhen(d.startsAt, d.timeZone))
  return TO_PAY_COPY.payBy.replace('{when}', day(due, d.timeZone))
}

export async function familyToPay(db: Db, userId: string): Promise<ToPay | null> {
  return (await toPayRead(db, userId)).toPay
}

export async function toPayRead(db: Db, userId: string): Promise<{ toPay: ToPay | null; solo: Map<string, string>; regMembers: Map<string, string[]> }> {
  const solo = new Map<string, string>()
  const regMembers = new Map<string, string[]>()
  const lessons = await db.query<{ id: string; orderId: string | null; dueAt: Date; playerName: string; title: string; startsAt: Date; timezone: string; amountCents: number; priceCents: number; feeShareCents: number | null; bookingPurpose: boolean; claimCents: number | null; sentMethod: string | null; notArrived: boolean; acceptedMethods: string[]; method: string | null; status: string; state: string; coach: string; failedAt: Date | null; self: boolean; playerId: string | null; managed: boolean }>(
    `SELECT b.id, b.order_id AS "orderId", ${payDeadlineSql('make_interval(hours => pr.cancel_window_hours)')} AS "dueAt", b.charge_failed_at AS "failedAt", b.player_name AS "playerName", o.title, s.starts_at AS "startsAt", o.timezone, ${unclaimedSql('b', OWED_AMOUNT_SQL, PLAYER_OWES_SQL)} AS "amountCents", b.price_cents AS "priceCents", b.fee_share_cents AS "feeShareCents", b.status IN ('confirmed','attended') AS "bookingPurpose", CASE WHEN b.sent_at IS NOT NULL THEN b.sent_cents END AS "claimCents", b.sent_method AS "sentMethod", (b.sent_at IS NULL AND b.not_received_at IS NOT NULL) AS "notArrived", o.pay_methods AS "acceptedMethods",
       b.pay_method AS method, b.payment_status AS status, b.status AS state, u.display_name AS coach, (p.user_id = $1 OR b.player_id IS NULL) AS self, b.player_id AS "playerId", (p.guardian_user_id = $1) AS managed
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = b.player_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND (${OWED_SQL}) AND ${PLAYER_OWES_SQL} ORDER BY s.starts_at, b.created_at, (${unclaimedSql('b', OWED_AMOUNT_SQL, PLAYER_OWES_SQL)} <= 0), b.order_position, b.player_name, b.id`, [userId])
  const camps = await db.query<{ id: string; orderId: string | null; playerName: string; title: string; label: string; dates: string[]; amountCents: number; method: string | null; status: string; coach: string; firstAt: Date | null; dueAt: Date | null; timezone: string; claimCents: number | null; sentMethod: string | null; notArrived: boolean; acceptedMethods: string[]; self: boolean; playerId: string | null; managed: boolean }>(
    `SELECT r.id, r.order_id AS "orderId", r.player_name AS "playerName", e.title, o.label, e.timezone,
       (SELECT min(d.starts_at) FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')}) AND d.status = 'scheduled') AS "firstAt",
       (SELECT min(d.starts_at) FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')}) AND d.status = 'scheduled') - make_interval(days => e.refund_full_days_before) AS "dueAt",
       ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')}) AND d.status = 'scheduled' ORDER BY d.date) AS dates,
       ${unclaimedSql('r', 'COALESCE(r.balance_due_cents, r.price_cents)')} AS "amountCents", CASE WHEN r.sent_at IS NOT NULL THEN r.sent_cents END AS "claimCents", r.sent_method AS "sentMethod", (r.sent_at IS NULL AND r.not_received_at IS NOT NULL) AS "notArrived", e.pay_methods AS "acceptedMethods", r.pay_method AS method, r.payment_status AS status, u.display_name AS coach, (p.user_id = $1 OR r.player_id IS NULL) AS self, r.player_id AS "playerId", (p.guardian_user_id = $1) AS managed
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
     JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND ${REG_OWED_SQL} ORDER BY r.created_at, r.order_position, r.id`, [userId])
  const held = await db.query<{ bookingId: string | null; registrationId: string | null; orderId: string | null; playerName: string; title: string; startsAt: Date | null; dates: string[] | null; label: string | null; timezone: string; until: Date; amountCents: number; self: boolean; playerId: string | null; managed: boolean }>(
    `SELECT b.id AS "bookingId", NULL AS "registrationId", b.order_id AS "orderId", b.player_name AS "playerName", o.title, s.starts_at AS "startsAt", NULL::text[] AS dates, NULL AS label, o.timezone, b.hold_expires_at AS until,
       (SELECT COALESCE(sum(x.amount_cents + x.processing_fee_cents), 0)::int FROM payments x WHERE x.booking_id = b.id AND x.status = 'pending' AND x.purpose <> 'card_setup') AS "amountCents", b.order_position AS pos, (p.user_id = $1 OR b.player_id IS NULL) AS self, b.player_id AS "playerId", (p.guardian_user_id = $1) AS managed
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id LEFT JOIN players p ON p.id = b.player_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND b.status = 'held' AND b.hold_expires_at > now()
     UNION ALL
     SELECT NULL, r.id, r.order_id, r.player_name, e.title || ' · ' || o.label, NULL, ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')}) AND d.status = 'scheduled' ORDER BY d.date), o.label, e.timezone, r.hold_expires_at,
       (SELECT COALESCE(sum(x.amount_cents + x.processing_fee_cents), 0)::int FROM payments x WHERE x.registration_id = r.id AND x.status = 'pending' AND x.purpose <> 'card_setup'), r.order_position, (p.user_id = $1 OR r.player_id IS NULL), r.player_id, (p.guardian_user_id = $1)
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND r.status = 'held' AND r.hold_expires_at > $2::timestamptz
     ORDER BY until, pos, "bookingId", "registrationId"`, [userId, businessNow()])
  const rows: (Omit<ToPayItem, 'whose' | 'atCourt'> & { self: boolean; playerId: string | null; managed: boolean; due: Due | null; card: Card; orCard: OrCard; claim: string | null; claimCents: number })[] = [
    ...held.filter((h) => h.amountCents > 0).map((h) => ({
      names: first(h.playerName), self: h.self, playerId: h.playerId, managed: h.managed, coachName: '', note: null, waiting: false, cardFailed: false, feeKind: null,
      card: null as Card, orCard: null as OrCard, claim: null, claimCents: 0, orderId: h.orderId, due: null, dueText: TO_PAY_COPY.heldUntil.replace('{time}', formatTime(h.until, h.timezone).replace(/\u202f/g, ' ')),
      bookingId: h.bookingId, registrationId: h.registrationId, playerName: h.playerName, title: h.title,
      whenText: h.startsAt ? formatDateTime(h.startsAt, h.timezone) : h.dates?.length ? eventDateRange(h.dates[0], h.dates.at(-1)!) : optionDaysText(h.dates ?? [], h.label ?? ''),
      amountCents: h.amountCents, amountText: formatMoney(h.amountCents), howText: TO_PAY_COPY.byCard, method: 'card', link: h.bookingId ? bookingPath(h.bookingId) : registrationPath(h.registrationId!),
    })),
    ...lessons.filter((l) => l.amountCents > 0 || l.claimCents !== null).map((l) => ({
      names: first(l.playerName), self: l.self, playerId: l.playerId, managed: l.managed, coachName: first(l.coach), note: l.notArrived ? TO_PAY_COPY.notArrived.replace('{coach}', first(l.coach)) : null, waiting: l.amountCents <= 0, cardFailed: l.status === 'failed' && l.claimCents === null, feeKind: l.state === 'no_show' ? 'no_show' as const : l.state === 'late_cancelled' ? 'late_cancel' as const : null,
      orderId: l.orderId, dueText: null, due: { method: l.method, failed: l.status === 'failed', failedAt: l.failedAt, dueAt: l.dueAt, startsAt: l.startsAt, timeZone: l.timezone, event: false } as Due | null,
      card: l.status === 'failed' && l.claimCents === null && !directWays(l.acceptedMethods).length ? { priceCents: l.priceCents, feeShareCents: l.bookingPurpose ? l.feeShareCents : null } : null as Card,
      orCard: l.status === 'failed' && l.claimCents === null && directWays(l.acceptedMethods).length ? { ways: directWays(l.acceptedMethods), card: { priceCents: l.priceCents, feeShareCents: l.bookingPurpose ? l.feeShareCents : null } } : null as OrCard,
      claim: l.claimCents !== null ? first(l.coach) : null, claimCents: l.claimCents ?? 0,
      bookingId: l.id, registrationId: null, playerName: l.playerName, title: l.title, whenText: formatDateTime(l.startsAt, l.timezone),
      amountCents: l.amountCents, amountText: formatMoney(l.amountCents), howText: l.claimCents !== null ? payHowText(l.coach, l.sentMethod ?? l.method) : payHowText(l.coach, l.method, l.status === 'failed'), method: l.claimCents !== null ? l.sentMethod ?? l.method : l.status === 'failed' ? 'card' : l.method, link: bookingPath(l.id),
    })),
    ...camps.filter((c) => c.amountCents > 0 || c.claimCents !== null).map((c) => ({
      names: first(c.playerName), self: c.self, playerId: c.playerId, managed: c.managed, coachName: first(c.coach), note: c.notArrived ? TO_PAY_COPY.notArrived.replace('{coach}', first(c.coach)) : null, waiting: c.amountCents <= 0, cardFailed: c.status === 'failed' && c.claimCents === null, feeKind: null,
      card: c.status === 'failed' && c.claimCents === null && !directWays(c.acceptedMethods).length ? { priceCents: -1, feeShareCents: null } : null as Card,
      orCard: c.status === 'failed' && c.claimCents === null && directWays(c.acceptedMethods).length ? { ways: directWays(c.acceptedMethods), card: null } : null as OrCard,
      claim: c.claimCents !== null ? first(c.coach) : null, claimCents: c.claimCents ?? 0,
      orderId: c.orderId, dueText: null, due: c.firstAt ? { method: c.method, failed: c.status === 'failed', failedAt: null, dueAt: c.dueAt!, startsAt: c.firstAt, timeZone: c.timezone, event: true } : null, bookingId: null, registrationId: c.id, playerName: c.playerName, title: `${c.title} · ${c.label}`,
      whenText: c.dates.length ? eventDateRange(c.dates[0], c.dates.at(-1)!) : optionDaysText(c.dates, c.label),
      amountCents: c.amountCents, amountText: formatMoney(c.amountCents), howText: c.claimCents !== null ? payHowText(c.coach, c.sentMethod ?? c.method) : payHowText(c.coach, c.method, c.status === 'failed'), method: c.claimCents !== null ? c.sentMethod ?? c.method : c.status === 'failed' ? 'card' : c.method, link: registrationPath(c.id),
    })),
  ]
  type Row = Omit<ToPayItem, 'whose' | 'atCourt'> & { self: boolean; playerId: string | null; managed: boolean; kids: string[]; playerIds: (string | null)[]; allManaged: boolean; kidName: string; due: Due | null; card: Card; orCard: OrCard; claim: string | null; claimCents: number; lines: number; failedCents: number }
  const grouped: Row[] = []
  const byOrder = new Map<string, { item: Row; names: string[] }>()
  for (const r of rows) {
    const key = r.orderId ? `${r.orderId}:${r.waiting}` : null
    const together = key ? byOrder.get(key) : null
    if (!together) {
      const entry = { item: { ...r, lines: 1, failedCents: r.card ? r.amountCents : 0, kids: r.self ? [] : [r.playerName], playerIds: [r.playerId], allManaged: r.managed, kidName: first(r.playerName) }, names: [r.playerName] }
      if (key) byOrder.set(key, entry)
      if (r.registrationId) regMembers.set(r.registrationId, [r.registrationId])
      grouped.push(entry.item)
      continue
    }
    if (r.registrationId && together.item.registrationId) regMembers.get(together.item.registrationId)?.push(r.registrationId)
    together.names.push(r.playerName)
    if (!r.self) together.item.kids.push(r.playerName)
    together.item.playerIds.push(r.playerId)
    together.item.allManaged &&= r.managed
    together.item.lines += 1
    if (r.card) {
      together.item.failedCents += r.amountCents
      together.item.card ??= r.card
      together.item.howText = r.howText
      together.item.method = r.method
      together.item.due = r.due
    }
    if (r.orCard) {
      together.item.orCard ??= r.orCard
      together.item.due = r.due
    }
    together.item.amountCents += r.amountCents
    together.item.claimCents += r.claimCents
    together.item.claim ??= r.claim
    together.item.playerName = playersText(together.names)
    together.item.names = playersText(together.names)
    together.item.waiting = together.item.waiting && r.waiting
    together.item.cardFailed = together.item.cardFailed || r.cardFailed
    together.item.note ??= r.note
  }
  const items: ToPayItem[] = grouped.map(({ due, card, orCard, claim, claimCents, lines, failedCents, kids, playerIds, allManaged, kidName, playerId: _playerId, managed: _managed, self: _self, ...raw }) => {
    const cents = card ? raw.amountCents + (lines > 1 ? processingFeeCents(failedCents) : cardFeeNow(raw.amountCents, card.priceCents >= 0 ? card : null)) : raw.amountCents
    const orCardTotal = orCard ? cents + (lines > 1 ? processingFeeCents(cents) : cardFeeNow(cents, orCard.card)) : 0
    const orCardHow = orCard && !card ? TO_PAY_COPY.orCard.replace('{amount}', formatMoney(cents)).replace('{ways}', nameOr(orCard.ways)).replace('{card}', formatMoney(orCardTotal)) : null
    if (allManaged && playerIds.length === lines && playerIds.every((id) => id !== null) && new Set(playerIds).size === 1) solo.set(raw.bookingId ?? raw.registrationId ?? '', kidName)
    const item = { ...raw, amountCents: cents, amountText: formatMoney(raw.waiting ? claimCents : cents), ...(orCardHow ? { howText: orCardHow, method: orCard!.ways[0] } : {}), ...(raw.waiting ? { howText: null, method: null } : {}) }
    const waitingLine = claim ? TO_PAY_COPY.waitingConfirm.replace('{coach}', claim).replace('{amount}', formatMoney(claimCents)) : null
    const line = waitingLine ?? (due ? dueText(due, item.amountCents) : item.dueText)
    const atCourt = Boolean(due && due.method === 'cash' && !due.failed && !claim && new Date(dueAfterFailure(new Date(due.startsAt), due.failedAt)).getTime() > businessNow().getTime())
    return { ...item, dueText: line, howText: line?.startsWith('Bring ') ? null : item.howText, whose: kids.length ? playersText(kids) : '', atCourt }
  })
  if (!items.length) return { toPay: null, solo, regMembers }
  const payable = items.filter((i) => i.amountCents > 0)
  const totalCents = payable.reduce((sum, i) => sum + i.amountCents, 0)
  const title = payable.length ? TO_PAY_COPY.title.replace('{items}', `${payable.length} ${payable.length === 1 ? 'item' : 'items'}`).replace('{amount}', formatMoney(totalCents)) : TO_PAY_COPY.nothingNow
  return { toPay: { title, totalCents, count: payable.length, items }, solo, regMembers }
}
