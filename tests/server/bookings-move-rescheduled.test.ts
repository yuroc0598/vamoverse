import { beforeEach, describe, expect, it } from 'vitest'
import { formatDateTime } from '@/lib/time'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const maya = await makeUser('Maya Chen')
  const a = await makeSeries(coach, { title: 'Private A', kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '18:00', repeatWeekdays: [3, 4] })
  // Change 11: same class identity — the self-move target is a second date of
  // the SAME offering. A second offering (different class) stays to pin the
  // wrong-class refusal.
  const b = a
  const other = await makeSeries(coach, { title: 'Private B', kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '19:30' })
  const aIds = a.sessionIds as string[]
  return { coach, maya, a: aIds[0], b: aIds[1], other: (other.sessionIds as string[])[0] }
}

const dayText = async (sessionId: string) => {
  const [s] = await db.query<{ at: Date; tz: string }>(
    `SELECT s.starts_at AS at, o.timezone AS tz FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])
  // rescheduledFrom carries date + time (UX-2: date-only was ambiguous).
  return formatDateTime(new Date(s.at), s.tz)
}

const detail = (viewer: Parameters<typeof as>[0], bookingId: string) =>
  as(viewer)('bookings.get', { bookingId }) as Promise<{ rescheduledFrom: string | null; rescheduledBy: 'family' | 'coach' | null }>

describe('rescheduledFrom/By', () => {
  it('family self-move records the old date and exposes it to both viewers', async () => {
    const { coach, maya, a, b } = await world()
    const made = await as(maya)('bookings.create', { sessionId: a, method: 'cash' }) as unknown as { booking: { id: string } }
    expect(await detail(maya, made.booking.id)).toMatchObject({ rescheduledFrom: null, rescheduledBy: null })
    const moved = await as(maya)('bookings.move', { bookingId: made.booking.id, sessionId: b }) as unknown as { rescheduledFrom: string; rescheduledBy: string }
    expect(moved).toMatchObject({ rescheduledFrom: await dayText(a), rescheduledBy: 'family' })
    for (const viewer of [maya, coach]) {
      expect(await detail(viewer, made.booking.id)).toMatchObject({ rescheduledFrom: await dayText(a), rescheduledBy: 'family' })
    }
  })

  it('coach move keeps existing behavior with rescheduledBy coach', async () => {
    const { coach, maya, a } = await world()
    const made = await as(maya)('bookings.create', { sessionId: a, method: 'cash' }) as unknown as { booking: { id: string } }
    await as(coach)('sessions.move', { sessionId: a, startTime: '20:30' })
    const d = await detail(maya, made.booking.id)
    expect(d.rescheduledBy).toBe('coach')
    expect(typeof d.rescheduledFrom).toBe('string')
  })

  it('cross-class self-move is refused with the wrong-class reason', async () => {
    const { maya, a, other } = await world()
    const made = await as(maya)('bookings.create', { sessionId: a, method: 'cash' }) as unknown as { booking: { id: string } }
    const err = await as(maya)('bookings.move', { bookingId: made.booking.id, sessionId: other }).then(() => null, (e) => e as { status: number; code: string; details: { reason: string } })
    expect(err).toMatchObject({ status: 409, code: 'conflict', details: { reason: 'wrong_class' } })
  })
})
