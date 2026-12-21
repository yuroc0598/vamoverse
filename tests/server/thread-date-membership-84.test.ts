import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

type DateRow = { date: string; sessionId: string; threadId: string | null; preview: string | null }
const dates = async (who: { userId: string }, threadId: string) =>
  ((await as(who as never)('messages.threadDates', { threadId })) as unknown as { dates: DateRow[] }).dates

describe('CTO #36: per-date links + previews require per-date membership', () => {
  it('shows link + preview only for the dates viewer belongs to', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { offering, sessionIds } = await makeSeries(coach, { title: 'JD', audience: 'all', capacity: 4, methods: ['cash'], priceCents: 9000, startDate: inDays(2), repeatWeekdays: [2, 4] })
    const [sidA, sidB] = sessionIds
    const dave = await makeUser('Dave Kim')
    const maya = await makeUser('Maya Chen')
    await as(dave)('bookings.create', { sessionId: sidA, method: 'cash' })
    await as(maya)('bookings.create', { sessionId: sidB, method: 'cash' })
    const threadA = (await as(dave)('messages.start', { sessionId: sidA }) as unknown as { threadId: string }).threadId
    const threadB = (await as(maya)('messages.start', { sessionId: sidB }) as unknown as { threadId: string }).threadId
    await as(dave)('messages.send', { threadId: threadA, body: 'See you Tuesday' })
    await as(maya)('messages.send', { threadId: threadB, body: 'Leo is bringing a friend' })
    const daveRows = await dates(dave, threadA)
    const rowA = daveRows.find((r) => r.sessionId === sidA)!
    const rowB = daveRows.find((r) => r.sessionId === sidB)!
    expect(rowA.threadId).toBe(threadA)
    expect(rowA.preview).toBe('See you Tuesday')
    expect(rowB.threadId).toBeNull()
    expect(rowB.preview).toBeNull()
    const mayaRows = await dates(maya, threadB)
    expect(mayaRows.find((r) => r.sessionId === sidB)).toMatchObject({ threadId: threadB, preview: 'Leo is bringing a friend' })
    expect(mayaRows.find((r) => r.sessionId === sidA)).toMatchObject({ threadId: null, preview: null })
    const coachRows = await dates(coach, threadA)
    expect(coachRows.find((r) => r.sessionId === sidA)?.threadId).toBe(threadA)
    expect(coachRows.find((r) => r.sessionId === sidB)?.threadId).toBe(threadB)
  })
})
