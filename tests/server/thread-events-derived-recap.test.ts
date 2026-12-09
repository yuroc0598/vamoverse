import { beforeEach, describe, expect, it } from 'vitest'
import { formatDateTime } from '@/lib/time'
import { db } from '@/server/db'
import { threadEvents } from '@/server/modules/messaging/thread-events'
import { postUpdate } from '@/server/modules/messaging/updates'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser } from '../helpers/factories'

beforeEach(resetDb)

const AT = new Date('2026-11-30T17:00:00-08:00')

async function world() {
  const coach = await makeProvider('Derived Coach')
  await db.query(`UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  const family = await makeUser('Derived Fan')
  const created = await as(coach)('offerings.create', { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000,
    methods: ['cash'], audience: 'adults', startDate: '2027-01-10', startTime: '10:00', durationMinutes: 60 } as never)
  const offeringId = (created.offering as { id: string }).id
  const [session] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [offeringId])
  const made = await as(family)('bookings.create', { sessionId: session.id, method: 'cash' }) as unknown as { booking: { id: string } }
  const [thread] = await db.query<{ id: string }>(
    `SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [coach.providerId, family.userId])
  return { coach, family, bookingId: made.booking.id, threadId: thread.id }
}

type Seen = { todayCount: number; labels: string[]; recap: { id: string; title: string; detail: string; date: string }[] }

describe('thread events derived recap (#64 read-time)', () => {
  it('derives the recap from the confirmed booking with no message rows written', async () => {
    const { coach, family, bookingId, threadId } = await world()
    const startsAt = new Date(Date.now() + 2 * 3600 * 1000)
    await db.query(`UPDATE sessions SET starts_at = $2 WHERE id = (SELECT session_id FROM bookings WHERE id = $1)`, [bookingId, startsAt])
    expect(await db.query(`SELECT id FROM messages WHERE kind = 'update'`)).toHaveLength(0)
    const seen = await as(family)('messages.threadEvents', { threadId }) as unknown as Seen
    expect(seen.todayCount).toBe(0)
    expect(seen.labels).toEqual([])
    expect(seen.recap).toHaveLength(1)
    expect(seen.recap[0]).toMatchObject({
      id: `recap:${bookingId}`,
      title: 'I booked a private lesson with Derived Coach',
      detail: formatDateTime(startsAt, 'America/Los_Angeles', { minute: undefined }),
      date: formatDateTime(startsAt, 'America/Los_Angeles', { weekday: undefined, hour: undefined, minute: undefined }),
    })
    const coachSeen = await as(coach)('messages.threadEvents', { threadId }) as unknown as Seen
    expect(coachSeen.todayCount).toBe(0)
    expect(coachSeen.recap[0]).toMatchObject({ id: `recap:${bookingId}`, title: 'Derived Fan booked a private lesson' })
  })

  it('shows the session-dated booking on the fixture business date only', async () => {
    const { family, bookingId, threadId } = await world()
    await db.query(`UPDATE sessions SET starts_at = $2 WHERE id = (SELECT session_id FROM bookings WHERE id = $1)`, [bookingId, AT])
    await db.query(`UPDATE bookings SET updated_at = '2026-12-01T00:00:00Z' WHERE id = $1`, [bookingId])
    const wall = await as(family)('messages.threadEvents', { threadId }) as unknown as Seen
    expect(wall.recap).toHaveLength(0)
    const fixed = await threadEvents(db, family, threadId, new Date('2026-12-01T00:25:00Z'))
    expect(fixed.todayCount).toBe(0)
    expect(fixed.recap).toHaveLength(1)
    expect(fixed.recap[0]).toMatchObject({ id: `recap:${bookingId}`, detail: 'Mon, Nov 30, 5 PM' })
  })

  it('does not duplicate a booking that already has a visible update row', async () => {
    const { coach, family, bookingId, threadId } = await world()
    await db.query(`UPDATE sessions SET starts_at = $2 WHERE id = (SELECT session_id FROM bookings WHERE id = $1)`,
      [bookingId, new Date(Date.now() + 2 * 3600 * 1000)])
    await postUpdate(db, { kind: 'booking_confirmed', eventKey: `booking_confirmed:${bookingId}:t1`, actor: 'family',
      target: { direct: { providerId: coach.providerId, familyUserId: family.userId } },
      params: { family: 'Derived Fan', item: 'a private lesson', coach: 'Derived Coach', when: 'Sat, Jan 10, 10 AM' },
      subject: { type: 'booking', id: bookingId } })
    const seen = await as(family)('messages.threadEvents', { threadId }) as unknown as Seen
    expect(seen.todayCount).toBe(1)
    expect(seen.labels).toEqual(['lesson booked'])
    expect(seen.recap).toHaveLength(1)
    expect(seen.recap[0].id).not.toMatch(/^recap:/)
  })
})
