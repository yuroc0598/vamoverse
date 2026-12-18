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
  const maya = await makeUser('Maya Chen')
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  await as(maya)('bookings.create', { sessionId: series.sessionIds[0], method: 'cash' })
  const a = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  const b = await as(coach)('messages.start', { sessionId: series.sessionIds[1] })
  await as(coach)('messages.send', { threadId: b.threadId, body: 'newer' })
  return { coach, maya, series, a: a.threadId as string, b: b.threadId as string }
}

const orderOf = async (who: { userId: string }) =>
  (await as(who as never)('messages.threads', {})) as unknown as { id: string; pinned: boolean }[]

describe('conversation pinning', () => {
  it('floats a pinned chat first for that viewer only, most recently pinned first', async () => {
    const w = await world()
    expect((await orderOf(w.coach)).map((t) => t.id)).toEqual([w.b, w.a])
    expect(await as(w.coach)('messages.pinThread', { threadId: w.a })).toMatchObject({ pinned: true })
    let order = await orderOf(w.coach)
    expect(order.map((t) => t.id)).toEqual([w.a, w.b])
    expect(order.map((t) => t.pinned)).toEqual([true, false])
    expect(await as(w.coach)('messages.pinThread', { threadId: w.a })).toMatchObject({ pinned: true })
    expect((await orderOf(w.maya)).map((t) => [t.id, t.pinned])).toEqual([[w.a, false]])
    expect(await as(w.coach)('messages.unpinThread', { threadId: w.a })).toMatchObject({ pinned: false })
    order = await orderOf(w.coach)
    expect(order.map((t) => t.id)).toEqual([w.b, w.a])
    expect(order.every((t) => !t.pinned)).toBe(true)
  })

  it('carries the pin state on the thread read and refuses strangers', async () => {
    const w = await world()
    await as(w.coach)('messages.pinThread', { threadId: w.a })
    const read = await as(w.coach)('messages.read', { threadId: w.a }) as unknown as { thread: { pinned: boolean } }
    expect(read.thread.pinned).toBe(true)
    const stranger = await makeUser('Stranger')
    await expect(as(stranger)('messages.pinThread', { threadId: w.a })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(stranger)('messages.unpinThread', { threadId: w.a })).rejects.toMatchObject({ code: 'not_found' })
    expect(await db.query(`SELECT pinned_at FROM conversation_members WHERE user_id = $1`, [stranger.userId])).toEqual([])
  })

  it('reorders pins manually and deterministically per viewer', async () => {
    const w = await world()
    const c = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[2] })
    const cid = c.threadId as string
    for (const id of [w.a, w.b, cid]) await as(w.coach)('messages.pinThread', { threadId: id })
    expect((await orderOf(w.coach)).filter((t) => t.pinned).map((t) => t.id)).toEqual([w.a, w.b, cid])
    expect(await as(w.coach)('messages.moveThreadPin', { threadId: cid, beforeThreadId: w.a })).toMatchObject({ moved: true })
    expect((await orderOf(w.coach)).filter((t) => t.pinned).map((t) => t.id)).toEqual([cid, w.a, w.b])
    expect(await as(w.coach)('messages.moveThreadPin', { threadId: w.b, beforeThreadId: w.a })).toMatchObject({ moved: true })
    expect((await orderOf(w.coach)).filter((t) => t.pinned).map((t) => t.id)).toEqual([cid, w.b, w.a])
    expect(await as(w.coach)('messages.moveThreadPin', { threadId: w.b, beforeThreadId: w.a })).toMatchObject({ moved: false })
    expect(await as(w.coach)('messages.moveThreadPin', { threadId: w.b, beforeThreadId: null })).toMatchObject({ moved: true })
    expect((await orderOf(w.coach)).filter((t) => t.pinned).map((t) => t.id)).toEqual([cid, w.a, w.b])
    expect(await as(w.coach)('messages.moveThreadPin', { threadId: w.b, beforeThreadId: null })).toMatchObject({ moved: false })
    const d = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[3] })
    const did = d.threadId as string
    await as(w.coach)('messages.pinThread', { threadId: did })
    expect((await orderOf(w.coach)).filter((t) => t.pinned).map((t) => t.id)).toEqual([cid, w.a, w.b, did])
    expect((await orderOf(w.maya)).filter((t) => t.pinned)).toEqual([])
  })

  it('refuses reorder for unpinned chats and strangers, per date thread independently', async () => {
    const w = await world()
    await as(w.coach)('messages.pinThread', { threadId: w.a })
    await expect(as(w.coach)('messages.moveThreadPin', { threadId: w.b, beforeThreadId: w.a })).rejects.toMatchObject({ details: { reason: 'not_pinned' } })
    await expect(as(w.coach)('messages.moveThreadPin', { threadId: w.a, beforeThreadId: w.b })).rejects.toMatchObject({ details: { reason: 'not_pinned' } })
    const stranger = await makeUser('Stranger')
    await expect(as(stranger)('messages.moveThreadPin', { threadId: w.a, beforeThreadId: null })).rejects.toMatchObject({ code: 'not_found' })
    await as(w.maya)('messages.pinThread', { threadId: w.a })
    expect((await orderOf(w.maya)).map((t) => [t.id, t.pinned])).toEqual([[w.a, true]])
    expect((await orderOf(w.coach)).find((t) => t.id === w.a)?.pinned).toBe(true)
  })

  it('orders 1:1 and group pins together with appends below', async () => {
    const w = await world()
    const p = await as(w.coach)('messages.start', { userId: w.maya.userId })
    const pid = p.threadId as string
    await as(w.coach)('messages.send', { threadId: pid, body: 'hi' })
    await as(w.coach)('messages.pinThread', { threadId: pid })
    await as(w.coach)('messages.pinThread', { threadId: w.a })
    expect((await orderOf(w.coach)).filter((t) => t.pinned).map((t) => t.id)).toEqual([pid, w.a])
    expect(await as(w.coach)('messages.moveThreadPin', { threadId: w.a, beforeThreadId: pid })).toMatchObject({ moved: true })
    expect((await orderOf(w.coach)).filter((t) => t.pinned).map((t) => t.id)).toEqual([w.a, pid])
    await as(w.coach)('messages.pinThread', { threadId: w.b })
    expect((await orderOf(w.coach)).filter((t) => t.pinned).map((t) => t.id)).toEqual([w.a, pid, w.b])
  })
})
