import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const real = Boolean(process.env.TEST_DATABASE_URL)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
  const today = todayIn('America/Los_Angeles')
  const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(today, 2))], endDate: addDays(today, 30), startTime: '18:00' })
  for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const threadId = (await as(coach)('messages.start', { sessionId: series.sessionIds[0] })).threadId as string
  for (const who of [maya, sam]) await as(who)('messages.members', { threadId })
  return { maya, sam, threadId }
}

const submit = (who: { userId: string }, threadId: string, reason: string) =>
  as(who as never)('messages.reportGroup', { threadId, reason } as never)

describe.skipIf(!real)('group report on real PostgreSQL: simultaneous submissions', () => {
  beforeEach(resetDb)

  it('two simultaneous submissions by the same caller for the same group save one row, keep the winner’s reason and answer one duplicate', async () => {
    const w = await world()
    for (let round = 0; round < 20; round++) {
      await db.query(`DELETE FROM message_reports`)
      const results = await Promise.all([submit(w.maya, w.threadId, 'spam'), submit(w.maya, w.threadId, 'harassment')])
      expect(results.map((r) => r.alreadyReported).sort()).toEqual([false, true])
      const rows = await db.query<{ reason: string }>(`SELECT reason FROM message_reports WHERE target_type = 'group_conversation'`)
      expect(rows).toHaveLength(1)
      const winner = results[0].alreadyReported ? 'harassment' : 'spam'
      expect(rows[0].reason).toBe(winner)
    }
  }, 180_000)

  it('eight simultaneous submissions by one caller save one row and answer seven duplicates; two callers each save their own', async () => {
    const w = await world()
    const many = await Promise.all(Array.from({ length: 8 }, () => submit(w.maya, w.threadId, 'other')))
    expect(many.filter((r) => !r.alreadyReported)).toHaveLength(1)
    expect(many.filter((r) => r.alreadyReported)).toHaveLength(7)
    expect(await db.query(`SELECT 1 FROM message_reports WHERE target_type = 'group_conversation'`)).toHaveLength(1)
    const two = await Promise.all([submit(w.sam, w.threadId, 'spam'), submit(w.sam, w.threadId, 'spam'), submit(w.maya, w.threadId, 'spam')])
    expect([two[0].alreadyReported, two[1].alreadyReported].sort()).toEqual([false, true])
    expect(two[2].alreadyReported).toBe(true)
    expect(await db.query(`SELECT 1 FROM message_reports WHERE target_type = 'group_conversation'`)).toHaveLength(2)
  }, 180_000)
})
