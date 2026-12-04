import { existsSync, readdirSync, readFileSync } from 'fs'
import path from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { ledgerRowHref } from '@/lib/ledger-link'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

type Class =
  | 'same' | 'removed_by_approval' | 'replaced_by_order_command'
  | 'gap_member_action_on_order' | 'gap_order_scope_broader' | 'gap_before_pay_window' | 'gap_unmappable_order' | 'gap_pay_later_or_held' | 'gap_guardian_order'
  | 'gap_legacy_shows_refused' | 'gap_order_method_change' | 'gap_not_yet' | 'gap_claim_answer' | 'gap_fix_paid' | 'gap_undo_after_got_it' | 'gap_confirmation_differs'
const APPROVED_REMOVALS = ['bookings.notReceived', 'events.notReceived', 'orders.notReceived']
const PASSES: Class[] = ['same', 'removed_by_approval']

interface Legacy { who: 'provider' | 'payer'; item: string; action: 'gotIt' | 'remind' | 'notYet' | 'pay' | 'iPaid' | 'claimAnswer' | 'refundSent' | 'fixPaid' | 'undo' | 'waiting' | 'checkout' | 'letGo' | 'changeMethod'; command: string; input: Record<string, string>; method?: string | null; methods?: string[]; confirm?: string | null; claimed?: boolean; before?: boolean; held?: boolean; booker?: boolean; detailOnly?: boolean; amountCents?: number }
interface Verdict { legacy: Legacy; cls: Class | string }

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const kids = await Promise.all(['Noah Kim', 'Leo Kim', 'Ava Kim', 'Zed Kim', 'Ivy Kim', 'Max Kim', 'Eli Kim', 'Sue Kim'].map(kid))
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null, ...over,
  })).sessionIds[0]
  const camp = async (title: string, methods: string[] = ['venmo']) => {
    const startDate = daysFromToday(10)
    const made = await as(coach)('events.create', {
      title, audience: 'juniors', methods, capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    return { eventId: made.event.id, optionId: (await as(coach)('events.get', { eventId: made.event.id })).options[0].id }
  }
  return { coach, dave, kids, lesson, camp }
}

async function richWorld() {
  const w = await world()
  const { dave, kids, lesson, camp } = w
  const [noah, leo, ava, zed, ivy, max, eli, sue] = kids
  const venmoLesson = await lesson({ startTime: '06:00' })
  await as(dave)('bookings.create', { sessionId: venmoLesson, playerIds: [noah], method: 'venmo' })
  await startSession(venmoLesson)
  const cashLesson = await lesson({ startTime: '07:00', methods: ['cash'] })
  await as(dave)('bookings.create', { sessionId: cashLesson, playerIds: [leo], method: 'cash' })
  await startSession(cashLesson)
  const claimedLesson = await lesson({ startTime: '08:00' })
  const claimed = await as(dave)('bookings.create', { sessionId: claimedLesson, playerIds: [ava], method: 'venmo' })
  await startSession(claimedLesson)
  await as(dave)('bookings.markSent', { bookingId: claimed.booking.id, method: 'venmo' })
  const failedCard = await lesson({ startTime: '10:00', methods: ['card', 'venmo'], cardTiming: 'at_booking' })
  const failed = await as(dave)('bookings.create', { sessionId: failedCard, playerIds: [zed], method: 'card' })
  await db.query(`UPDATE payments SET status = 'canceled' WHERE booking_id = $1`, [failed.booking.id])
  await db.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL, charge_failed_at = now() WHERE id = $1`, [failed.booking.id])
  await startSession(failedCard)
  const orderSession = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '11:00' })
  await as(dave)('bookings.create', { sessionId: orderSession, playerIds: [noah, leo], method: 'venmo', requestId: 'req-cov-order' })
  await startSession(orderSession)
  const claimedOrderSession = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '13:00' })
  const claimedOrder = await as(dave)('bookings.create', { sessionId: claimedOrderSession, playerIds: [ivy, max], method: 'venmo', requestId: 'req-cov-order-claimed' })
  await startSession(claimedOrderSession)
  await as(dave)('orders.markSent', { orderId: claimedOrder.order!.id, method: 'venmo' })
  const partSession = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '12:00' })
  const part = await as(dave)('bookings.create', { sessionId: partSession, playerIds: [ava, zed], method: 'venmo', requestId: 'req-cov-part' })
  await startSession(partSession)
  await as(dave)('bookings.markSent', { bookingId: part.bookings[0].id, method: 'venmo' })
  const laterSession = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '15:00', methods: ['card'], cardTiming: 'after_session' })
  const later = await as(dave)('bookings.create', { sessionId: laterSession, playerIds: [eli, sue], method: 'card', requestId: 'req-cov-later' })
  await db.query(`UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = now() WHERE order_id = $1`, [later.order!.id])
  const heldSession = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startDate: daysFromToday(7), startTime: '16:00', methods: ['card'], cardTiming: 'at_booking' })
  await as(dave)('bookings.create', { sessionId: heldSession, playerIds: [noah, leo], method: 'card', requestId: 'req-cov-held' })
  const upcoming = await lesson({ startDate: daysFromToday(8), startTime: '14:00' })
  await as(dave)('bookings.create', { sessionId: upcoming, playerIds: [noah], method: 'venmo' })
  const upcomingOrder = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startDate: daysFromToday(9), startTime: '14:30' })
  await as(dave)('bookings.create', { sessionId: upcomingOrder, playerIds: [ava, zed], method: 'venmo', requestId: 'req-cov-upcoming-order' })
  const c1 = await camp('Camp one')
  await as(dave)('events.register', { eventId: c1.eventId, photoConsent: true, method: 'venmo', requestId: 'req-cov-camp-1', entries: [{ playerId: noah, optionId: c1.optionId }] })
  const c2 = await camp('Camp two')
  const campOrder = await as(dave)('events.register', { eventId: c2.eventId, photoConsent: true, method: 'venmo', requestId: 'req-cov-camp-2', entries: [{ playerId: leo, optionId: c2.optionId }, { playerId: ava, optionId: c2.optionId }] })
  await as(dave)('orders.markSent', { orderId: campOrder.order!.id, method: 'venmo' })
  const heldLesson = await lesson({ startDate: daysFromToday(9), startTime: '10:00', methods: ['card', 'venmo'], cardTiming: 'at_booking' })
  await as(dave)('bookings.create', { sessionId: heldLesson, playerIds: [noah], method: 'card' })
  const heldCamp = await camp('Camp held', ['card', 'venmo'])
  await as(dave)('events.register', { eventId: heldCamp.eventId, photoConsent: true, method: 'card', requestId: 'req-cov-held-camp', entries: [{ playerId: ava, optionId: heldCamp.optionId }] })
  const paidOrderSession = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '21:00' })
  const paidOrder = await as(dave)('bookings.create', { sessionId: paidOrderSession, playerIds: [leo, ava], method: 'venmo', requestId: 'req-cov-paid-order' })
  await startSession(paidOrderSession)
  await as(dave)('orders.markSent', { orderId: paidOrder.order!.id, method: 'venmo' })
  await as(w.coach)('orders.markPaid', { orderId: paidOrder.order!.id, method: 'venmo' })
  const goneLesson = await lesson({ startTime: '19:00', methods: ['venmo'] })
  await as(dave)('bookings.create', { sessionId: goneLesson, playerIds: [eli], method: 'venmo' })
  await startSession(goneLesson)
  const goneOrder = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '20:00', methods: ['venmo'] })
  await as(dave)('bookings.create', { sessionId: goneOrder, playerIds: [ivy, max], method: 'venmo', requestId: 'req-cov-gone-order' })
  await startSession(goneOrder)
  await db.query(`UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id IN (SELECT offering_id FROM sessions WHERE id = ANY($1))`, [[goneLesson, goneOrder]])
  const offeredLesson = await lesson({ startTime: '22:00', methods: ['venmo'] })
  const offered = await as(dave)('bookings.create', { sessionId: offeredLesson, playerIds: [sue], method: 'venmo' })
  await startSession(offeredLesson)
  await db.query(`UPDATE bookings SET status = 'offered', offer_expires_at = now() + interval '1 hour' WHERE id = $1`, [offered.booking.id])
  await db.query(`UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)`, [offeredLesson])
  const guardianOrder = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '17:00' })
  const g = await as(dave)('bookings.create', { sessionId: guardianOrder, playerIds: [zed, ivy], method: 'venmo', requestId: 'req-cov-guardian' })
  await startSession(guardianOrder)
  const eve = await makeUser('Eve Kim')
  await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE order_id = $1`, [g.order!.id, eve.userId])
  await db.query(`UPDATE orders SET payer_user_id = $2 WHERE id = $1`, [g.order!.id, eve.userId])
  const paidLesson = await lesson({ startTime: '18:00', methods: ['cash'] })
  const paid = await as(dave)('bookings.create', { sessionId: paidLesson, playerIds: [eli], method: 'cash' })
  await startSession(paidLesson)
  await as(w.coach)('bookings.markPaid', { bookingId: paid.booking.id, method: 'cash' })
  await db.query(`INSERT INTO refunds_due (id, provider_id, booking_id, amount_cents, method, reason) VALUES ('rfd_cov_1', $1, $2, 4500, 'venmo', 'Lesson cancelled')`, [w.coach.providerId, claimed.booking.id])
  await db.query(`INSERT INTO claim_checks (id, provider_id, booking_id, claim_cents, method, claimed_at, reason) VALUES ('clc_cov_1', $1, $2, 9000, 'venmo', now() - interval '3 days', 'closed')`, [w.coach.providerId, claimed.booking.id])
  return { ...w, guardianOrderId: g.order!.id, eve }
}

