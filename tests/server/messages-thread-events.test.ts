import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { directThread } from '@/server/modules/messaging/messages'
import { postUpdate } from '@/server/modules/messaging/updates'
import { threadEvents } from '@/server/modules/messaging/thread-events'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser } from '../helpers/factories'

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

const DAY = daysFromToday(15)
const named = (options: Intl.DateTimeFormatOptions) => new Date(`${DAY}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...options })
const DATE = named({ month: 'short', day: 'numeric' })
const DETAIL = `${named({ weekday: 'short' })}, ${DATE}, 10 AM`

async function world() {
  const coach = await makeProvider('Thread Coach')
  await db.query(`UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  const family = await makeUser('Thread Fan')
  const threadId = await directThread(db, coach.providerId, family.userId)
  const created = await as(coach)('offerings.create', { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000,
    methods: ['cash'], audience: 'adults', startDate: DAY, startTime: '10:00', durationMinutes: 60 } as never)
  const offeringId = (created.offering as { id: string }).id
  const [session] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [offeringId])
  const made = await as(family)('bookings.create', { sessionId: session.id, method: 'cash' }) as unknown as { booking: { id: string } }
  const bookingId = made.booking.id
  const target = { direct: { providerId: coach.providerId, familyUserId: family.userId } } as const
  await postUpdate(db, { kind: 'booking_confirmed', eventKey: `booking_confirmed:${bookingId}:t1`, actor: 'family', target,
    params: { family: 'Thread Fan', item: 'a private lesson', coach: 'Thread Coach', when: 'Thu, Jan 10, 10 AM' }, subject: { type: 'booking', id: bookingId } })
  await postUpdate(db, { kind: 'payment_remind', eventKey: `payment_remind:${bookingId}:t1`, actor: 'coach', target,
    params: { family: 'Thread Fan', item: 'a private lesson', coach: 'Thread Coach', amount: '$90' }, subject: { type: 'booking', id: bookingId } })
  await postUpdate(db, { kind: 'payment_remind', eventKey: `payment_remind:${bookingId}:t2`, actor: 'coach', target,
    params: { family: 'Thread Fan', item: 'a private lesson', coach: 'Thread Coach', amount: '$90' }, subject: { type: 'booking', id: bookingId } })
  await postUpdate(db, { kind: 'booking_cancelled', eventKey: `booking_cancelled:${bookingId}:t1`, actor: 'coach', target,
    params: { item: 'a private lesson', mine: 'my private lesson', coach: 'Thread Coach', when: 'Thu, Jan 10, 10 AM' }, subject: { type: 'booking', id: bookingId } })
  return { coach, family, threadId, bookingId }
}

describe('messages.threadEvents', () => {
  it('counts today’s events, labels the families, and recaps the booking for both viewers', async () => {
    const { coach, family, threadId } = await world()
    const seen = await as(family)('messages.threadEvents', { threadId }) as unknown as {
      todayCount: number; labels: string[]; recap: { id: string; title: string; detail: string; date: string }[] }
    expect(seen.todayCount).toBe(5)
    // 233: one short label per today-visible update, in time order, no dedupe, no cap.
    expect(seen.labels).toEqual(['lesson booked', 'lesson booked', 'payment reminder', 'payment reminder', 'lesson cancelled'])
    expect(seen.labels).toHaveLength(seen.todayCount)
    expect(seen.recap).toHaveLength(5)
    expect(seen.recap[0]).toMatchObject({
      title: 'You booked a private lesson with Thread Coach', detail: DETAIL, date: DATE,
    })
    const coachSeen = await as(coach)('messages.threadEvents', { threadId }) as unknown as typeof seen
    expect(coachSeen.todayCount).toBe(5)
    expect(coachSeen.labels).toEqual(seen.labels)
    expect(coachSeen.recap).toHaveLength(5)
    expect(coachSeen.recap[0]).toMatchObject({ title: 'Thread Fan booked a private lesson', detail: DETAIL, date: DATE })
  })

  it('sees nothing on other business dates and refuses outsiders', async () => {
    const { family, threadId } = await world()
    const empty = await threadEvents(db, family, threadId, new Date('2020-01-01T00:00:00Z'))
    expect(empty).toEqual({ todayCount: 0, labels: [], recap: [] })
    const stranger = await makeUser('Stranger')
    await expect(as(stranger)('messages.threadEvents', { threadId })).rejects.toMatchObject({ code: 'not_found' })
  })
})
