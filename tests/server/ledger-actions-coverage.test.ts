import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

type Class = 'covered' | 'covered_by_order' | 'flagged_incomplete' | 'uncovered_before_pay_window' | 'uncovered_not_a_payment'
interface Verdict { item: string; cls: Class }

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo, ava, zed] = [await kid('Noah Kim'), await kid('Leo Kim'), await kid('Ava Kim'), await kid('Zed Kim')]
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
  return { coach, dave, noah, leo, ava, zed, lesson, camp }
}

async function richWorld() {
  const w = await world()
  const { dave, noah, leo, ava, zed, lesson, camp } = w
  const started = async (sessionId: string) => { await startSession(sessionId) }
  const venmoLesson = await lesson({ startTime: '06:00' })
  await as(dave)('bookings.create', { sessionId: venmoLesson, playerIds: [noah], method: 'venmo' })
  await started(venmoLesson)
  const cashLesson = await lesson({ startTime: '07:00', methods: ['cash'] })
  await as(dave)('bookings.create', { sessionId: cashLesson, playerIds: [leo], method: 'cash' })
  await started(cashLesson)
  const claimedLesson = await lesson({ startTime: '08:00' })
  const claimed = await as(dave)('bookings.create', { sessionId: claimedLesson, playerIds: [ava], method: 'venmo' })
  await started(claimedLesson)
  await as(dave)('bookings.markSent', { bookingId: claimed.booking.id, method: 'venmo' })
  const failedCard = await lesson({ startTime: '10:00', methods: ['card', 'venmo'], cardTiming: 'at_booking' })
  const failed = await as(dave)('bookings.create', { sessionId: failedCard, playerIds: [zed], method: 'card' })
  await db.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL, charge_failed_at = now() WHERE id = $1`, [failed.booking.id])
  await started(failedCard)
  const orderSession = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '11:00' })
  const order = await as(dave)('bookings.create', { sessionId: orderSession, playerIds: [noah, leo], method: 'venmo', requestId: 'req-cov-order' })
  await started(orderSession)
  const partSession = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '12:00' })
  const part = await as(dave)('bookings.create', { sessionId: partSession, playerIds: [ava, zed], method: 'venmo', requestId: 'req-cov-part' })
  await started(partSession)
  await as(dave)('bookings.markSent', { bookingId: part.bookings[0].id, method: 'venmo' })
  const upcoming = await lesson({ startDate: daysFromToday(8), startTime: '14:00' })
  await as(dave)('bookings.create', { sessionId: upcoming, playerIds: [noah], method: 'venmo' })
  const c1 = await camp('Camp one')
  const single = await as(dave)('events.register', { eventId: c1.eventId, photoConsent: true, method: 'venmo', requestId: 'req-cov-camp-1', entries: [{ playerId: noah, optionId: c1.optionId }] })
  const c2 = await camp('Camp two')
  const campOrder = await as(dave)('events.register', { eventId: c2.eventId, photoConsent: true, method: 'venmo', requestId: 'req-cov-camp-2', entries: [{ playerId: leo, optionId: c2.optionId }, { playerId: ava, optionId: c2.optionId }] })
  await as(dave)('orders.markSent', { orderId: campOrder.order!.id, method: 'venmo' })
  return { ...w, ids: { claimed: claimed.booking.id, failed: failed.booking.id, order: order.order!.id, partMembers: part.bookings.map((b) => b.id), singleReg: single.registrations[0].id, campOrder: campOrder.order!.id } }
}

const orderOf = async (kind: 'booking' | 'registration', id: string) =>
  (await db.query<{ orderId: string | null }>(`SELECT order_id AS "orderId" FROM ${kind === 'booking' ? 'bookings' : 'event_registrations'} WHERE id = $1`, [id]))[0].orderId

async function providerVerdicts(coach: Actor): Promise<Verdict[]> {
  const summary = await as(coach)('money.summary', { days: 30 })
  const l = await as(coach)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
  const rows = l.pending.filter((r) => r.side === 'receive')
  const out: Verdict[] = []
  const classify = async (kind: 'booking' | 'registration', id: string, wantsGotIt: boolean, wantsRemind: boolean): Promise<Class> => {
    const own = rows.find((r) => r.kind === kind && r.ref === id)
    if (own) {
      const keys = own.actions.map((a) => a.key)
      if (wantsGotIt) expect(keys).toContain('gotIt')
      if (wantsRemind) expect(keys).toContain('remind')
      return 'covered'
    }
    const orderId = await orderOf(kind, id)
    if (orderId && rows.some((r) => r.kind === 'order' && r.ref === orderId)) return 'covered_by_order'
    return l.pendingIncomplete ? 'flagged_incomplete' : (`MISSING ${kind} ${id}` as Class)
  }
  for (const o of summary.owed) out.push({ item: `owed booking ${o.bookingId}`, cls: await classify('booking', o.bookingId, o.actions.markPaid, o.canRemind) })
  for (const o of summary.owedEvents) out.push({ item: `owed registration ${o.registrationId}`, cls: await classify('registration', o.registrationId, o.actions.markPaid, o.canRemind) })
  for (const c of summary.claims?.rows ?? []) {
    const orderId = c.orderId
    const covered = orderId ? rows.some((r) => r.kind === 'order' && r.ref === orderId && r.actions.some((a) => a.key === 'gotIt' && a.command === 'orders.markPaid')) : c.bookingId ? rows.some((r) => r.ref === c.bookingId && r.actions.some((a) => a.key === 'gotIt')) : rows.some((r) => r.ref === c.registrationId && r.actions.some((a) => a.key === 'gotIt'))
    out.push({ item: `claim ${orderId ?? c.bookingId ?? c.registrationId}`, cls: covered ? 'covered' : l.pendingIncomplete ? 'flagged_incomplete' : (`MISSING claim ${c.bookingId}` as Class) })
  }
  for (const u of summary.comingUp?.rows ?? []) out.push({ item: `coming up booking ${u.bookingId}`, cls: rows.some((r) => r.ref === u.bookingId) ? 'covered' : 'uncovered_before_pay_window' })
  for (const r of summary.toRefund ?? []) out.push({ item: `refund ${JSON.stringify(Object.keys(r).slice(0, 1))}`, cls: 'uncovered_not_a_payment' })
  for (const c of summary.claimChecks?.rows ?? []) out.push({ item: `claim check ${c.id}`, cls: 'uncovered_not_a_payment' })
  return out
}

async function payerVerdicts(dave: Actor): Promise<Verdict[]> {
  const toPay = await as(dave)('payments.toPay', {})
  const l = await as(dave)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
  const rows = l.pending.filter((r) => r.side === 'pay')
  const out: Verdict[] = []
  for (const item of toPay?.items ?? []) {
    const kind: 'booking' | 'registration' = item.bookingId ? 'booking' : 'registration'
    const id = (item.bookingId ?? item.registrationId)!
    const orderId = item.orderId
    const own = orderId ? rows.find((r) => r.kind === 'order' && r.ref === orderId) : rows.find((r) => r.kind === kind && r.ref === id)
    out.push({ item: `toPay ${kind} ${id}${item.waiting ? ' (waiting)' : ''}`, cls: own ? 'covered' : l.pendingIncomplete ? 'flagged_incomplete' : (`MISSING ${kind} ${id}` as Class) })
  }
  return out
}

describe('coverage of the existing Money view by ledger rows and actions (separate proof, not the cutover itself)', () => {
  it('every legacy actionable provider item is a ledger row with the same command and target, covered by its whole-order row, flagged by pendingIncomplete, or in a named uncovered category', async () => {
    const { coach, ids } = await richWorld()
    const verdicts = await providerVerdicts(coach)
    const tally = verdicts.reduce<Record<string, number>>((m, v) => ({ ...m, [v.cls]: (m[v.cls] ?? 0) + 1 }), {})
    console.log('COVERAGE provider', JSON.stringify(tally))
    expect(verdicts.filter((v) => v.cls.startsWith('MISSING'))).toEqual([])
    expect(tally.covered).toBeGreaterThan(0)
    expect(tally.covered_by_order).toBeGreaterThan(0)
    expect(tally.flagged_incomplete).toBeGreaterThan(0)
    expect(tally.uncovered_before_pay_window).toBeGreaterThan(0)
    const l = await as(coach)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
    expect(l.pendingIncomplete).toBe(true)
    expect(l.pending.some((r) => r.kind === 'order' && r.ref === ids.order)).toBe(true)
    expect(ids.partMembers.every((id) => !l.pending.some((r) => r.ref === id))).toBe(true)
  })

  it('every legacy To pay item of the payer is a ledger row or flagged', async () => {
    const { dave } = await richWorld()
    const verdicts = await payerVerdicts(dave)
    const tally = verdicts.reduce<Record<string, number>>((m, v) => ({ ...m, [v.cls]: (m[v.cls] ?? 0) + 1 }), {})
    console.log('COVERAGE payer', JSON.stringify(tally))
    expect(verdicts.filter((v) => v.cls.startsWith('MISSING'))).toEqual([])
  })

  it('CUTOVER GATE as data: closed on the rich world, closed on a world whose only item is a whole order (an order-wide Got it is broader than the legacy per-member action, so covered_by_order is not parity), open on a clean world', async () => {
    const { coach, dave } = await richWorld()
    const gate = async (who: Actor, verdicts: Verdict[]) => {
      const l = await as(who)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
      const blockers = verdicts.filter((v) => v.cls === 'flagged_incomplete' || v.cls === 'covered_by_order' || v.cls.startsWith('uncovered') || v.cls.startsWith('MISSING'))
      return { open: l.pendingIncomplete === false && blockers.length === 0, pendingIncomplete: l.pendingIncomplete, blockers: blockers.length }
    }
    const closedProvider = await gate(coach, await providerVerdicts(coach))
    const closedPayer = await gate(dave, await payerVerdicts(dave))
    expect(closedProvider.open).toBe(false)
    expect(closedPayer.open).toBe(false)
    await resetDb()
    const orderOnly = await world()
    const orderSession = await orderOnly.lesson({ kind: 'group', capacity: 4, priceCents: 4000, startTime: '11:00' })
    await as(orderOnly.dave)('bookings.create', { sessionId: orderSession, playerIds: [orderOnly.noah, orderOnly.leo], method: 'venmo', requestId: 'req-cov-order-only' })
    await startSession(orderSession)
    const orderVerdicts = await providerVerdicts(orderOnly.coach)
    expect(orderVerdicts.map((v) => v.cls)).toEqual(['covered_by_order', 'covered_by_order'])
    const lo = await as(orderOnly.coach)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
    expect(lo.pendingIncomplete).toBe(false)
    expect(await gate(orderOnly.coach, orderVerdicts)).toEqual({ open: false, pendingIncomplete: false, blockers: 2 })
    await resetDb()
    const clean = await world()
    const sessionId = await clean.lesson({ startTime: '06:00' })
    await as(clean.dave)('bookings.create', { sessionId, playerIds: [clean.noah], method: 'venmo' })
    await startSession(sessionId)
    expect(await gate(clean.coach, await providerVerdicts(clean.coach))).toEqual({ open: true, pendingIncomplete: false, blockers: 0 })
    expect(await gate(clean.dave, await payerVerdicts(clean.dave))).toEqual({ open: true, pendingIncomplete: false, blockers: 0 })
  })
})
