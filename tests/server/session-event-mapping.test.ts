import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { daysFromToday } from '@/lib/time'

beforeEach(resetDb)

describe('session event mapping (shell)', () => {
  it('plain lesson and group sessions carry null event fields', async () => {
    const coach = await makeProvider('Map Coach')
    const privateMade = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'],
      startDate: daysFromToday(10), startTime: '19:00', durationMinutes: 60,
    } as never)
    const priv = await as(coach)('sessions.get', { sessionId: (privateMade as { sessionId: string }).sessionId }) as unknown as {
      eventId: string | null; optionId: string | null; eventTitle: string | null }
    expect(priv).toMatchObject({ eventId: null, optionId: null, eventTitle: null })
    const groupMade = await as(coach)('offerings.create', {
      kind: 'group', title: 'Saturday Clinic', capacity: 8, priceCents: 2000, methods: ['cash'], audience: 'adults',
      startDate: daysFromToday(10), startTime: '10:00', durationMinutes: 60,
    } as never)
    const offeringId = (groupMade.offering as { id: string }).id
    const [session] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [offeringId])
    const grp = await as(coach)('sessions.get', { sessionId: session.id }) as unknown as {
      eventId: string | null; optionId: string | null; eventTitle: string | null }
    expect(grp).toMatchObject({ eventId: null, optionId: null, eventTitle: null })
  })

  it('an event-day id resolves to its event mapping', async () => {
    const coach = await makeProvider('Map Coach')
    await verifySafety(coach)
    const detail = await as(coach)('events.create', {
      title: 'Map Camp', audience: 'juniors', methods: ['cash'], capacity: 8,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 10000 }],
    } as never)
    const eventId = detail.event.id as string
    const [day] = await db.query<{ id: string }>(`SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at`, [eventId])
    const got = await as(coach)('sessions.get', { sessionId: day.id }) as unknown as {
      eventId: string | null; optionId: string | null; eventTitle: string | null; title: string }
    expect(got).toMatchObject({ eventId, optionId: null, eventTitle: 'Map Camp' })
    // A stranger's day id is not resolvable.
    const other = await makeProvider('Other Coach')
    await expect(as(other)('sessions.get', { sessionId: day.id })).rejects.toMatchObject({ code: 'not_found' })
  })
})
