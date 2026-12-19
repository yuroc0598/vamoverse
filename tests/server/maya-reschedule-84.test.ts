import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

// CTO Maya ruling: an ordinary confirmed private shows Reschedule at least
// 24h out; inside the window (same-day) Reschedule hides and the learner
// gets the cancel terms before confirming a cancel. Coach-move exception,
// consent flow and the learner group-move refusal are preserved.
async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  await db.query(`UPDATE providers SET cancel_window_hours = 24 WHERE id = $1`, [coach.providerId])
  const late = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, methods: ['cash'], priceCents: 9000, repeatWeekdays: null, startDate: daysFromToday(4) })
  const lateId = late.sessionIds[0] as string
  await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [lateId])
  const early = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, methods: ['cash'], priceCents: 9000, repeatWeekdays: null, startDate: daysFromToday(6), startTime: '10:00' })
  const earlyId = early.sessionIds[0] as string
  const maya = await makeUser('Maya Chen')
  const lateMade = await as(maya)('bookings.create', { sessionId: lateId, method: 'cash' }) as unknown as { booking: { id: string } }
  await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [lateMade.booking.id])
  const earlyMade = await as(maya)('bookings.create', { sessionId: earlyId, method: 'cash' }) as unknown as { booking: { id: string } }
  await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [earlyMade.booking.id])
  return { coach, maya, lateId, earlyId, lateBookingId: lateMade.booking.id, earlyBookingId: earlyMade.booking.id }
}

describe('Maya ruling: Reschedule visibility follows the 24h window', () => {
  it('shows Reschedule with no terms disclosure at least 24h out', async () => {
    const { maya, earlyBookingId } = await world()
    const t = await as(maya)('bookings.moveTargets', { bookingId: earlyBookingId }) as unknown as { allowed: boolean; times: unknown[]; cancelTerms: null }
    expect(t.allowed).toBe(true)
    expect(t.cancelTerms).toBeNull()
  })

  it('hides Reschedule inside the window and discloses late cancel terms', async () => {
    const { maya, lateBookingId } = await world()
    const t = await as(maya)('bookings.moveTargets', { bookingId: lateBookingId }) as unknown as { allowed: boolean; times: unknown[]; cancelTerms: { late: boolean; summary: string } | null; reason: string }
    expect(t.allowed).toBe(false)
    expect(t.times).toEqual([])
    expect(t.cancelTerms).not.toBeNull()
    expect(t.cancelTerms!.late).toBe(true)
    expect(typeof t.cancelTerms!.summary).toBe('string')
  })

  it('preserves the coach-move exception inside the window', async () => {
    const { coach, maya, lateBookingId } = await world()
    await db.query(`UPDATE bookings SET moved_by_coach = true WHERE id = $1`, [lateBookingId])
    const t = await as(maya)('bookings.moveTargets', { bookingId: lateBookingId }) as unknown as { allowed: boolean; cancelTerms: null }
    expect(t.allowed).toBe(true)
    expect(t.cancelTerms).toBeNull()
    void coach
  })
})
