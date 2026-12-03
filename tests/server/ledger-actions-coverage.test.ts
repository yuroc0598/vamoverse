import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

type Class =
  | 'same' | 'removed_by_design' | 'replaced_by_order_command'
  | 'gap_member_action_on_order' | 'gap_order_scope_broader' | 'gap_before_pay_window' | 'gap_unmappable_order' | 'gap_pay_later_or_held' | 'gap_guardian_order'
  | 'not_a_payment'
const PASSES: Class[] = ['same', 'removed_by_design']

interface Legacy { who: 'provider' | 'payer'; item: string; action: 'gotIt' | 'remind' | 'notYet' | 'pay' | 'iPaid'; command: string; input: Record<string, string>; method?: string | null; methods?: string[]; confirm?: string | null; claimed?: boolean; before?: boolean }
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
  const camp = async (title: string) => {
    const startDate = daysFromToday(10)
    const made = await as(coach)('events.create', {
      title, audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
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
  const c1 = await camp('Camp one')
  await as(dave)('events.register', { eventId: c1.eventId, photoConsent: true, method: 'venmo', requestId: 'req-cov-camp-1', entries: [{ playerId: noah, optionId: c1.optionId }] })
  const c2 = await camp('Camp two')
  const campOrder = await as(dave)('events.register', { eventId: c2.eventId, photoConsent: true, method: 'venmo', requestId: 'req-cov-camp-2', entries: [{ playerId: leo, optionId: c2.optionId }, { playerId: ava, optionId: c2.optionId }] })
  await as(dave)('orders.markSent', { orderId: campOrder.order!.id, method: 'venmo' })
  const guardianOrder = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '17:00' })
  const g = await as(dave)('bookings.create', { sessionId: guardianOrder, playerIds: [zed, ivy], method: 'venmo', requestId: 'req-cov-guardian' })
  await startSession(guardianOrder)
  const eve = await makeUser('Eve Kim')
  await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE order_id = $1`, [g.order!.id, eve.userId])
  await db.query(`UPDATE orders SET payer_user_id = $2 WHERE id = $1`, [g.order!.id, eve.userId])
  return { ...w, guardianOrderId: g.order!.id, eve }
}

const orderOf = async (kind: 'booking' | 'registration', id: string) =>
  (await db.query<{ orderId: string | null }>(`SELECT order_id AS "orderId" FROM ${kind === 'booking' ? 'bookings' : 'event_registrations'} WHERE id = $1`, [id]))[0].orderId
const asKind = (input: Record<string, string>): { kind: 'booking' | 'registration'; id: string } | null => (input.bookingId ? { kind: 'booking', id: input.bookingId } : input.registrationId ? { kind: 'registration', id: input.registrationId } : null)

async function providerLegacy(coach: Actor): Promise<Legacy[]> {
  const summary = await as(coach)('money.summary', { days: 30 })
  const out: Legacy[] = []
  const rows = [
    ...summary.owed.map((o) => ({ ns: 'bookings', key: 'bookingId', id: o.bookingId, o: o as never as { actions: { markPaid: boolean; notReceived: boolean }; markPaidMethod: string | null; markPaidConfirm: string; canRemind: boolean; sentClaim: unknown } })),
    ...summary.owedEvents.map((o) => ({ ns: 'events', key: 'registrationId', id: o.registrationId, o: o as never as { actions: { markPaid: boolean; notReceived: boolean }; markPaidMethod: string | null; markPaidConfirm: string; canRemind: boolean; sentClaim: unknown } })),
  ]
  for (const r of rows) {
    const item = `${r.ns} ${r.id}`
    const input = { [r.key]: r.id }
    if (r.o.actions.markPaid) out.push({ who: 'provider', item, action: 'gotIt', command: `${r.ns}.markPaid`, input, method: r.o.markPaidMethod, confirm: r.o.sentClaim ? null : r.o.markPaidConfirm, claimed: Boolean(r.o.sentClaim) })
    if (r.o.canRemind) out.push({ who: 'provider', item, action: 'remind', command: 'money.remind', input })
    if (r.o.actions.notReceived) out.push({ who: 'provider', item, action: 'notYet', command: `${r.ns}.notReceived`, input })
  }
  for (const c of summary.claims?.rows ?? []) {
    const ns = c.orderId ? 'orders' : c.bookingId ? 'bookings' : 'events'
    const input: Record<string, string> = c.orderId ? { orderId: c.orderId } : c.bookingId ? { bookingId: c.bookingId } : { registrationId: c.registrationId! }
    const item = `claim ${Object.values(input)[0]}`
    out.push({ who: 'provider', item, action: 'gotIt', command: `${ns}.markPaid`, input, method: c.markPaidMethod, confirm: null, claimed: true })
    out.push({ who: 'provider', item, action: 'notYet', command: `${ns}.notReceived`, input })
  }
  for (const u of summary.comingUp?.rows ?? []) {
    if (u.actions.markPaid) out.push({ who: 'provider', item: `coming up ${u.bookingId}`, action: 'gotIt', command: 'bookings.markPaid', input: { bookingId: u.bookingId }, method: u.markPaidMethod, confirm: u.markPaidConfirm, before: true })
  }
  return out
}

async function payerLegacy(dave: Actor): Promise<Legacy[]> {
  const toPay = await as(dave)('payments.toPay', {})
  const out: Legacy[] = []
  for (const item of toPay?.items ?? []) {
    if (item.waiting) continue
    const detail = item.bookingId
      ? await as(dave)('bookings.get', { bookingId: item.bookingId })
      : await as(dave)('events.registration', { registrationId: item.registrationId! })
    const ns = item.bookingId ? 'bookings' : 'events'
    const input: Record<string, string> = item.bookingId ? { bookingId: item.bookingId } : { registrationId: item.registrationId! }
    const label = `toPay ${Object.values(input)[0]}${item.orderId ? ' (order)' : ''}`
    if (detail.canPayBalance) out.push({ who: 'payer', item: label, action: 'pay', command: `${ns}.payBalance`, input })
    const how = detail.howToPay
    if (how?.canMarkSent) out.push({ who: 'payer', item: label, action: 'iPaid', command: `${ns}.markSent`, input, methods: [how.venmo ? 'venmo' : null, how.zelle ? 'zelle' : null].filter((m): m is string => Boolean(m)) })
  }
  return out
}

async function classify(legacy: Legacy, viewer: Actor): Promise<Verdict> {
  const l = await as(viewer)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
  const side = legacy.who === 'provider' ? 'receive' : 'pay'
  const rows = l.pending.filter((r) => r.side === side)
  if (legacy.action === 'notYet') return { legacy, cls: 'removed_by_design' }
  const target = asKind(legacy.input)
  const orderId = legacy.input.orderId ?? (target ? await orderOf(target.kind, target.id) : null)
  const exact = rows.flatMap((r) => r.actions.map((a) => ({ r, a }))).find(({ a }) => a.command === legacy.command && JSON.stringify(a.input) === JSON.stringify(legacy.input))
  if (exact) {
    const { a } = exact
    if (legacy.action === 'gotIt') {
      const methodOk = a.defaultMethod === (legacy.method ?? null) && (legacy.method === null || (a.methods ?? []).includes(legacy.method!))
      const confirmOk = legacy.claimed ? true : (a.confirm ?? null) === (legacy.confirm ?? null)
      return { legacy, cls: methodOk && confirmOk ? 'same' : (`MISSING semantics ${legacy.item}` as Class) }
    }
    if (legacy.action === 'iPaid') return { legacy, cls: JSON.stringify([...(a.methods ?? [])].sort()) === JSON.stringify([...(legacy.methods ?? [])].sort()) ? 'same' : (`MISSING methods ${legacy.item}` as Class) }
    return { legacy, cls: 'same' }
  }
  if (legacy.before) return { legacy, cls: 'gap_before_pay_window' }
  const own = target ? rows.find((r) => r.kind === target.kind && r.ref === target.id) : undefined
  const orderRow = orderId ? rows.find((r) => r.kind === 'order' && r.ref === orderId) : undefined
  if (orderRow) {
    const wanted = legacy.action === 'pay' ? 'pay' : legacy.action === 'iPaid' ? 'iPaid' : legacy.action
    const order = orderRow.actions.find((a) => a.key === wanted)
    if (order) return { legacy, cls: legacy.who === 'payer' ? 'replaced_by_order_command' : 'gap_order_scope_broader' }
    if (legacy.who === 'payer') return { legacy, cls: 'gap_guardian_order' }
    return { legacy, cls: 'gap_member_action_on_order' }
  }
  if (own) {
    if (orderId) return { legacy, cls: legacy.who === 'payer' ? 'gap_pay_later_or_held' : 'gap_member_action_on_order' }
    return { legacy, cls: `MISSING row without action ${legacy.item}` }
  }
  if (l.pendingIncomplete) return { legacy, cls: 'gap_unmappable_order' }
  return { legacy, cls: `MISSING no row ${legacy.item}` }
}

const tally = (v: Verdict[]) => v.reduce<Record<string, number>>((m, x) => ({ ...m, [x.cls]: (m[x.cls] ?? 0) + 1 }), {})
const missing = (v: Verdict[]) => v.filter((x) => x.cls.startsWith('MISSING')).map((x) => `${x.cls} :: ${x.legacy.action} ${x.legacy.item}`)
const gate = async (viewer: Actor, v: Verdict[]) => {
  const l = await as(viewer)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
  const blockers = v.filter((x) => !PASSES.includes(x.cls as Class))
  return { open: l.pendingIncomplete === false && blockers.length === 0, pendingIncomplete: l.pendingIncomplete, blockers: blockers.length }
}

describe('coverage of the existing Money view: each legacy action is compared by command, target, method and confirmation (separate proof, not the cutover)', () => {
  it('provider side on the rich world: nothing is silently missing and every gap is named', async () => {
    const { coach } = await richWorld()
    const verdicts = await Promise.all((await providerLegacy(coach)).map((a) => classify(a, coach)))
    console.log('COVERAGE provider', JSON.stringify(tally(verdicts)))
    expect(missing(verdicts)).toEqual([])
    const t = tally(verdicts)
    expect(t.same).toBeGreaterThan(0)
    expect(t.removed_by_design).toBeGreaterThan(0)
    expect(t.gap_member_action_on_order).toBeGreaterThan(0)
    expect(t.gap_before_pay_window).toBeGreaterThan(0)
    expect(t.gap_unmappable_order).toBeGreaterThan(0)
    expect(await gate(coach, verdicts)).toMatchObject({ open: false, pendingIncomplete: true })
  })

  it('payer side on the rich world: same actions, order commands that replace member commands, and the named gaps (guardian-only, pay-later, held, unmappable)', async () => {
    const { dave } = await richWorld()
    const verdicts = await Promise.all((await payerLegacy(dave)).map((a) => classify(a, dave)))
    console.log('COVERAGE payer', JSON.stringify(tally(verdicts)))
    expect(missing(verdicts)).toEqual([])
    const t = tally(verdicts)
    expect(t.same).toBeGreaterThan(0)
    expect(t.replaced_by_order_command).toBeGreaterThan(0)
    expect(t.gap_pay_later_or_held).toBeGreaterThan(0)
    expect(await gate(dave, verdicts)).toMatchObject({ open: false })
  })

  it('guardian-only order: the family who did not book sees the legacy actions and the ledger offers none, which is a named gap, not coverage', async () => {
    const { dave, guardianOrderId } = await richWorld()
    const verdicts = await Promise.all((await payerLegacy(dave)).map((a) => classify(a, dave)))
    const guardian = verdicts.filter((v) => v.legacy.item.includes('(order)') && v.cls === 'gap_guardian_order')
    expect(guardian.length).toBeGreaterThan(0)
    const rows = (await as(dave)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pending
    expect(rows.find((r) => r.kind === 'order' && r.ref === guardianOrderId)?.actions).toEqual([])
  })

  it('CUTOVER GATE as data: closed for an order-only world (order commands replace member commands, bulk Got it is held), open only when every legacy action is the same or removed by design', async () => {
    const orderOnly = await world()
    const session = await orderOnly.lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '11:00' })
    await as(orderOnly.dave)('bookings.create', { sessionId: session, playerIds: [orderOnly.kids[0], orderOnly.kids[1]], method: 'venmo', requestId: 'req-cov-order-only' })
    await startSession(session)
    const providerOrder = await Promise.all((await providerLegacy(orderOnly.coach)).map((a) => classify(a, orderOnly.coach)))
    expect(tally(providerOrder)).toEqual({ gap_member_action_on_order: 4 })
    const payerOrder = await Promise.all((await payerLegacy(orderOnly.dave)).map((a) => classify(a, orderOnly.dave)))
    expect(tally(payerOrder)).toEqual({ replaced_by_order_command: 1 })
    expect((await gate(orderOnly.coach, providerOrder)).open).toBe(false)
    expect((await gate(orderOnly.dave, payerOrder)).open).toBe(false)
    await resetDb()
    const clean = await world()
    const one = await clean.lesson({ startTime: '06:00' })
    const booked = await as(clean.dave)('bookings.create', { sessionId: one, playerIds: [clean.kids[0]], method: 'venmo' })
    await startSession(one)
    const claimedLesson = await clean.lesson({ startTime: '07:00' })
    const claimed = await as(clean.dave)('bookings.create', { sessionId: claimedLesson, playerIds: [clean.kids[1]], method: 'venmo' })
    await startSession(claimedLesson)
    await as(clean.dave)('bookings.markSent', { bookingId: claimed.booking.id, method: 'venmo' })
    const cleanProvider = await Promise.all((await providerLegacy(clean.coach)).map((a) => classify(a, clean.coach)))
    expect(missing(cleanProvider)).toEqual([])
    expect(cleanProvider.every((v) => PASSES.includes(v.cls as Class))).toBe(true)
    expect(cleanProvider.some((v) => v.cls === 'removed_by_design')).toBe(true)
    const cleanPayer = await Promise.all((await payerLegacy(clean.dave)).map((a) => classify(a, clean.dave)))
    expect(cleanPayer.every((v) => PASSES.includes(v.cls as Class))).toBe(true)
    expect(await gate(clean.coach, cleanProvider)).toEqual({ open: true, pendingIncomplete: false, blockers: 0 })
    expect(await gate(clean.dave, cleanPayer)).toEqual({ open: true, pendingIncomplete: false, blockers: 0 })
    expect(booked.booking.id).toBeTruthy()
  })
})
