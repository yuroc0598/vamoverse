import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { pendingGroups } from '@/server/modules/payments/order-status'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const TABLES = ['bookings', 'event_registrations', 'orders', 'payments', 'outside_receipts', 'refunds_due', 'claim_checks', 'notifications', 'payment_reminders']
const snapshot = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))
const ledger = (who: Actor) => as(who)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
const pending = async (who: Actor) => (await ledger(who)).pending

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo', 'zelle', 'cash'], priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null, ...over,
  })).sessionIds[0]
  return { coach, dave, noah, leo, lesson }
}

const comingUp = async (coach: Actor) => (await as(coach)('money.summary', { days: 30 })).comingUp?.rows ?? []

describe('the coach early-payment Got it: a ledger-only row for a standalone future booking paid outside the app, with the legacy upcoming row’s eligibility, ways, default, amount and confirmation', () => {
  it('a future cash booking: one early row whose Got it equals the legacy upcoming row, and the real command settles exactly that booking', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const first = await lesson({ startTime: '08:00' })
    const second = await lesson({ startTime: '11:00' })
    const a = await as(dave)('bookings.create', { sessionId: first, playerIds: [noah], method: 'cash' })
    const b = await as(dave)('bookings.create', { sessionId: second, playerIds: [leo], method: 'cash' })
    const rows = await pending(coach)
    expect(rows.map((r) => r.ref).sort()).toEqual([a.booking.id, b.booking.id].sort())
    const row = rows.find((r) => r.ref === a.booking.id)!
    const legacy = (await comingUp(coach)).find((r) => r.bookingId === a.booking.id)!
    expect(row).toMatchObject({ kind: 'booking', side: 'receive', state: 'due', amountCents: 9000, destination: { kind: 'lesson', path: `/sessions/${first}` } })
    expect(row.actions).toEqual([{ key: 'gotIt', command: 'bookings.markPaid', input: { bookingId: a.booking.id }, methods: legacy.markPaidMethods, defaultMethod: legacy.markPaidMethod, confirm: legacy.markPaidConfirm }])
    expect(legacy.markPaidMethod).toBe('cash')
    expect(legacy.actions.markPaid).toBe(true)
    expect(legacy.amountCents).toBe(row.amountCents)
    const done = await as(coach)('bookings.markPaid', { ...(row.actions[0].input as { bookingId: string }), method: 'cash' })
    expect(done.undoUntil).toBeTruthy()
    const states = await db.query<{ id: string; payment_status: string; pay_method: string }>(`SELECT id, payment_status, pay_method FROM bookings ORDER BY id`)
    expect(Object.fromEntries(states.map((s) => [s.id, `${s.payment_status}:${s.pay_method}`]))).toEqual({ [a.booking.id]: 'paid_external:cash', [b.booking.id]: 'due:cash' })
    const after = await pending(coach)
    expect(after.map((r) => r.ref)).toEqual([b.booking.id])
    const completed = (await ledger(coach)).completed.flatMap((m) => m.rows).filter((r) => r.ref === a.booking.id && r.side === 'receive')
    expect(completed).toHaveLength(1)
  })

  it('a Venmo booking defaults to Venmo with the legacy ways; there is no Remind before the window and the real Remind still refuses; the same row (same id) gains Remind once the window opens, with no duplicate', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    const [early] = await pending(coach)
    const legacy = (await comingUp(coach))[0]
    expect(early.actions).toEqual([{ key: 'gotIt', command: 'bookings.markPaid', input: { bookingId: booked.booking.id }, methods: legacy.markPaidMethods, defaultMethod: 'venmo', confirm: legacy.markPaidConfirm }])
    await expect(as(coach)('money.remind', { bookingId: booked.booking.id })).rejects.toMatchObject({ details: { reason: 'not_started' } })
    await startSession(sessionId)
    const open = await pending(coach)
    expect(open).toHaveLength(1)
    expect(open[0].id).toBe(early.id)
    expect(open[0].actions.map((a) => a.key)).toEqual(['gotIt', 'remind'])
    expect(await comingUp(coach)).toEqual([])
  })

  it('it is ledger-only: the shared status read, the existing Money owed and coming-up lists are unchanged, and the payer’s rows and actions are identical with or without the early row', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    const payerBefore = JSON.stringify(await pending(dave))
    expect((await pendingGroups(db, { userId: coach.userId, providerId: coach.providerId })).groups).toEqual([])
    expect((await pendingGroups(db, { userId: coach.userId, providerId: coach.providerId }, undefined, { early: true })).groups).toHaveLength(1)
    const summary = await as(coach)('money.summary', { days: 30 })
    expect(summary.owed).toEqual([])
    expect(summary.comingUp?.rows.map((r) => r.bookingId)).toEqual([booked.booking.id])
    expect(JSON.stringify(await pending(dave))).toBe(payerBefore)
    const payerRow = (await pending(dave))[0]
    expect(payerRow.actions.map((a) => a.key)).toEqual(['iPaid'])
    expect((await ledger(coach)).pendingIncomplete).toBe(false)
  })

  it('a shared future order has one exact Got it and no Remind, without changing the legacy upcoming rows', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const sessionId = await lesson({ kind: 'group', capacity: 4, priceCents: 4000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'venmo', requestId: 'req-early-order-1' })
    const orderId = booked.order!.id
    expect((await pending(coach))).toEqual([expect.objectContaining({
      kind: 'order', ref: orderId, amountCents: 8000, actions: [expect.objectContaining({ key: 'gotIt', command: 'orders.markPaid', input: { orderId, ledgerSnapshot: expect.stringMatching(/^[a-f0-9]{64}$/) }, confirm: expect.stringContaining('$80') })],
    })])
    expect((await ledger(coach)).pendingIncomplete).toBe(false)
    expect(await comingUp(coach)).toHaveLength(2)
    await expect(as(coach)('money.remind', { orderId })).rejects.toMatchObject({ details: { reason: 'not_started' } })
    await expect(as(dave)('orders.markPaid', { orderId, method: 'venmo' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(coach)('orders.markPaid', { orderId, bookingId: booked.booking.id, method: 'venmo' } as never)).rejects.toMatchObject({ code: 'bad_request' })
    const memberId = booked.bookings[0].id
    await expect(as(coach)('orders.markPaid', { orderId: memberId, method: 'venmo' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(coach)('money.remind', { orderId: memberId })).rejects.toMatchObject({ code: 'not_found' })
    await as(coach)('orders.markPaid', { orderId, method: 'venmo' })
    for (const [viewer, amountCents] of [[coach, 8000], [dave, -8000]] as const) {
      const next = await ledger(viewer)
      expect(next.pending).toEqual([])
      expect(next.completed.flatMap((m) => m.rows)).toEqual([expect.objectContaining({ kind: 'order', ref: orderId, state: 'paid', amountCents, actions: [] })])
    }
    await expect(as(coach)('orders.markPaid', { orderId, method: 'venmo' })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
  })

  it('no card timing or charging: a card booking charged the day before and a charging booking have no Got it in the legacy upcoming list and no early row', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const dayBefore = await lesson({ startTime: '08:00' })
    const charging = await lesson({ startTime: '11:00' })
    const a = await as(dave)('bookings.create', { sessionId: dayBefore, playerIds: [noah], method: 'venmo' })
    const b = await as(dave)('bookings.create', { sessionId: charging, playerIds: [leo], method: 'venmo' })
    await db.query(`UPDATE bookings SET pay_method = 'card', card_timing = 'day_before', payment_status = 'due' WHERE id = $1`, [a.booking.id])
    await db.query(`UPDATE bookings SET pay_method = 'card', card_timing = 'after_session', payment_status = 'charging' WHERE id = $1`, [b.booking.id])
    const legacy = await comingUp(coach)
    expect(legacy.length).toBeGreaterThan(0)
    for (const row of legacy) expect(row.actions.markPaid, row.bookingId).toBe(false)
    expect(await pending(coach)).toEqual([])
  })

  it('a standalone booking with a payer claim is one early row in the claimed state with Got it alone, and a booking already paid has no early row', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const claimed = await lesson({ startTime: '08:00' })
    const paid = await lesson({ startTime: '11:00' })
    const c = await as(dave)('bookings.create', { sessionId: claimed, playerIds: [noah], method: 'venmo' })
    const p = await as(dave)('bookings.create', { sessionId: paid, playerIds: [leo], method: 'cash' })
    await as(dave)('bookings.markSent', { bookingId: c.booking.id, method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: p.booking.id, method: 'cash' })
    const rows = await pending(coach)
    expect(rows).toEqual([expect.objectContaining({ kind: 'booking', ref: c.booking.id, side: 'receive', state: 'sent', amountCents: 9000 })])
    expect(rows[0].actions.map((a) => a.key)).toEqual(['gotIt'])
  })

  it('reading writes nothing, and the coach’s own ledger never shows another coach’s bookings', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'cash' })
    const other = await makeProvider('Beth Coach')
    const before = await snapshot()
    await ledger(coach)
    await ledger(dave)
    expect(await pending(other)).toEqual([])
    expect(await snapshot()).toBe(before)
  })
})