const orderOf = async (kind: 'booking' | 'registration', id: string) =>
  ((await db.query<{ orderId: string | null }>(`SELECT order_id AS "orderId" FROM ${kind === 'booking' ? 'bookings' : 'event_registrations'} WHERE id = $1`, [id]))[0]?.orderId ?? null)
const asKind = (input: Record<string, string>): { kind: 'booking' | 'registration'; id: string } | null => (input.bookingId ? { kind: 'booking', id: input.bookingId } : input.registrationId ? { kind: 'registration', id: input.registrationId } : null)

async function providerLegacy(coach: Actor): Promise<Legacy[]> {
  const summary = await as(coach)('money.summary', { days: 30 })
  const out: Legacy[] = []
  type OwedRow = { actions: { markPaid: boolean; notReceived: boolean }; markPaidMethod: string | null; markPaidConfirm: string; canRemind: boolean; sentClaim: unknown }
  const rows = [
    ...summary.owed.map((o) => ({ ns: 'bookings', key: 'bookingId', id: o.bookingId, o: o as never as OwedRow })),
    ...summary.owedEvents.map((o) => ({ ns: 'events', key: 'registrationId', id: o.registrationId, o: o as never as OwedRow })),
  ]
  for (const r of rows) {
    const item = `${r.ns} ${r.id}`
    const input = { [r.key]: r.id }
    if (r.o.actions.markPaid) {
      out.push({ who: 'provider', item, action: 'gotIt', command: `${r.ns}.markPaid`, input, method: r.o.markPaidMethod, confirm: r.o.markPaidConfirm, claimed: Boolean(r.o.sentClaim) })
      out.push({ who: 'provider', item, action: 'undo', command: `${r.ns}.unmarkPaid`, input })
    }
    if (r.o.canRemind && !r.o.sentClaim) out.push({ who: 'provider', item, action: 'remind', command: 'money.remind', input })
    if (r.o.actions.notReceived) out.push({ who: 'provider', item, action: 'notYet', command: `${r.ns}.notReceived`, input })
  }
  for (const c of summary.claims?.rows ?? []) {
    const ns = c.orderId ? 'orders' : c.bookingId ? 'bookings' : 'events'
    const input: Record<string, string> = c.orderId ? { orderId: c.orderId } : c.bookingId ? { bookingId: c.bookingId } : { registrationId: c.registrationId! }
    const item = `claim ${Object.values(input)[0]}`
    out.push({ who: 'provider', item, action: 'gotIt', command: `${ns}.markPaid`, input, method: c.markPaidMethod, confirm: c.markPaidConfirm, claimed: true })
    if (ns !== 'orders') out.push({ who: 'provider', item, action: 'undo', command: `${ns}.unmarkPaid`, input })
    out.push({ who: 'provider', item, action: 'notYet', command: `${ns}.notReceived`, input })
  }
  for (const u of summary.comingUp?.rows ?? []) {
    if (u.actions.markPaid) out.push({ who: 'provider', item: `coming up ${u.bookingId}`, action: 'gotIt', command: 'bookings.markPaid', input: { bookingId: u.bookingId }, method: u.markPaidMethod, confirm: u.markPaidConfirm, before: true })
  }
  for (const c of summary.claimChecks?.rows ?? []) {
    out.push({ who: 'provider', item: `claim check ${c.id}`, action: 'claimAnswer', command: 'money.claimAnswer', input: { checkId: c.id, got: 'true' } })
    out.push({ who: 'provider', item: `claim check ${c.id}`, action: 'claimAnswer', command: 'money.claimAnswer', input: { checkId: c.id, got: 'false' } })
  }
  for (const r of summary.toRefund) {
    const ns = r.bookingId ? 'bookings' : 'events'
    out.push({ who: 'provider', item: `refund ${r.bookingId ?? r.registrationId}`, action: 'refundSent', command: `${ns}.refundSent`, input: r.bookingId ? { bookingId: r.bookingId } : { registrationId: r.registrationId! }, amountCents: r.amountCents })
  }
  for (const r of summary.rows) {
    if (!r.fix) continue
    const target = r.fix.target as Record<string, string>
    const ns = target.bookingId ? 'bookings' : 'events'
    const others = r.fix.methods.filter((m) => m !== r.fix!.current)
    if (others.length) out.push({ who: 'provider', item: `receipt ${Object.values(target)[0]}`, action: 'fixPaid', command: `${ns}.changePaid`, input: target, methods: others })
    out.push({ who: 'provider', item: `receipt ${Object.values(target)[0]}`, action: 'fixPaid', command: `${ns}.markNotPaid`, input: target, confirm: r.fix.notPaidConfirm })
  }
  return out
}

