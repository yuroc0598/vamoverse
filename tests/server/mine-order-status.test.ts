import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { moneyLedger } from '@/server/modules/payments/ledger'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const TABLES = ['bookings', 'event_registrations', 'orders', 'payments', 'payment_refunds', 'outside_receipts', 'refunds_due', 'claim_checks', 'notifications', 'payment_reminders']
const businessSnapshot = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))
const ledgerOf = (actor: Actor) => moneyLedger(db, actor, { timezone: 'America/Los_Angeles' })
const CLAIM = (cents: number) => `You paid $${cents / 100} · waiting for Alex`

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Junior Clinic', audience: 'all', capacity: 4, methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(4), ...over,
  })).sessionIds[0]
  const camp = async (method: 'card' | 'venmo') => {
    const startDate = daysFromToday(10)
    const made = await as(coach)('events.create', {
      title: 'Winter Junior Camp', audience: 'juniors', methods: ['card', 'venmo'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method, requestId: `req-mine-camp-${method}`, entries: [{ playerId: noah, optionId }, { playerId: leo, optionId }] })
    return { signed, orderId: signed.order!.id, ids: signed.registrations.map((r) => r.id) }
  }
  return { coach, dave, noah, leo, lesson, camp }
}

const mineB = (actor: Actor, scope: 'upcoming' | 'past' = 'upcoming') => as(actor)('bookings.mine', { scope })
const mineE = (actor: Actor, scope: 'upcoming' | 'past' = 'upcoming') => as(actor)('events.mine', { scope })
const stripped = <T extends { orderStatus: unknown }>(rows: T[]) => rows.map(({ orderStatus, ...row }) => { void orderStatus; return row })

describe('bookings.mine carries the payer’s own order status on each row', () => {
  it('a two-kid lesson order with an open claim: both rows show the whole-order amount and label, the same as the detail and the Money row', async () => {
    const { dave, lesson, noah, leo } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'venmo', requestId: 'req-mine-order-1' })
    const before = await mineB(dave)
    expect(before.map((r) => r.orderStatus?.state)).toEqual(['due', 'due'])
    await as(dave)('orders.markSent', { orderId: booked.order!.id, method: 'venmo' })
    const rows = await mineB(dave)
    expect(rows.map((r) => r.id).sort()).toEqual(booked.bookings.map((b) => b.id).sort())
    expect(rows.map((r) => r.id)).toEqual(before.map((r) => r.id))
    for (const row of rows) {
      expect(row.orderStatus).toEqual({ ref: booked.order!.id, scope: 'order', side: 'pay', state: 'sent', held: false, method: 'venmo', amountCents: 8000, person: 'Alex', label: CLAIM(8000) })
      expect(row.orderStatus).toEqual((await as(dave)('bookings.get', { bookingId: row.id })).orderStatus)
    }
    expect((await ledgerOf(dave)).pending).toEqual([expect.objectContaining({ kind: 'order', ref: booked.order!.id, label: CLAIM(8000), amountCents: -8000 })])
    expect(rows.every((r) => r.priceText !== null && r.session.id === sessionId && r.inviteGroup === null)).toBe(true)
  })

  it('keeps every other key of every row, in the same order, and only adds orderStatus', async () => {
    const { dave, lesson, noah } = await world()
    const sooner = await lesson({ startDate: daysFromToday(3) })
    const later = await lesson({ startDate: daysFromToday(8), startTime: '07:00' })
    await as(dave)('bookings.create', { sessionId: later, playerIds: [noah], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: sooner, playerIds: [noah], method: 'venmo' })
    const rows = await mineB(dave)
    expect(rows.map((r) => r.session.id)).toEqual([sooner, later])
    const keys = Object.keys(rows[0]).filter((k) => k !== 'orderStatus')
    expect(Object.keys(stripped(rows)[0])).toEqual(keys)
    expect(rows.every((r) => r.orderStatus?.scope === 'booking' && r.orderStatus.state === 'due' && r.orderStatus.label === 'To pay')).toBe(true)
  })

  it('a partly claimed order falls back to null on its rows, and a paid booking and a settled past row have none', async () => {
    const { coach, dave, lesson, noah, leo } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'venmo', requestId: 'req-mine-partial-1' })
    await as(dave)('bookings.markSent', { bookingId: booked.bookings[0].id, method: 'venmo' })
    expect((await mineB(dave)).map((r) => r.orderStatus)).toEqual([null, null])
    const paidSession = await lesson({ kind: 'private', capacity: 1, priceCents: 9000, startDate: daysFromToday(6) })
    const paid = await as(dave)('bookings.create', { sessionId: paidSession, playerIds: [noah], method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: paid.booking.id, method: 'venmo' })
    expect((await mineB(dave)).find((r) => r.id === paid.booking.id)!.orderStatus).toBeNull()
    await startSession(paidSession, 5)
    expect((await mineB(dave, 'past')).find((r) => r.id === paid.booking.id)!.orderStatus).toBeNull()
  })

  it('a held card booking carries the same status as its detail', async () => {
    const { dave, lesson, noah } = await world()
    const sessionId = await lesson({ kind: 'private', capacity: 1, priceCents: 9000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'card' })
    const [row] = await mineB(dave)
    expect(row.id).toBe(booked.booking.id)
    expect(row.orderStatus).toEqual((await as(dave)('bookings.get', { bookingId: booked.booking.id })).orderStatus)
    expect(row.orderStatus).toMatchObject({ held: true, state: 'due', side: 'pay' })
  })

  it('only the payer sees an amount: the provider, a stranger and the player when someone else booked get none', async () => {
    const { coach, dave, lesson } = await world()
    const maya: Actor = await makeUser('Maya Chen')
    const sessionId = await lesson({ kind: 'private', capacity: 1, priceCents: 9000 })
    const booked = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [booked.booking.id, dave.userId])
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    expect((await mineB(dave)).map((r) => r.orderStatus?.label)).toEqual([CLAIM(9000)])
    const forMaya = await mineB(maya)
    expect(forMaya.map((r) => r.orderStatus)).toEqual([null])
    expect(JSON.stringify(forMaya.map((r) => r.orderStatus))).not.toContain('9000')
    expect(await mineB(coach)).toEqual([])
    expect(await mineB(await makeUser('Eve Stranger'))).toEqual([])
  })

  it('reading it writes nothing and offers no second Pay or claim', async () => {
    const { dave, lesson, noah, leo } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'venmo', requestId: 'req-mine-order-2' })
    await as(dave)('orders.markSent', { orderId: booked.order!.id, method: 'venmo' })
    const settled = await businessSnapshot()
    await mineB(dave)
    await mineB(dave, 'past')
    expect(await businessSnapshot()).toBe(settled)
    await expect(as(dave)('orders.payByCard', { orderId: booked.order!.id })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
    expect(await businessSnapshot()).toBe(settled)
  })
})

