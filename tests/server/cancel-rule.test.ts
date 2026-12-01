import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function booked() {
  const coach = await makeProvider('Alex Rivera')
  await db.query(`UPDATE providers SET cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1`, [coach.providerId])
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, methods: ['cash'], priceCents: 9000, startDate: daysFromToday(5), startTime: '17:00', repeatWeekdays: null })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
  return { coach, maya, sessionId, bookingId: booking.id }
}

const rule = async (r: Awaited<ReturnType<typeof booked>>) => (await as(r.maya)('bookings.get', { bookingId: r.bookingId })).cancelTerms!.rule

describe('the cancel rule, as one plain sentence', () => {
  it('before the deadline it says until when; after it, what the coach charges', async () => {
    const r = await booked()
    expect(await rule(r)).toMatch(/^Free to cancel until [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}\s?[AP]M\.$/)
    await db.query(`UPDATE sessions SET starts_at = now() + interval '5 hours', ends_at = now() + interval '6 hours' WHERE id = $1`, [r.sessionId])
    expect(await rule(r)).toBe('It’s less than 24 hours away. Alex charges $45 for that.')
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 0 WHERE id = $1`, [r.coach.providerId])
    expect(await rule(r)).toBe('It’s less than 24 hours away, but Alex doesn’t charge for that.')
  })

  it('a lesson the coach moved is free to cancel', async () => {
    const r = await booked()
    await db.query(`UPDATE sessions SET starts_at = now() + interval '5 hours', ends_at = now() + interval '6 hours' WHERE id = $1`, [r.sessionId])
    await db.query(`UPDATE bookings SET moved_by_coach = true WHERE id = $1`, [r.bookingId])
    expect(await rule(r)).toBe('Alex moved this lesson, so cancelling is free.')
  })
})