async function payerLegacy(dave: Actor): Promise<Legacy[]> {
  const viewerId = dave.userId
  const toPay = await as(dave)('payments.toPay', {})
  const out: Legacy[] = []
  for (const item of toPay?.items ?? []) {
    const detail = item.bookingId
      ? await as(dave)('bookings.get', { bookingId: item.bookingId })
      : await as(dave)('events.registration', { registrationId: item.registrationId! })
    const ns = item.bookingId ? 'bookings' : 'events'
    const input: Record<string, string> = item.bookingId ? { bookingId: item.bookingId } : { registrationId: item.registrationId! }
    const label = `toPay ${Object.values(input)[0]}${item.orderId ? ' (order)' : ''}`
    const how = detail.howToPay
    if (detail.hold) {
      const booker = item.bookingId ? (await db.query<{ b: boolean }>(`SELECT booked_by_user_id = $2 AS b FROM bookings WHERE id = $1`, [item.bookingId, viewerId]))[0].b
        : (await db.query<{ b: boolean }>(`SELECT booked_by_user_id = $2 AS b FROM event_registrations WHERE id = $1`, [item.registrationId, viewerId]))[0].b
      out.push({ who: 'payer', item: label, action: 'checkout', command: `${ns}.checkout`, input, held: true })
      out.push({ who: 'payer', item: label, action: 'letGo', command: 'checkout.letGo', input, held: true, booker })
      continue
    }
    const pay = Boolean(detail.canPayBalance)
    const sent = Boolean(how?.canMarkSent)
    if (item.waiting) {
      expect(pay || sent).toBe(false)
      out.push({ who: 'payer', item: `${label} (waiting)`, action: 'waiting', command: 'none', input })
      continue
    }
    if (pay) out.push({ who: 'payer', item: label, action: 'pay', command: `${ns}.payBalance`, input })
    const change = (detail as { changeMethod?: { options: { method: string }[] } | null }).changeMethod
    if (change) out.push({ who: 'payer', item: label, action: 'changeMethod', command: 'bookings.changeMethod', input, methods: change.options.map((o) => o.method).filter((m) => m !== 'card') })
    if (sent) out.push({ who: 'payer', item: label, action: 'iPaid', command: `${ns}.markSent`, input, methods: [how!.venmo ? 'venmo' : null, how!.zelle ? 'zelle' : null].filter((m): m is string => Boolean(m)) })
  }
  const listed = new Set((toPay?.items ?? []).flatMap((i) => (i.bookingId ? [i.bookingId] : [])))
  const listedOrders = new Set((toPay?.items ?? []).flatMap((i) => (i.orderId ? [i.orderId] : [])))
  const mine = await db.query<{ id: string; orderId: string | null }>(`SELECT id, order_id AS "orderId" FROM bookings WHERE booked_by_user_id = $1 OR player_id IN (SELECT id FROM players WHERE guardian_user_id = $1) ORDER BY id`, [viewerId])
  for (const b of mine) {
    if (listed.has(b.id) || (b.orderId && listedOrders.has(b.orderId))) continue
    const detail = await as(dave)('bookings.get', { bookingId: b.id })
    const change = (detail as { changeMethod?: { options: { method: string }[] } | null }).changeMethod
    if (change) out.push({ who: 'payer', item: `detail ${b.id}`, action: 'changeMethod', command: 'bookings.changeMethod', input: { bookingId: b.id }, methods: change.options.map((o) => o.method).filter((m) => m !== 'card'), detailOnly: true })
  }
  return out
}

function subjectInput(action: { command: string; input: Record<string, string> }) {
  if (action.command !== 'orders.markPaid') return action.input
  const { ledgerSnapshot, ...subject } = action.input
  return /^[a-f0-9]{64}$/.test(ledgerSnapshot ?? '') ? subject : null
}

async function classify(legacy: Legacy, viewer: Actor): Promise<Verdict> {
  const l = await as(viewer)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
  const side = legacy.who === 'provider' ? 'receive' : 'pay'
  const rows = l.pending.filter((r) => r.side === side)
  if (legacy.action === 'notYet') return { legacy, cls: APPROVED_REMOVALS.includes(legacy.command) ? 'removed_by_approval' : 'gap_not_yet' }
  if (legacy.action === 'claimAnswer') return { legacy, cls: 'gap_claim_answer' }
  if (legacy.action === 'refundSent') {
    const matches = rows.filter((r) => r.actions.some((a) => a.key === 'iRefunded' && a.command === legacy.command && a.input.refundId &&
      Object.entries(legacy.input).every(([k, v]) => a.input[k] === v)))
    return { legacy, cls: matches.length && matches.reduce((cents, row) => cents - row.amountCents, 0) === legacy.amountCents ? 'same' : `MISSING refund ${legacy.item}` }
  }
  if (legacy.action === 'fixPaid') {
    const rowsDone = l.completed.flatMap((m) => m.rows).filter((r) => r.side === 'receive')
    const found = rowsDone.flatMap((r) => r.actions).find((a) => a.command === legacy.command && JSON.stringify(a.input) === JSON.stringify(legacy.input))
    if (!found) return { legacy, cls: 'gap_fix_paid' }
    if (legacy.methods) return { legacy, cls: JSON.stringify([...(found.methods ?? [])].sort()) === JSON.stringify([...legacy.methods].sort()) ? 'same' : (`MISSING fix methods ${legacy.item}` as Class) }
    return { legacy, cls: (found.confirm ?? null) === (legacy.confirm ?? null) ? 'same' : 'gap_confirmation_differs' }
  }
  const target = asKind(legacy.input)
  const orderId = legacy.input.orderId ?? (target ? await orderOf(target.kind, target.id) : null)
  const own = target ? rows.find((r) => r.kind === target.kind && r.ref === target.id) : undefined
  const orderRow = orderId ? rows.find((r) => r.kind === 'order' && r.ref === orderId) : undefined
  if (legacy.action === 'undo') {
    const same = rows.some((r) => r.actions.some((a) => a.key === 'gotIt' && a.command === legacy.command.replace('unmarkPaid', 'markPaid') && JSON.stringify(a.input) === JSON.stringify(legacy.input)))
    return { legacy, cls: same ? 'same' : 'gap_undo_after_got_it' }
  }
  if (legacy.action === 'waiting') {
    const row = orderRow ?? own
    if (row) return { legacy, cls: row.actions.some((a) => a.key === 'pay' || a.key === 'iPaid') ? (`MISSING waiting row offers a payer action ${legacy.item}` as Class) : 'same' }
    return { legacy, cls: l.pendingIncomplete ? 'gap_unmappable_order' : (`MISSING no row for waiting item ${legacy.item}` as Class) }
  }
  const exact = rows.flatMap((r) => r.actions.map((a) => ({ r, a }))).find(({ a }) => a.command === legacy.command && JSON.stringify(subjectInput(a)) === JSON.stringify(legacy.input))
  if (exact) {
    const { a } = exact
    if (legacy.action === 'gotIt') {
      const methodOk = a.defaultMethod === (legacy.method ?? null) && (legacy.method === null || (a.methods ?? []).includes(legacy.method!))
      if (!methodOk) return { legacy, cls: `MISSING method semantics ${legacy.item}` }
      return { legacy, cls: (a.confirm ?? null) === (legacy.confirm ?? null) ? 'same' : 'gap_confirmation_differs' }
    }
    if (legacy.action === 'iPaid' || legacy.action === 'changeMethod') return { legacy, cls: JSON.stringify([...(a.methods ?? [])].sort()) === JSON.stringify([...(legacy.methods ?? [])].sort()) ? 'same' : (`MISSING methods ${legacy.item}` as Class) }
    return { legacy, cls: 'same' }
  }
  if (legacy.before && !orderRow) return { legacy, cls: 'gap_before_pay_window' }
  if (legacy.held && orderRow) return { legacy, cls: 'gap_pay_later_or_held' }
  if (legacy.action === 'changeMethod' && orderRow) return { legacy, cls: 'gap_order_method_change' }
  if (legacy.action === 'letGo' && legacy.booker === false) return { legacy, cls: 'gap_legacy_shows_refused' }
  if (orderRow) {
    const wanted = legacy.action
    const order = orderRow.actions.find((a) => {
      const subject = subjectInput(a)
      return a.key === wanted && subject?.orderId === orderId && Object.keys(subject).length === 1
    })
    if (order) {
      const intentional = legacy.who === 'payer' || (wanted === 'gotIt' && order.command === 'orders.markPaid') || (wanted === 'remind' && order.command === 'money.remind')
      return { legacy, cls: intentional ? 'replaced_by_order_command' : 'gap_order_scope_broader' }
    }
    if (legacy.who === 'payer') return { legacy, cls: 'gap_guardian_order' }
    return { legacy, cls: 'gap_member_action_on_order' }
  }
  if (own) {
    if (orderId) return { legacy, cls: legacy.who === 'payer' ? 'gap_pay_later_or_held' : 'gap_member_action_on_order' }
    return { legacy, cls: `MISSING row without action ${legacy.item}` }
  }
  if (legacy.detailOnly) return { legacy, cls: `MISSING detail-only action without a Pending row ${legacy.item}` }
  if (l.pendingIncomplete) return { legacy, cls: 'gap_unmappable_order' }
  return { legacy, cls: `MISSING no row ${legacy.item}` }
}

