import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('series back-and-forth edits re-notify', () => {
  it('6pm -> 7pm -> 6pm -> 7pm leaves the newest notice saying 7pm', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, {
      title: 'Clinic', capacity: 4, priceCents: 0,
      repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
      endDate: addDays(todayIn('America/Los_Angeles'), 20), startTime: '18:00',
    })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId })
    const move = (startTime: string) => as(coach)('offerings.move', { offeringId: offering.id, startTime })
    await move('19:00')
    await move('18:00')
    await move('19:00')
    const notes = await db.query<{ title: string; body: string; created: Date }>(
      `SELECT title, body, created_at AS created FROM notifications WHERE user_id = $1 AND kind = 'session.moved' ORDER BY created_at`, [maya.userId])
    expect(notes.length).toBeGreaterThanOrEqual(1)
    const latest = notes[notes.length - 1]
    expect(`${latest.title} ${latest.body}`).toMatch(/7\s?PM/i)
  })
})
