import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { expireHolds } from '@/server/modules/bookings/engine'
import { resetDb } from '../helpers/db'
import { connectPayouts, forceBooking, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const status = async (id: string) => (await db.query<{ status: string; payment_status: string }>(`SELECT status, payment_status FROM bookings WHERE id = $1`, [id]))[0]

async function overlappingSlots(paid = false, levels = false) {
  const coach = await makeProvider('Sam', { coaching: true, hitting: true })
  if (paid) await connectPayouts(coach)
  const price = paid ? { priceCents: 5000, methods: ['card'] } : { priceCents: 0 }
  const level = levels ? { levelSystem: 'ntrp', levelMin: 4, levelMax: 5 } : {}
  const { sessionIds: [first] } = await makeSeries(coach, { kind: 'hitting', capacity: 1, startTime: '16:00', ...price })
  const { sessionIds: [second] } = await makeSeries(coach, { kind: 'private', capacity: 1, startTime: '16:30', ...price, ...level })
  return { coach, first, second }
}

describe('no double-booking', () => {
  it('does not promote the waitlist into a slot that overlaps another booking', async () => {
    const { first, second } = await overlappingSlots()
    const [a, b, e] = await Promise.all([makeUser('A'), makeUser('B'), makeUser('E')])
    const onSecond = await as(a)('bookings.create', { sessionId: second })
    const waiting = await as(b)('bookings.create', { sessionId: second })
    expect(waiting.booking.status).toBe('waitlisted')
    await forceBooking(first, e)
    await as(a)('bookings.cancel', { bookingId: onSecond.booking.id })
    expect(await status(waiting.booking.id)).toMatchObject({ status: 'waitlisted' })
  })

  it('refuses to approve a request into an overlapping slot', async () => {
    const { coach, first, second } = await overlappingSlots(false, true)
    const [a, b] = await Promise.all([makeUser('A'), makeUser('B')])
    const request = await as(a)('bookings.create', { sessionId: second })
    expect(request.booking.status).toBe('requested')
    await as(b)('bookings.create', { sessionId: first })
    await expect(as(coach)('bookings.approve', { bookingId: request.booking.id })).rejects.toThrow('already have a booked session')
  })

  it('refunds a late payment instead of reviving a hold into an overlapping slot', async () => {
    const { first, second } = await overlappingSlots(true)
    const [a, b] = await Promise.all([makeUser('A'), makeUser('B')])
    const held = await as(a)('bookings.create', { sessionId: second })
    await db.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [held.booking.id])
    await expireHolds(db)
    const other = await as(b)('bookings.create', { sessionId: first })
    await payCheckout(other.checkoutUrl)
    await payCheckout(held.checkoutUrl)
    expect(await status(held.booking.id)).toEqual({ status: 'expired', payment_status: 'refunded' })
  })

  it('refuses a move onto a booked session, and asks before a move onto an empty one', async () => {
    const coach = await makeProvider()
    const { sessionIds: [morning] } = await makeSeries(coach, { startTime: '09:00' })
    const { sessionIds: [evening] } = await makeSeries(coach, { startTime: '18:00' })
    const { sessionIds: [empty] } = await makeSeries(coach, { startTime: '12:00' })
    const [a, b] = await Promise.all([makeUser('A'), makeUser('B')])
    await as(a)('bookings.create', { sessionId: morning })
    await as(b)('bookings.create', { sessionId: evening })
    await expect(as(coach)('sessions.update', { sessionId: evening, startTime: '09:30' })).rejects.toMatchObject({ details: { reason: 'overlap_booked' } })
    await expect(as(coach)('sessions.update', { sessionId: empty, startTime: '09:30' })).rejects.toMatchObject({ details: { reason: 'overlap_booked' } })
    const { sessionIds: [other] } = await makeSeries(coach, { startTime: '15:00' })
    await expect(as(coach)('sessions.update', { sessionId: empty, startTime: '15:30' })).rejects.toMatchObject({ details: { reason: 'overlap_empty', emptySessionIds: [other] } })
    await expect(as(coach)('sessions.update', { sessionId: empty, startTime: '15:30', allowOverlap: true, removeEmpty: true })).resolves.toMatchObject({ moved: true })
    expect((await as(coach)('sessions.get', { sessionId: other })).status).toBe('cancelled')
  })
})