const tally = (v: Verdict[]) => v.reduce<Record<string, number>>((m, x) => ({ ...m, [x.cls]: (m[x.cls] ?? 0) + 1 }), {})
const missing = (v: Verdict[]) => v.filter((x) => x.cls.startsWith('MISSING')).map((x) => `${x.cls} :: ${x.legacy.action} ${x.legacy.item}`)
const gate = async (viewer: Actor, v: Verdict[]) => {
  const l = await as(viewer)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
  const blockers = v.filter((x) => !PASSES.includes(x.cls as Class))
  return { fixtureOpen: l.pendingIncomplete === false && blockers.length === 0, pendingIncomplete: l.pendingIncomplete, blockers: blockers.length }
}


type CommandClass = 'dynamic_comparison' | 'read' | 'static_gap' | 'outside_pending'

const STATIC_GAP_COMMANDS = [
  'bookings.changeMethod', 'bookings.changePaid', 'bookings.checkout', 'bookings.markNotPaid', 'bookings.refundSent', 'bookings.usePrepaid', 'checkout.letGo',
  'events.changePaid', 'events.checkout', 'events.markNotPaid', 'events.refundSent', 'money.claimAnswer',
]
const PARITY_EVIDENCE: Record<string, string> = {
  'bookings.checkout': 'standalone held booking: exact command and target offered to the booker or guardian and run from its descriptor (ledger-held-actions); held orders stay the named gap gap_pay_later_or_held',
  'events.checkout': 'standalone held registration: exact command and target offered to the booker or guardian and run from its descriptor (ledger-held-actions); held orders stay the named gap gap_pay_later_or_held',
  'bookings.changePaid': 'Completed outside receipt of exactly one booking, the existing paidFixes rules, the other ways only; run from its descriptor (ledger-fix-paid); an order paid in one go stays the named gap gap_fix_paid',
  'events.changePaid': 'Completed outside receipt of exactly one registration, the existing paidFixes rules; run from its descriptor (ledger-fix-paid); an order paid in one go stays the named gap gap_fix_paid',
  'bookings.markNotPaid': 'Completed outside receipt of exactly one booking with the existing not-paid confirmation, run from its descriptor (ledger-fix-paid); an order paid in one go stays the named gap gap_fix_paid',
  'events.markNotPaid': 'Completed outside receipt of exactly one registration with the existing not-paid confirmation, run from its descriptor (ledger-fix-paid); an order paid in one go stays the named gap gap_fix_paid',
  'bookings.changeMethod': 'OWED-NOW rows only (an outside way is owed by the payer as soon as it is booked, so future confirmed bookings are included): standalone booking, the existing player-side predicate (way chosen is no longer taken, due or failed, no claim) and the session’s direct ways, run from its descriptor (ledger-change-method); the detail now uses the command’s booking-status eligibility (an offered booking shows none; every accepted status keeps it), an order member stays gap_order_method_change; a legacy detail action on a booking the ledger has no row for would now be reported as unclassified, not named; the projection’s positive-amount check never decides alone (a free offering has no accepted ways)',
  'bookings.refundSent': 'Each booking obligation uses its exact refundId; the rows sum to the legacy refund total.',
  'events.refundSent': 'Each registration obligation uses its exact refundId; the rows sum to the legacy refund total.',
  'checkout.letGo': 'standalone held row, booker only (the real command refuses a guardian who did not book, which legacy still shows as gap_legacy_shows_refused); held orders stay the named gap gap_pay_later_or_held',
}
const APPROVED_STATIC: Record<string, string> = {}

const STATIC_GAP_DECISIONS: Record<string, string> = {
  'bookings.usePrepaid': 'Money has no prepaid redemption action. The eligible booker can open the existing authorized booking detail at /b/[id] and use one matching prepaid private lesson there.',
  'money.claimAnswer': 'claim checks are questions about a cancelled lesson or sign-up that is not in Pending: needs a row or attachment shape and a destination',
}

const GAP_CLASS_REASONS: Record<string, string> = {
  gap_member_action_on_order: 'legacy member actions that have no exact whole-order replacement in the Money ledger',
  gap_order_scope_broader: 'an order command that acts on more than the legacy member action',
  gap_before_pay_window: 'legacy Got it before the pay window opens on an order member or a claimed booking has no Pending row (a standalone unclaimed outside-way booking now has the ledger-only early row)',
  gap_unmappable_order: 'members of an order the eligible read cannot map; pendingIncomplete keeps its meaning',
  gap_pay_later_or_held: 'a held or pay-later order has no exact order command: a member id resolves to the whole order or releases every held sibling',
  gap_guardian_order: 'the guardian who did not book is shown the legacy order actions but the order commands require the booker',
  gap_legacy_shows_refused: 'legacy shows release to a guardian who did not book although the real command refuses them',
  gap_order_method_change: 'no order-level change of the one way to pay; the member command would split the order',
  gap_not_yet: 'a Not yet command outside the list approved for removal from Money',
  gap_claim_answer: 'claim checks need a row shape and destination',
  gap_fix_paid: 'an order paid in one go has per-member legacy fixes and one aggregated row',
  gap_undo_after_got_it: 'undo travels with the same markPaid response only where the ledger offers the identical command',
  gap_confirmation_differs: 'the legacy claim and owed cards carry a confirmation text where the projection has none',
}

const GAP_CLASSES = [
  'gap_member_action_on_order', 'gap_order_scope_broader', 'gap_before_pay_window', 'gap_unmappable_order', 'gap_pay_later_or_held', 'gap_guardian_order',
  'gap_legacy_shows_refused', 'gap_order_method_change', 'gap_not_yet', 'gap_claim_answer', 'gap_fix_paid',
  'gap_undo_after_got_it', 'gap_confirmation_differs',
] as const satisfies readonly Class[]

const CUTOVER_RECORD = {
  pendingIncludesEarlyRows: true,
  remainingGaps: ['claimed_standalone_upcoming', 'claim_answer'],
}

