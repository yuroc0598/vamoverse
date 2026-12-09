import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { postBookingConfirmed } from '@/server/modules/messaging/booking-recap'
import { threadEvents } from '@/server/modules/messaging/thread-events'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser } from '../helpers/factories'

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

const AT = new Date('2026-12-01T00:25:00Z')

async function world() {
  const coach = await makeProvider('Recap Coach')
  await db.query(`UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  const family = await makeUser('Recap Fan')
  const created = await as(coach)('offerings.create', { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000,
    methods: ['cash'], audience: 'adults', startDate: '2027-01-10', startTime: '10:00', durationMinutes: 60 } as never)
  const offeringId = (created.offering as { id: string }).id
  const [session] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [offeringId])
  const made = await as(family)('bookings.create', { sessionId: session.id, method: 'cash' }) as unknown as { booking: { id: string } }
  const [thread] = await db.query<{ id: string }>(
    `SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [coach.providerId, family.userId])
  return { coach, family, bookingId: made.booking.id, threadId: thread.id }
}

const updates = (threadId: string) => db.query<{ audience: string; body: string; title: string; createdAt: Date }>(
  `SELECT audience, body, title, created_at AS "createdAt" FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY audience`, [threadId])

describe('booking recap producer (#64)', () => {
  it('a family booking posts exact recap bodies to both audiences and the read returns them', async () => {
    const { coach, family, threadId } = await world()
    const rows = await updates(threadId)
    expect(rows.map((r) => [r.audience, r.body, r.title])).toEqual([
      ['coach', 'Recap Fan booked a private lesson for Sun, Jan 10, 10 AM.', 'Booking confirmed'],
      ['others', 'I booked a private lesson with Recap Coach for Sun, Jan 10, 10 AM.', 'Booking confirmed'],
    ])
    const seen = await as(family)('messages.threadEvents', { threadId }) as unknown as {
      todayCount: number; labels: string[]; recap: { id: string; title: string; detail: string; date: string }[] }
    expect(seen.todayCount).toBe(1)
    expect(seen.labels).toEqual(['lesson booked'])
    expect(seen.recap).toHaveLength(1)
    expect(seen.recap[0]).toMatchObject({
      title: 'I booked a private lesson with Recap Coach', detail: 'Sun, Jan 10, 10 AM', date: 'Jan 10',
    })
    const coachSeen = await as(coach)('messages.threadEvents', { threadId }) as unknown as typeof seen
    expect(coachSeen.recap[0]).toMatchObject({ title: 'Recap Fan booked a private lesson' })
  })

  it('re-posting dedupes and a missing thread skips silently', async () => {
    const { bookingId, threadId } = await world()
    await postBookingConfirmed(db, bookingId, 'family')
    expect((await updates(threadId))).toHaveLength(2)
    await db.query(`DELETE FROM conversations WHERE id = $1`, [threadId])
    await postBookingConfirmed(db, bookingId, 'family')
    await postBookingConfirmed(db, 'bkg_missing', 'family')
    expect(await db.query(`SELECT id FROM messages WHERE kind = 'update'`)).toHaveLength(0)
  })

  it('createdAt backdating lands the row on the fixture business date only', async () => {
    const { family, bookingId, threadId } = await world()
    await db.query(`DELETE FROM messages WHERE conversation_id = $1 AND kind = 'update'`, [threadId])
    await postBookingConfirmed(db, bookingId, 'family', AT)
    const [row] = await updates(threadId)
    expect(new Date(row.createdAt).getTime()).toBe(AT.getTime())
    const wall = await as(family)('messages.threadEvents', { threadId }) as unknown as { todayCount: number; recap: unknown[] }
    expect(wall).toMatchObject({ todayCount: 0, recap: [] })
    const fixed = await threadEvents(db, family, threadId, AT)
    expect(fixed.todayCount).toBe(1)
    expect(fixed.recap).toHaveLength(1)
  })
})
