import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  return { coach, maya, sam, threadId }
}

describe('sent_via is visible only to the author', () => {
  it('shows sentVia to the author and null to recipients and other participants', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'From the assistant' })
    await db.query(`UPDATE messages SET sent_via = 'mcp:testcli' WHERE body = 'From the assistant'`)
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'Thanks!' })
    const asCoach = await as(w.coach)('messages.read', { threadId: w.threadId })
    expect(asCoach.messages.find((m) => m.body === 'From the assistant')).toMatchObject({ mine: true, sentVia: 'mcp:testcli' })
    expect(asCoach.messages.find((m) => m.body === 'Thanks!')).toMatchObject({ mine: false, sentVia: null })
    const asMaya = await as(w.maya)('messages.read', { threadId: w.threadId })
    expect(asMaya.messages.find((m) => m.body === 'From the assistant')).toMatchObject({ mine: false, sentVia: null })
    expect(asMaya.messages.find((m) => m.body === 'Thanks!')).toMatchObject({ mine: true, sentVia: null })
    const asSam = await as(w.sam)('messages.read', { threadId: w.threadId })
    expect(asSam.messages.every((m) => m.sentVia === null)).toBe(true)
  })
})
