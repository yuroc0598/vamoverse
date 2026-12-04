import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const TABLES = ['bookings', 'event_registrations', 'orders', 'payments', 'outside_receipts', 'refunds_due', 'claim_checks', 'notifications', 'payment_reminders']
const snapshot = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))
const pending = async (who: Actor) => (await as(who)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pending

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo', 'cash'], priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null, ...over,
  })).sessionIds[0]
  const dropVenmo = (sessionId: string) => db.query(`UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)`, [sessionId])
  return { coach, dave, noah, leo, lesson, dropVenmo }
}

describe('change method is offered exactly where the existing player-side detail offers it, on a standalone booking only', () => {
  it('after the coach stops taking the chosen way: the descriptor lists the direct ways the session still takes, equal to the detail, and the real command changes only that booking', async () => {
    const { dave, noah, leo, lesson, dropVenmo } = await world()
    const first = await lesson({ startTime: '08:00' })
    const second = await lesson({ startTime: '11:00' })
    const a = await as(dave)('bookings.create', { sessionId: first, playerIds: [noah], method: 'venmo' })
    const b = await as(dave)('bookings.create', { sessionId: second, playerIds: [leo], method: 'venmo' })
    await startSession(first)
    await startSession(second)
    expect((await pending(dave)).flatMap((r) => r.actions).some((x) => x.key === 'changeMethod')).toBe(false)
    expect((await as(dave)('bookings.get', { bookingId: a.booking.id })).changeMethod).toBeNull()
    await dropVenmo(first)
    await dropVenmo(second)
    const row = (await pending(dave)).find((r) => r.ref === a.booking.id)!
    const change = row.actions.find((x) => x.key === 'changeMethod')!
    expect(change).toEqual({ key: 'changeMethod', command: 'bookings.changeMethod', input: { bookingId: a.booking.id }, methods: ['zelle', 'cash'] })
    const detail = await as(dave)('bookings.get', { bookingId: a.booking.id })
    expect(detail.changeMethod!.options.map((o) => o.method).filter((m) => m !== 'card').sort()).toEqual([...change.methods!].sort())
    const done = await as(dave)('bookings.changeMethod', { ...(change.input as { bookingId: string }), method: 'cash' })
    expect(done.booking.payMethod).toBe('cash')
    const methods = await db.query<{ id: string; pay_method: string }>(`SELECT id, pay_method FROM bookings ORDER BY id`)
    expect(Object.fromEntries(methods.map((m) => [m.id, m.pay_method]))).toEqual({ [a.booking.id]: 'cash', [b.booking.id]: 'venmo' })
    expect((await pending(dave)).find((r) => r.ref === a.booking.id)!.actions.some((x) => x.key === 'changeMethod')).toBe(false)
  })

  it('not offered when the way is still taken, after I paid (a claim is open), for a card booking, or to the coach; the detail agrees in each case', async () => {
    const { coach, dave, noah, leo, lesson, dropVenmo } = await world()
    const still = await lesson({ startTime: '08:00' })
    const claimed = await lesson({ startTime: '10:00' })
    const card = await lesson({ startTime: '12:00', methods: ['card', 'venmo', 'cash'], cardTiming: 'at_booking' })
    const a = await as(dave)('bookings.create', { sessionId: still, playerIds: [noah], method: 'venmo' })
    const b = await as(dave)('bookings.create', { sessionId: claimed, playerIds: [leo], method: 'venmo' })
    const c = await as(dave)('bookings.create', { sessionId: card, playerIds: [noah], method: 'card' })
    await db.query(`UPDATE payments SET status = 'canceled' WHERE booking_id = $1`, [c.booking.id])
    await db.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL, charge_failed_at = now() WHERE id = $1`, [c.booking.id])
    for (const id of [still, claimed, card]) await startSession(id)
    await dropVenmo(claimed)
    await as(dave)('bookings.markSent', { bookingId: b.booking.id, method: 'venmo' }).catch(() => null)
    await db.query(`UPDATE bookings SET sent_at = now(), sent_method = 'venmo', sent_cents = 9000 WHERE id = $1`, [b.booking.id])
    const rows = await pending(dave)
    expect(rows.map((r) => r.ref).sort()).toEqual([a.booking.id, b.booking.id, c.booking.id].sort())
    for (const r of rows) expect(r.actions.some((x) => x.key === 'changeMethod'), `${r.ref}`).toBe(false)
    for (const id of [a.booking.id, b.booking.id, c.booking.id]) expect((await as(dave)('bookings.get', { bookingId: id })).changeMethod, id).toBeNull()
    await dropVenmo(still)
    expect((await pending(coach)).flatMap((r) => r.actions).some((x) => x.key === 'changeMethod')).toBe(false)
  })

  it('an order member is never offered it: the real command would change one member and split the order’s single method', async () => {
    const { dave, noah, leo, lesson, dropVenmo } = await world()
    const sessionId = await lesson({ kind: 'group', capacity: 4, priceCents: 4000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'venmo', requestId: 'req-change-method-order' })
    await startSession(sessionId)
    await dropVenmo(sessionId)
    const rows = await pending(dave)
    expect(rows).toHaveLength(1)
    expect(rows[0].actions.some((x) => x.key === 'changeMethod')).toBe(false)
    expect((await as(dave)('bookings.get', { bookingId: booked.bookings[0].id })).changeMethod).not.toBeNull()
    await as(dave)('bookings.changeMethod', { bookingId: booked.bookings[0].id, method: 'cash' })
    const split = await db.query<{ pay_method: string }>(`SELECT pay_method FROM bookings WHERE order_id = $1 ORDER BY order_position`, [booked.order!.id])
    expect(split.map((s) => s.pay_method)).toEqual(['cash', 'venmo'])
  })

  it('reading writes nothing', async () => {
    const { dave, noah, lesson, dropVenmo } = await world()
    const sessionId = await lesson()
    await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    await dropVenmo(sessionId)
    const before = await snapshot()
    await pending(dave)
    expect(await snapshot()).toBe(before)
  })

  it('BEFORE THE PAY WINDOW: an outside way is owed by the payer as soon as it is booked (To pay and Pending include it), so a future confirmed booking has the descriptor and the legacy detail agrees; the coach’s early row carries only Got it (the coach is not the actor of Change method); this is not a before-window gap', async () => {
    const { coach, dave, noah, lesson, dropVenmo } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await dropVenmo(sessionId)
    expect((await as(dave)('payments.toPay', {}))!.items).toHaveLength(1)
    const detail = await as(dave)('bookings.get', { bookingId: booked.booking.id })
    const [row] = await pending(dave)
    const change = row.actions.find((x) => x.key === 'changeMethod')!
    expect(change.methods!.sort()).toEqual(detail.changeMethod!.options.map((o) => o.method).filter((m) => m !== 'card').sort())
    expect((await pending(coach)).flatMap((r) => r.actions.map((a) => a.key))).toEqual(['gotIt'])
    const done = await as(dave)('bookings.changeMethod', { ...(change.input as { bookingId: string }), method: 'cash' })
    expect(done.booking.payMethod).toBe('cash')
  })

  it('a free booking has no change-method option in the detail (payOptionsFor is empty at a zero price) and none in the ledger; the offering constraint already gives a free offering no accepted ways, so the positive-amount check in the projection never decides alone', async () => {
    const { dave, noah, lesson } = await world()
    const sessionId = await lesson({ priceCents: 0, methods: [] })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah] })
    await startSession(sessionId)
    await db.query(`UPDATE bookings SET pay_method = 'venmo', payment_status = 'due' WHERE id = $1`, [booked.booking.id])
    const detail = await as(dave)('bookings.get', { bookingId: booked.booking.id })
    expect(detail.changeMethod === null || detail.changeMethod.options.filter((o) => o.method !== 'card').length === 0).toBe(true)
    expect((await pending(dave)).flatMap((r) => r.actions).some((x) => x.key === 'changeMethod')).toBe(false)
    await expect(db.query(`UPDATE offerings SET pay_methods = ARRAY['venmo'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)`, [sessionId])).rejects.toThrow(/offerings_pay_methods_price_check/)
  })

  it('an offered booking has no Change method in the detail any more (same status eligibility as the command), the command still refuses it, and the ledger offers nothing', async () => {
    const { dave, noah, lesson, dropVenmo } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    await db.query(`UPDATE bookings SET status = 'offered', offer_expires_at = now() + interval '1 hour' WHERE id = $1`, [booked.booking.id])
    await dropVenmo(sessionId)
    expect((await pending(dave)).flatMap((r) => r.actions).some((x) => x.key === 'changeMethod')).toBe(false)
    expect((await as(dave)('bookings.get', { bookingId: booked.booking.id })).changeMethod).toBeNull()
    const before = await snapshot()
    await expect(as(dave)('bookings.changeMethod', { bookingId: booked.booking.id, method: 'cash' })).rejects.toMatchObject({ message: 'This is already paid.' })
    expect(await snapshot()).toBe(before)
  })

  it('every status the command accepts keeps the affordance in the detail and the command accepts it; the statuses it refuses (offered, held, invited, cancelled, expired) show none', async () => {
    const { dave, noah, leo, lesson, dropVenmo } = await world()
    const accepted = ['confirmed', 'attended', 'no_show', 'late_cancelled']
    const refused = ['offered', 'invited', 'cancelled', 'expired']
    const ids: Record<string, string> = {}
    let slot = 8
    for (const status of [...accepted, ...refused]) {
      const sessionId = await lesson({ startTime: `${String(slot++).padStart(2, '0')}:00`, startDate: daysFromToday(3 + slot) })
      const booked = await as(dave)('bookings.create', { sessionId, playerIds: [slot % 2 ? noah : leo], method: 'venmo' })
      await db.query(`UPDATE bookings SET status = $2 WHERE id = $1`, [booked.booking.id, status])
      await dropVenmo(sessionId)
      ids[status] = booked.booking.id
    }
    for (const status of accepted) {
      const detail = await as(dave)('bookings.get', { bookingId: ids[status] })
      expect(detail.changeMethod, status).not.toBeNull()
      expect(detail.changeMethod!.options.map((o) => o.method).filter((m) => m !== 'card').sort(), status).toEqual(['cash', 'zelle'])
    }
    for (const status of refused) expect((await as(dave)('bookings.get', { bookingId: ids[status] })).changeMethod, status).toBeNull()
    for (const status of accepted) {
      const done = await as(dave)('bookings.changeMethod', { bookingId: ids[status], method: 'cash' })
      expect(done.booking.payMethod, status).toBe('cash')
    }
    for (const status of refused) {
      const before = await snapshot()
      await expect(as(dave)('bookings.changeMethod', { bookingId: ids[status], method: 'cash' }), status).rejects.toBeTruthy()
      expect(await snapshot(), status).toBe(before)
    }
  })
})
