import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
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
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const eve = await makeUser('Eve Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null, ...over,
  })).sessionIds[0]
  const camp = async () => {
    const startDate = daysFromToday(10)
    const made = await as(coach)('events.create', {
      title: 'Winter Camp', audience: 'juniors', methods: ['card', 'venmo'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    return { eventId: made.event.id, optionId: (await as(coach)('events.get', { eventId: made.event.id })).options[0].id }
  }
  return { coach, dave, eve, noah, leo, lesson, camp }
}

describe('held checkout and release are offered only on a standalone held booking or registration, exactly as the existing commands act', () => {
  it('a single held booking: Pay and release descriptors for the booker; both real commands act on that booking only', async () => {
    const { dave, noah, leo, lesson } = await world()
    const first = await lesson({ startTime: '08:00' })
    const second = await lesson({ startTime: '11:00' })
    const a = await as(dave)('bookings.create', { sessionId: first, playerIds: [noah], method: 'card' })
    const b = await as(dave)('bookings.create', { sessionId: second, playerIds: [leo], method: 'card' })
    const row = (await pending(dave)).find((r) => r.ref === a.booking.id)!
    expect(row.actions).toEqual([
      { key: 'checkout', command: 'bookings.checkout', input: { bookingId: a.booking.id } },
      { key: 'letGo', command: 'checkout.letGo', input: { bookingId: a.booking.id } },
    ])
    const checkout = row.actions[0]
    const opened = await as(dave)('bookings.checkout', checkout.input as { bookingId: string })
    expect(typeof opened.checkoutUrl).toBe('string')
    const release = row.actions[1]
    const before = await snapshot()
    expect(before).toContain(b.booking.id)
    await as(dave)('checkout.letGo', release.input as { bookingId: string })
    const status = async (id: string) => (await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [id]))[0].status
    expect(await status(a.booking.id)).toBe('expired')
    expect(await status(b.booking.id)).toBe('held')
    expect((await pending(dave)).map((r) => r.ref)).toEqual([b.booking.id])
  })

  it('a single held camp registration: events.checkout and checkout.letGo on that registration', async () => {
    const { dave, noah, camp } = await world()
    const c = await camp()
    const signed = await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'card', requestId: 'req-held-reg-1', entries: [{ playerId: noah, optionId: c.optionId }] })
    const id = signed.registrations[0].id
    const [row] = await pending(dave)
    expect(row.actions).toEqual([
      { key: 'checkout', command: 'events.checkout', input: { registrationId: id } },
      { key: 'letGo', command: 'checkout.letGo', input: { registrationId: id } },
    ])
    expect(typeof (await as(dave)('events.checkout', row.actions[0].input as { registrationId: string })).checkoutUrl).toBe('string')
    await as(dave)('checkout.letGo', row.actions[1].input as { registrationId: string })
    expect((await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [id]))[0].status).toBe('expired')
  })

  it('a guardian who did not book gets Pay but no release, and the real release refuses them', async () => {
    const { dave, eve, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'card' })
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [booked.booking.id, eve.userId])
    const [row] = await pending(dave)
    expect(row.actions.map((a) => a.key)).toEqual(['checkout'])
    const before = await snapshot()
    await expect(as(dave)('checkout.letGo', { bookingId: booked.booking.id })).rejects.toMatchObject({ code: 'not_found' })
    expect(await snapshot()).toBe(before)
    expect(typeof (await as(dave)('bookings.checkout', { bookingId: booked.booking.id })).checkoutUrl).toBe('string')
  })

  it('a held order has no action: a member id would resolve to the whole order, which is why none is offered', async () => {
    const { dave, noah, leo, lesson } = await world()
    const sessionId = await lesson({ kind: 'group', capacity: 4, priceCents: 4000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'card', requestId: 'req-held-order-1' })
    const rows = await pending(dave)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'order', actions: [], destination: null })
    await as(dave)('checkout.letGo', { bookingId: booked.bookings[0].id })
    const statuses = await db.query<{ status: string }>(`SELECT status FROM bookings WHERE order_id = $1`, [booked.order!.id])
    expect(statuses.map((s) => s.status)).toEqual(['expired', 'expired'])
  })

  it('a held member of a larger order with one live sibling, and an order with a single live member, stay absent', async () => {
    const { dave, noah, leo, lesson } = await world()
    const sessionId = await lesson({ kind: 'group', capacity: 4, priceCents: 4000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'card', requestId: 'req-held-order-2' })
    await db.query(`UPDATE bookings SET status = 'cancelled', hold_expires_at = NULL WHERE id = $1`, [booked.bookings[1].id])
    const rows = await pending(dave)
    expect(rows).toHaveLength(1)
    expect(rows[0].actions).toEqual([])
  })

  it('the coach never gets held actions, an expired hold has no row, and reading writes nothing', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'card' })
    expect(await pending(coach)).toEqual([])
    const before = await snapshot()
    await pending(dave)
    await pending(coach)
    expect(await snapshot()).toBe(before)
    await db.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [booked.booking.id])
    expect(await pending(dave)).toEqual([])
  })
})
