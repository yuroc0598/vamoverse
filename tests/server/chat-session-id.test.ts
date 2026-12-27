import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

// Build 80 fix: listThreads must expose c.session_id so clients can tell
// per-date series chats (sessionId set) from whole-series/1:1 rows (null).
describe('thread sessionId exposure', () => {
  it('carries the session id on per-date series chats and null elsewhere', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sid] } = await makeSeries(coach, {
      title: 'Saturday Clinic', capacity: 4, repeatWeekdays: [6], endDate: inDays(150),
    })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sid })
    const rows = await as(maya)('messages.threads', {})
    const perDate = rows.find((t) => t.sessionId === sid)
    expect(perDate).toBeDefined()
    expect(perDate!.kind).toBe('offering')
    const { threadId: direct } = await as(maya)('messages.start', { providerId: coach.providerId })
    await as(maya)('messages.send', { threadId: direct, body: 'Hi' })
    const again = await as(maya)('messages.threads', {})
    expect(again.find((t) => t.id === direct)).toMatchObject({ sessionId: null })
  })
})