const ROSTER_SURFACES: Record<string, string[]> = {
  'app/(app)/sessions/[id]/session-manage.tsx': ['bookings.admit', 'bookings.waiveFee'],
  'app/(app)/events/[id]/signups.tsx': ['events.admit', 'events.waive'],
}

const IMPORT_SCANNER_LIMITS = [
  'follows only static `from` specifiers (import and export-from), never import() or require(): a file that uses either fails the test',
  'resolves only the @/ alias and relative specifiers; package imports are not followed',
  'follows only components/, app/(app)/money, app/(public)/b/ and app/(app)/r/: lib/, server/ and every other app route are not scanned',
  'does not follow links (href or router.push) to other pages, so a destination page reached by navigation is not inventoried here',
  'recognises useCommand, call and run with a literal first argument and runAs(...)(literal); anything else is flagged as non-literal',
]

function cutoverVerdict(fixtureOpen: boolean, verdicts: Verdict[]): { open: boolean; reasons: string[] } {
  const reasons: string[] = []
  const staticGaps = Object.entries(COMMAND_CLASS).filter(([, c]) => c === 'static_gap').map(([k]) => k)
  if (staticGaps.length) reasons.push(`static gaps: ${staticGaps.length}`)
  const unapproved = verdicts.filter((v) => !PASSES.includes(v.cls as Class))
  if (unapproved.length) reasons.push(`unapproved legacy gaps: ${unapproved.length}`)
  if (!fixtureOpen) reasons.push('fixture gate closed')
  return { open: reasons.length === 0, reasons }
}
const COMMAND_CLASS: Record<string, CommandClass> = {
  'bookings.markPaid': 'dynamic_comparison', 'events.markPaid': 'dynamic_comparison', 'orders.markPaid': 'dynamic_comparison',
  'bookings.notReceived': 'dynamic_comparison', 'events.notReceived': 'dynamic_comparison', 'orders.notReceived': 'dynamic_comparison',
  'bookings.unmarkPaid': 'dynamic_comparison', 'events.unmarkPaid': 'dynamic_comparison', 'money.remind': 'dynamic_comparison',
  'bookings.markSent': 'dynamic_comparison', 'events.markSent': 'dynamic_comparison', 'orders.markSent': 'dynamic_comparison',
  'bookings.payBalance': 'dynamic_comparison', 'events.payBalance': 'dynamic_comparison',
  'bookings.usePrepaid': 'static_gap', 'money.claimAnswer': 'static_gap',
  'bookings.refundSent': 'dynamic_comparison', 'events.refundSent': 'dynamic_comparison',
  'bookings.changePaid': 'dynamic_comparison', 'events.changePaid': 'dynamic_comparison', 'bookings.markNotPaid': 'dynamic_comparison', 'events.markNotPaid': 'dynamic_comparison',
  'bookings.checkout': 'dynamic_comparison', 'events.checkout': 'dynamic_comparison', 'checkout.letGo': 'dynamic_comparison', 'bookings.changeMethod': 'dynamic_comparison',
  'credits.sold': 'read', 'money.ledger': 'read', 'money.month': 'read', 'money.summary': 'read', 'provider.settings': 'read', 'payHow.get': 'read',
  'payments.mine': 'read', 'payments.toPay': 'read', 'events.registration': 'read', 'bookings.get': 'read', 'bookings.moveTargets': 'read',
  'money.monthCsv': 'outside_pending', 'payouts.refresh': 'outside_pending', 'bookings.cancel': 'outside_pending', 'events.cancelRegistration': 'outside_pending',
  'bookings.acceptInvite': 'outside_pending', 'bookings.declineInvite': 'outside_pending', 'bookings.move': 'outside_pending', 'bookings.moveAnswer': 'outside_pending',
  'messages.start': 'outside_pending',
}
const OUTSIDE_PENDING: Record<string, string> = {
  'money.monthCsv': 'CSV export of a Completed month on the Money screen: a separate cutover item, not a Pending row action',
  'payouts.refresh': 'payout setup status refresh on How I get paid',
  'bookings.cancel': 'cancel a lesson from the detail page', 'events.cancelRegistration': 'cancel a camp registration from the detail page',
  'bookings.acceptInvite': 'accept an invited lesson', 'bookings.declineInvite': 'decline an invited lesson',
  'bookings.move': 'reschedule a lesson', 'bookings.moveAnswer': 'answer a coach reschedule', 'messages.start': 'message the coach',
}
const MANUAL_DISPATCH: Record<string, string> = {
  'app/(app)/money/money-ledger-row.tsx: call(request.command, request.input as never)': 'An existing command and authorized input from the row descriptor, checked by ledgerActionRequest before dispatch',
  'app/(app)/money/money-ledger-row.tsx: run(asking, event.currentTarget.dataset.method)': 'The selected row descriptor and a method chosen from that descriptor',
  'app/(app)/money/money-ledger-row.tsx: run(action)': 'The row descriptor for a visible action with no extra confirmation or method selection',
  'app/(app)/money/remind-button.tsx: run(true)': 'local ClaimAnswerButtons helper, always money.claimAnswer with got=true',
  'app/(app)/money/remind-button.tsx: run(false)': 'local ClaimAnswerButtons helper, always money.claimAnswer with got=false',
}
const PINNED_SOURCES: Record<string, { literal: string[]; nonLiteral: string[] }> = {
  'app/(app)/money/get-paid.tsx': { literal: ['credits.sold', 'money.month', 'money.summary', 'provider.settings'], nonLiteral: [] },
  'app/(app)/money/how-i-get-paid-row.tsx': { literal: ['payHow.get'], nonLiteral: [] },
  'app/(app)/money/how-i-get-paid/load.ts': { literal: ['payHow.get', 'payouts.refresh', 'provider.settings'], nonLiteral: [] },
  'app/(app)/money/money-ledger-row.tsx': { literal: [], nonLiteral: ['call(request.command, request.input as never)', 'run(asking, event.currentTarget.dataset.method)', 'run(action)'] },
  'app/(app)/money/money-ledger-screen.tsx': { literal: ['money.ledger', 'money.summary'], nonLiteral: [] },
  'app/(app)/money/month-controls.tsx': { literal: ['money.monthCsv'], nonLiteral: [] },
  'app/(app)/money/remind-button.tsx': {
    literal: ['bookings.changePaid', 'bookings.markNotPaid', 'bookings.markPaid', 'bookings.notReceived', 'bookings.refundSent', 'bookings.unmarkPaid', 'events.changePaid', 'events.markNotPaid', 'events.markPaid', 'events.notReceived', 'events.refundSent', 'events.unmarkPaid', 'money.claimAnswer', 'money.remind', 'orders.markPaid', 'orders.notReceived'],
    nonLiteral: ['run(true)', 'run(false)'],
  },
  'app/(app)/money/you-pay.tsx': { literal: ['payments.mine', 'payments.toPay'], nonLiteral: [] },
  'app/(app)/r/[id]/page.tsx': { literal: ['events.registration'], nonLiteral: [] },
  'app/(app)/r/[id]/registration-actions.tsx': { literal: ['events.cancelRegistration', 'events.checkout', 'events.payBalance'], nonLiteral: [] },
  'app/(public)/b/[id]/booking-actions.tsx': { literal: ['bookings.acceptInvite', 'bookings.cancel', 'bookings.changeMethod', 'bookings.checkout', 'bookings.declineInvite', 'bookings.payBalance', 'bookings.usePrepaid'], nonLiteral: [] },
  'app/(public)/b/[id]/cant-make-it.tsx': { literal: ['bookings.cancel', 'bookings.move', 'bookings.moveAnswer', 'bookings.moveTargets', 'messages.start'], nonLiteral: [] },
  'app/(public)/b/[id]/page.tsx': { literal: ['bookings.get'], nonLiteral: [] },
  'components/hold-notice.tsx': { literal: ['bookings.checkout', 'checkout.letGo', 'events.checkout'], nonLiteral: [] },
  'components/how-to-pay.tsx': { literal: ['bookings.markSent', 'events.markSent', 'orders.markSent'], nonLiteral: [] },
  'components/start-thread-button.tsx': { literal: ['messages.start'], nonLiteral: [] },
}

