import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

// rc80d trace: player books a repeating-series date, posts in the per-date
// chat, leaves and returns. Bar = the post stays reachable (row present).
describe('rc80d player return-gap trace', () => {
  it('per-date thread stays in the threads payload post-post and across refresh + read', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds } = await makeSeries(coach, {
      title: 'Saturday Clinic', capacity: 4, repeatWeekdays: [6], endDate: inDays(150),
    })
    const sid = sessionIds[0]
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sid })
    const { threadId } = await as(maya)('messages.start', { sessionId: sid })
    await as(maya)('messages.send', { threadId, body: 'See you Saturday' })

    // (1a) inclusion post-post, with sessionId.
    const listed = await as(maya)('messages.threads', {})
    const row = listed.find((t) => t.id === threadId)!
    expect(row).toBeDefined()
    expect(row.sessionId).toBe(sid)
    expect(row.lastMessage).toBe('See you Saturday')

    // (1b) refresh: second listing keeps the row; hide-cache untouched.
    const again = await as(maya)('messages.threads', {})
    expect(again.find((t) => t.id === threadId)).toMatchObject({ sessionId: sid })
    const [mem] = await db.query<{ hidden: Date | null; left: Date | null }>(
      `SELECT hidden_at AS hidden, left_at AS left FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [threadId, maya.userId])
    expect(mem.hidden).toBeNull()
    expect(mem.left).toBeNull()

    // (1c) open (read) then list: still reachable.
    await as(maya)('messages.read', { threadId })
    const after = await as(maya)('messages.threads', {})
    expect(after.find((t) => t.id === threadId)).toBeDefined()
  })
})

describe('rc80d variants', () => {
  it('multi-date: two booked dates yield two rows with distinct sessionIds', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds } = await makeSeries(coach, {
      title: 'Saturday Clinic', capacity: 4, repeatWeekdays: [6], endDate: inDays(150),
    })
    const [s1, s2] = sessionIds
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: s1 })
    await as(maya)('bookings.create', { sessionId: s2 })
    const t1 = (await as(maya)('messages.start', { sessionId: s1 })).threadId
    const t2 = (await as(maya)('messages.start', { sessionId: s2 })).threadId
    expect(t1).not.toBe(t2)
    await as(maya)('messages.send', { threadId: t2, body: 'Second date here' })
    const rows = await as(maya)('messages.threads', {})
    const got = new Map(rows.filter((t) => t.sessionId === s1 || t.sessionId === s2).map((t) => [t.sessionId, t]))
    expect([...got.keys()].sort()).toEqual([s1, s2].sort())
    expect(got.get(s2)!.lastMessage).toBe('Second date here')
  })

  it('waitlisted player: open is refused, never a dead-end thread id', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds } = await makeSeries(coach, {
      title: 'Saturday Clinic', capacity: 1, repeatWeekdays: [6], endDate: inDays(150),
    })
    const sid = sessionIds[0]
    const maya = await makeUser('Maya Chen')
    const leo = await makeUser('Leo Park')
    await as(maya)('bookings.create', { sessionId: sid })
    await as(leo)('bookings.create', { sessionId: sid })
    expect((await as(leo)('bookings.mine', { scope: 'upcoming' }))[0].status).toBe('waitlisted')
    await expect(as(leo)('messages.start', { sessionId: sid })).rejects.toMatchObject({ code: 'not_found' })
    expect((await as(leo)('messages.threads', {})).some((t) => t.sessionId === sid)).toBe(false)
    // Confirmed side still opens, lists and posts.
    const { threadId } = await as(maya)('messages.start', { sessionId: sid })
    await as(maya)('messages.send', { threadId, body: 'See you' })
    expect((await as(maya)('messages.threads', {})).some((t) => t.id === threadId && t.sessionId === sid)).toBe(true)
  })
})