describe('events.mine carries the payer’s own order status on each sign-up', () => {
  it('three-day camp with an open claim: both sign-ups show the whole-order amount and label, the same as the detail and the Money row', async () => {
    const { dave, camp } = await world()
    const c = await camp('venmo')
    const before = await mineE(dave)
    await as(dave)('orders.markSent', { orderId: c.orderId, method: 'venmo' })
    const rows = await mineE(dave)
    expect(rows.map((r) => r.id)).toEqual(before.map((r) => r.id))
    expect(rows.map((r) => r.id).sort()).toEqual([...c.ids].sort())
    for (const row of rows) {
      expect(row.orderStatus).toEqual({ ref: c.orderId, scope: 'order', side: 'pay', state: 'sent', held: false, method: 'venmo', amountCents: 48000, person: 'Alex', label: CLAIM(48000) })
      expect(row.orderStatus).toEqual((await as(dave)('events.registration', { registrationId: row.id })).orderStatus)
      expect(row.days).toHaveLength(3)
      expect(row.groupLine).toContain('All three days')
    }
    expect((await ledgerOf(dave)).pending).toEqual([expect.objectContaining({ kind: 'order', ref: c.orderId, label: CLAIM(48000), amountCents: -48000 })])
    expect(Object.keys(stripped(rows)[0])).toEqual(Object.keys(rows[0]).filter((k) => k !== 'orderStatus'))
  })

  it('card paid: the sign-ups have no order status and nothing else changes', async () => {
    const { dave, camp } = await world()
    const c = await camp('card')
    expect((await mineE(dave)).map((r) => [r.status, r.orderStatus?.held ?? null])).toEqual([['held', true], ['held', true]])
    await payCheckout(c.signed.checkoutUrl)
    const rows = await mineE(dave)
    expect(rows.map((r) => [r.status, r.orderStatus])).toEqual([['confirmed', null], ['confirmed', null]])
    expect((await ledgerOf(dave)).pending).toEqual([])
  })

  it('a partly claimed camp order falls back to null on its sign-ups', async () => {
    const { dave, camp } = await world()
    const c = await camp('venmo')
    await as(dave)('events.markSent', { registrationId: c.ids[0], method: 'venmo' })
    expect((await mineE(dave)).map((r) => r.orderStatus)).toEqual([null, null])
  })

  it('another family, the provider and a stranger get no amounts, and reading writes nothing', async () => {
    const { coach, dave, camp } = await world()
    const c = await camp('venmo')
    await as(dave)('orders.markSent', { orderId: c.orderId, method: 'venmo' })
    const settled = await businessSnapshot()
    expect(await mineE(coach)).toEqual([])
    expect(await mineE(await makeUser('Eve Stranger'))).toEqual([])
    await mineE(dave)
    await mineE(dave, 'past')
    expect(await businessSnapshot()).toBe(settled)
    await expect(as(dave)('orders.payByCard', { orderId: c.orderId })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
    expect(await businessSnapshot()).toBe(settled)
  })
})