export function scanSource(src: string): { literal: string[]; nonLiteral: string[] } {
  const literal = new Set<string>()
  for (const m of src.matchAll(/(?<![.\w])(?:useCommand|call|run|command)\(\s*'([a-zA-Z0-9_.]+)'/g)) literal.add(m[1])
  for (const m of src.matchAll(/runAs\([^)]*\)\(\s*'([a-zA-Z0-9_.]+)'/g)) literal.add(m[1])
  const nonLiteral = [...src.matchAll(/(?<![.\w])(?:useCommand|call|run)\(\s*(?!['\s)])[^)]*\)/g)]
    .filter((m) => !/(?:function)\s*$/.test(src.slice(Math.max(0, m.index - 12), m.index)))
    .map((m) => m[0].replace(/\s+/g, ' '))
  return { literal: [...literal].sort(), nonLiteral }
}

function discoverSources(): { file: string; literal: string[]; nonLiteral: string[]; dynamicImport: boolean }[] {
  const root = path.join(process.cwd(), 'src')
  const entries = ['app/(app)/money', 'app/(public)/b/[id]', 'app/(app)/r/[id]']
  const files = new Set<string>()
  const queue: string[] = entries.flatMap((dir) => readdirSync(path.join(root, dir)).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(dir, f)))
  for (const dir of ['app/(app)/money/how-i-get-paid']) queue.push(...readdirSync(path.join(root, dir)).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(dir, f)))
  const resolve = (from: string, spec: string): string | null => {
    const base = spec.startsWith('@/') ? path.join(root, spec.slice(2)) : spec.startsWith('.') ? path.join(root, path.dirname(from), spec) : null
    if (!base) return null
    for (const ext of ['.tsx', '.ts', '/index.tsx', '/index.ts']) if (existsSync(base + ext)) return path.relative(root, base + ext)
    return null
  }
  while (queue.length) {
    const file = queue.pop()!
    if (files.has(file)) continue
    files.add(file)
    for (const m of readFileSync(path.join(root, file), 'utf8').matchAll(/from '([^']+)'/g)) {
      const target = resolve(file, m[1])
      if (target && (target.startsWith('components/') || target.startsWith('app/(app)/money') || target.startsWith('app/(public)/b/') || target.startsWith('app/(app)/r/'))) queue.push(target)
    }
  }
  return [...files].sort().map((file) => {
    const src = readFileSync(path.join(root, file), 'utf8')
    return { file, ...scanSource(src), dynamicImport: /(?<![.\w])(?:import|require)\(/.test(src) }
  })
}

const names = (v: Verdict[]) => Object.keys(tally(v))

describe('coverage of the existing Money view: every legacy action is compared by command, target, method and confirmation, and anything unmatched is a named gap (separate proof, not the cutover)', () => {
  it('the legacy action sources are discovered from the Money screen and the You pay detail pages, each file pins its literal commands, and non-literal dispatch is flagged for manual classification', () => {
    const found = discoverSources()
    const bySource = Object.fromEntries(found.map((f) => [f.file, { literal: f.literal, nonLiteral: f.nonLiteral }]).filter(([, v]) => (v as { literal: string[] }).literal.length || (v as { nonLiteral: string[] }).nonLiteral.length))
    expect(bySource).toEqual(PINNED_SOURCES)
    const discovered = new Set(found.flatMap((f) => f.literal))
    expect([...discovered].sort()).toEqual(Object.keys(COMMAND_CLASS).sort())
    for (const f of found) for (const snippet of f.nonLiteral) expect(MANUAL_DISPATCH[`${f.file}: ${snippet}`], `${f.file}: ${snippet} needs a manual classification`).toBeTruthy()
    expect(Object.keys(MANUAL_DISPATCH).sort()).toEqual(found.flatMap((f) => f.nonLiteral.map((n) => `${f.file}: ${n}`)).sort())
    expect(found.filter((f) => f.dynamicImport).map((f) => f.file)).toEqual([])
    expect(found.some((f) => f.file in ROSTER_SURFACES)).toBe(false)
    expect(IMPORT_SCANNER_LIMITS).toHaveLength(5)
  })

  it('the scanner itself flags what it cannot pin: a variable command, a template command and a bare run with a variable, while ignoring method calls and definitions', () => {
    const synthetic = [
      "const a = useCommand('bookings.markPaid')", 'const b = useCommand(name)', 'const c = await call(`${ns}.markPaid`, input)', "const d = await call('money.monthCsv', {})",
      'await run(cmd, {})', 'await remind.run(target)', 'async function run(got: boolean) {}', "const e = await run('money.summary', {})",
    ].join('\n')
    expect(scanSource(synthetic)).toEqual({ literal: ['bookings.markPaid', 'money.monthCsv', 'money.summary'], nonLiteral: ['useCommand(name)', 'call(`${ns}.markPaid`, input)', 'run(cmd, {})'] })
    const multiline = ['const m = await call(', '  `${ns}.markPaid`,', '  input,', ')', 'const n = useCommand(', '  name,', ')', "const o = await call(", "  'money.monthCsv',", '  {},', ')', 'const p = run(', ')'].join('\n')
    expect(scanSource(multiline)).toEqual({ literal: ['money.monthCsv'], nonLiteral: ['call( `${ns}.markPaid`, input, )', 'useCommand( name, )'] })
    expect(IMPORT_SCANNER_LIMITS.join(' ')).toMatch(/import\(\) or require\(\)/)
  })

  it('the static-gap inventory is pinned: a command leaves it only with recorded parity evidence or a named approval, not a label change; the CSV export and non-Money actions are classified', () => {
    const staticGaps = Object.entries(COMMAND_CLASS).filter(([, c]) => c === 'static_gap').map(([k]) => k).sort()
    for (const command of STATIC_GAP_COMMANDS) {
      const stillGap = COMMAND_CLASS[command] === 'static_gap'
      const evidenced = COMMAND_CLASS[command] === 'dynamic_comparison' && Boolean(PARITY_EVIDENCE[command])
      const approved = Boolean(APPROVED_STATIC[command])
      expect(stillGap || evidenced || approved, `${command} left the static gaps without parity evidence or an approval`).toBe(true)
    }
    expect(staticGaps).toEqual(STATIC_GAP_COMMANDS.filter((c) => !PARITY_EVIDENCE[c] && !APPROVED_STATIC[c]).sort())
    expect(Object.keys(PARITY_EVIDENCE).sort()).toEqual(['bookings.changeMethod', 'bookings.changePaid', 'bookings.checkout', 'bookings.markNotPaid', 'bookings.refundSent', 'checkout.letGo', 'events.changePaid', 'events.checkout', 'events.markNotPaid', 'events.refundSent'])
    expect(APPROVED_STATIC).toEqual({})
    expect(COMMAND_CLASS['money.monthCsv']).toBe('outside_pending')
    expect(OUTSIDE_PENDING['money.monthCsv']).toMatch(/CSV/)
    for (const [command, kind] of Object.entries(COMMAND_CLASS)) if (kind === 'outside_pending') expect(OUTSIDE_PENDING[command], command).toBeTruthy()
  })

  it('every remaining static gap and every gap class carries a recorded reason, so an unexplained gap or a silently dropped one fails', () => {
    const remaining = Object.entries(COMMAND_CLASS).filter(([, c]) => c === 'static_gap').map(([k]) => k).sort()
    expect(remaining).toEqual(Object.keys(STATIC_GAP_DECISIONS).sort())
    for (const [command, reason] of Object.entries(STATIC_GAP_DECISIONS)) expect(reason.length, command).toBeGreaterThan(30)
    for (const reason of Object.values(GAP_CLASS_REASONS)) expect(reason.length).toBeGreaterThan(30)
    expect(Object.keys(GAP_CLASS_REASONS).sort()).toEqual([...GAP_CLASSES].sort())
  })

  it('prepaid redemption has no ledger action and stays on the authorized booking detail', async () => {
    const { coach, dave, kids, lesson } = await world()
    const pack = await as(coach)('packages.save', { name: 'One private lesson', credits: 1, priceCents: 9000, durationMinutes: 60, kinds: ['private'] })
    await payCheckout((await as(dave)('packages.buy', { packageId: pack.id })).checkoutUrl)
    const sessionId = await lesson({ acceptsCredits: true, durationMinutes: 60 })
    const { booking } = await as(dave)('bookings.create', { sessionId, playerIds: [kids[0]], method: 'venmo' })
    const { pending, completed } = await as(dave)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
    const row = pending.find((r) => r.kind === 'booking' && r.ref === booking.id)
    expect(row && ledgerRowHref(row)).toBe(`/b/${booking.id}`)
    expect([...pending, ...completed.flatMap((month) => month.rows)].flatMap((r) => r.actions.map((a) => a.command))).not.toContain('bookings.usePrepaid')
    expect((await as(dave)('bookings.get', { bookingId: booking.id })).prepaidLessonsLeft).toBe(1)
    expect((await as(coach)('bookings.get', { bookingId: booking.id })).prepaidLessonsLeft).toBe(0)
  })

  it('the offered-booking display gap is retired with evidence: the rich world has an offered booking whose way was dropped, the legacy detail produces no Change method for it, and nothing is left unclassified', async () => {
    const { dave } = await richWorld()
    const legacy = await payerLegacy(dave)
    expect(legacy.some((a) => a.detailOnly)).toBe(false)
    const offered = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE status = 'offered'`)
    expect(offered).toHaveLength(1)
    expect((await as(dave)('bookings.get', { bookingId: offered[0].id })).changeMethod).toBeNull()
  })

  it('a synthetic detail-only Change method item with no Pending row is reported as MISSING and rejected by missing(), the fixture gate and the overall verdict', async () => {
    const { dave } = await world()
    const synthetic: Legacy = { who: 'payer', item: 'detail bkg_synthetic', action: 'changeMethod', command: 'bookings.changeMethod', input: { bookingId: 'bkg_synthetic' }, methods: ['cash', 'zelle'], detailOnly: true }
    const verdict = await classify(synthetic, dave)
    expect(verdict.cls).toMatch(/^MISSING/)
    expect(missing([verdict])).toHaveLength(1)
    expect((await gate(dave, [verdict])).fixtureOpen).toBe(false)
    const overall = cutoverVerdict(true, [verdict])
    expect(overall.open).toBe(false)
    expect(overall.reasons.some((r) => r.startsWith('unapproved legacy gaps'))).toBe(true)
  })

  it('the same synthetic item is still MISSING in a world where pendingIncomplete is true (it is never absorbed into the unmappable-order gap)', async () => {
    const { dave } = await richWorld()
    expect((await as(dave)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pendingIncomplete).toBe(true)
    const synthetic: Legacy = { who: 'payer', item: 'detail bkg_synthetic', action: 'changeMethod', command: 'bookings.changeMethod', input: { bookingId: 'bkg_synthetic' }, methods: ['cash'], detailOnly: true }
    const verdict = await classify(synthetic, dave)
    expect(verdict.cls).toMatch(/^MISSING detail-only/)
    expect(missing([verdict])).toHaveLength(1)
  })

  it('RECORD FOR THE CUTOVER: the coach’s Pending and pendingCount now include eligible future standalone rows, and these gaps remain', async () => {
    const { coach, dave, kids, lesson } = await world()
    const sessionId = await lesson({ methods: ['cash'] })
    await as(dave)('bookings.create', { sessionId, playerIds: [kids[0]], method: 'cash' })
    const summary = await as(coach)('money.summary', { days: 30 })
    const ledgerNow = await as(coach)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
    expect(summary.owed).toEqual([])
    expect(ledgerNow.pendingCount).toBe(1)
    expect(ledgerNow.pending).toHaveLength(1)
    expect(CUTOVER_RECORD.pendingIncludesEarlyRows).toBe(true)
    expect(CUTOVER_RECORD.remainingGaps.sort()).toEqual(['claim_answer', 'claimed_standalone_upcoming'])
    expect(GAP_CLASS_REASONS.gap_not_yet).toBeTruthy()
    expect(GAP_CLASS_REASONS.gap_claim_answer).toBeTruthy()
    expect(GAP_CLASS_REASONS.gap_before_pay_window).toMatch(/order member or a claimed booking/)
  })

  it('a future confirmed booking whose way the coach dropped: the payer’s Change method and the coach’s early Got it are both the same in the ledger and the legacy views', async () => {
    const { coach, dave, kids, lesson } = await world()
    const sessionId = await lesson({ methods: ['venmo', 'cash'] })
    await as(dave)('bookings.create', { sessionId, playerIds: [kids[0]], method: 'venmo' })
    await db.query(`UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)`, [sessionId])
    const verdicts = await Promise.all((await payerLegacy(dave)).filter((a) => a.action === 'changeMethod').map((a) => classify(a, dave)))
    expect(verdicts.map((v) => v.cls)).toEqual(['same'])
    const coachLegacy = await providerLegacy(coach)
    expect(coachLegacy.map((a) => `${a.action}:${a.before}`)).toEqual(['gotIt:true'])
    expect((await classify(coachLegacy[0], coach)).cls).toBe('same')
  })

  it('coach roster surfaces (admit, waive and their session and camp rosters) are unchanged existing destinations and are not covered by this Money inventory', () => {
    const root = path.join(process.cwd(), 'src')
    for (const [file, commands] of Object.entries(ROSTER_SURFACES)) {
      expect(scanSource(readFileSync(path.join(root, file), 'utf8')).literal, file).toEqual(expect.arrayContaining(commands))
    }
    expect(discoverSources().map((f) => f.file).filter((f) => f in ROSTER_SURFACES)).toEqual([])
  })

  it('Money uses the ledger by default; reports do not mount legacy action buttons', () => {
    const dir = path.join(process.cwd(), 'src/app/(app)/money')
    const getPaid = readFileSync(path.join(dir, 'get-paid.tsx'), 'utf8')
    expect(getPaid).not.toMatch(/<(?:RemindButton|MarkPaidButton|NotReceivedButton|RefundSentButton)/)
    const page = readFileSync(path.join(dir, 'page.tsx'), 'utf8')
    expect(page).toContain('<MoneyLedgerScreen')
    expect(page).not.toMatch(/VAMO_MONEY_LEDGER_PREVIEW|<YouPay /)
    expect(readFileSync(path.join(dir, 'money-ledger-row-data.ts'), 'utf8')).not.toMatch(/notReceived|Not yet/)
    const files = readdirSync(dir).filter((f) => f.endsWith('.tsx')).map((f) => readFileSync(path.join(dir, f), 'utf8'))
    expect(files.join('\n')).not.toMatch(/waive|admit/i)
  })

  it('a Got it response carries its own undo, so the same command keeps the undo; orders have none', async () => {
    const { coach, dave, kids, lesson } = await world()
    const sessionId = await lesson({ startTime: '06:00' })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [kids[0]], method: 'venmo' })
    await startSession(sessionId)
    const done = await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'venmo' })
    expect(done.undoUntil).toBeTruthy()
    expect(done.undoLabel).toBeTruthy()
  })

  it('provider side on the rich world: every legacy action is matched or named, and none is silently dropped', async () => {
    const { coach } = await richWorld()
    const verdicts = await Promise.all((await providerLegacy(coach)).map((a) => classify(a, coach)))
    console.log('COVERAGE provider', JSON.stringify(tally(verdicts)))
    expect(missing(verdicts)).toEqual([])
    expect(names(verdicts).sort()).toEqual([
      'gap_claim_answer', 'gap_confirmation_differs', 'gap_fix_paid', 'gap_member_action_on_order',
      'gap_undo_after_got_it', 'gap_unmappable_order', 'removed_by_approval', 'replaced_by_order_command', 'same',
    ])
    for (const cls of names(verdicts)) if (cls.startsWith('gap_')) expect(GAP_CLASS_REASONS[cls], cls).toBeTruthy()
    expect(await gate(coach, verdicts)).toMatchObject({ fixtureOpen: false, pendingIncomplete: true })
  })

  it('payer side on the rich world: waiting items are classified, order commands replace member commands, and the named gaps appear', async () => {
    const { dave } = await richWorld()
    const verdicts = await Promise.all((await payerLegacy(dave)).map((a) => classify(a, dave)))
    console.log('COVERAGE payer', JSON.stringify(tally(verdicts)))
    expect(missing(verdicts)).toEqual([])
    expect(verdicts.filter((v) => v.legacy.action === 'waiting').length).toBeGreaterThan(0)
    expect(verdicts.filter((v) => v.legacy.action === 'waiting').every((v) => v.cls === 'same' || v.cls === 'gap_unmappable_order')).toBe(true)
    expect(names(verdicts).sort()).toEqual(['gap_guardian_order', 'gap_order_method_change', 'gap_pay_later_or_held', 'gap_unmappable_order', 'replaced_by_order_command', 'same'])
    for (const cls of names(verdicts)) if (cls.startsWith('gap_')) expect(GAP_CLASS_REASONS[cls], cls).toBeTruthy()
    expect(await gate(dave, verdicts)).toMatchObject({ fixtureOpen: false })
  })

  it('guardian-only order: the family who did not book sees the legacy actions and the ledger offers none, which is a named gap, not coverage', async () => {
    const { dave, guardianOrderId } = await richWorld()
    const verdicts = await Promise.all((await payerLegacy(dave)).map((a) => classify(a, dave)))
    expect(verdicts.filter((v) => v.legacy.item.includes('(order)') && v.cls === 'gap_guardian_order').length).toBeGreaterThan(0)
    const rows = (await as(dave)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pending
    expect(rows.find((r) => r.kind === 'order' && r.ref === guardianOrderId)?.actions).toEqual([])
  })

  it('the legacy comparison accepts removal of Not yet and still records residual differences', async () => {
    expect(APPROVED_REMOVALS).toEqual(['bookings.notReceived', 'events.notReceived', 'orders.notReceived'])
    const orderOnly = await world()
    const session = await orderOnly.lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '11:00' })
    await as(orderOnly.dave)('bookings.create', { sessionId: session, playerIds: [orderOnly.kids[0], orderOnly.kids[1]], method: 'venmo', requestId: 'req-cov-order-only' })
    await startSession(session)
    const providerOrder = await Promise.all((await providerLegacy(orderOnly.coach)).map((a) => classify(a, orderOnly.coach)))
    expect(tally(providerOrder)).toEqual({ replaced_by_order_command: 4, gap_undo_after_got_it: 2 })
    const payerOrder = await Promise.all((await payerLegacy(orderOnly.dave)).map((a) => classify(a, orderOnly.dave)))
    expect(tally(payerOrder)).toEqual({ replaced_by_order_command: 1 })
    expect((await gate(orderOnly.coach, providerOrder)).fixtureOpen).toBe(false)
    expect((await gate(orderOnly.dave, payerOrder)).fixtureOpen).toBe(false)
    expect(cutoverVerdict(false, providerOrder)).toMatchObject({ open: false })

    await resetDb()
    const claimedWorld = await world()
    const claimedLesson = await claimedWorld.lesson({ startTime: '07:00' })
    const claimed = await as(claimedWorld.dave)('bookings.create', { sessionId: claimedLesson, playerIds: [claimedWorld.kids[1]], method: 'venmo' })
    await startSession(claimedLesson)
    await as(claimedWorld.dave)('bookings.markSent', { bookingId: claimed.booking.id, method: 'venmo' })
    const claimedProvider = await Promise.all((await providerLegacy(claimedWorld.coach)).map((a) => classify(a, claimedWorld.coach)))
    expect(tally(claimedProvider)).toEqual({ gap_confirmation_differs: 1, removed_by_approval: 1, same: 1 })
    const claimedPayer = await Promise.all((await payerLegacy(claimedWorld.dave)).map((a) => classify(a, claimedWorld.dave)))
    expect(tally(claimedPayer)).toEqual({ same: 1 })
    expect((await gate(claimedWorld.coach, claimedProvider)).fixtureOpen).toBe(false)

    await resetDb()
    const clean = await world()
    const one = await clean.lesson({ startTime: '06:00' })
    await as(clean.dave)('bookings.create', { sessionId: one, playerIds: [clean.kids[0]], method: 'venmo' })
    await startSession(one)
    const cleanProvider = await Promise.all((await providerLegacy(clean.coach)).map((a) => classify(a, clean.coach)))
    expect(missing(cleanProvider)).toEqual([])
    expect(tally(cleanProvider)).toEqual({ same: 3 })
    const cleanPayer = await Promise.all((await payerLegacy(clean.dave)).map((a) => classify(a, clean.dave)))
    expect(cleanPayer.every((v) => PASSES.includes(v.cls as Class))).toBe(true)
    expect(await gate(clean.coach, cleanProvider)).toEqual({ fixtureOpen: true, pendingIncomplete: false, blockers: 0 })
    expect(await gate(clean.dave, cleanPayer)).toEqual({ fixtureOpen: true, pendingIncomplete: false, blockers: 0 })
    const overall = cutoverVerdict(true, [...cleanProvider, ...cleanPayer])
    expect(overall.open).toBe(false)
    expect(overall.reasons).toEqual([`static gaps: ${Object.values(COMMAND_CLASS).filter((c) => c === 'static_gap').length}`])
  })
})
