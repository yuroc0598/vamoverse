import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, rae] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Rae Outsider')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  return { coach, maya, sam, rae, threadId, series }
}

const bulk = (threadId: string, userId: string, n: number) =>
  db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, created_at)
    SELECT 'msg_bulk' || g, $1, $2, 'bulk ' || g, now() + g * interval '1 second' FROM generate_series(1, $3::int) g`, [threadId, userId, n])

const around = (who: Actor, threadId: string, messageId: string, extra: Record<string, unknown> = {}) => as(who)('messages.readAround', { threadId, messageId, ...extra } as never)
const state = async (threadId: string, userId: string) => ({
  member: (await db.query(`SELECT last_read_at, marked_unread FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [threadId, userId]))[0],
  notifications: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n,
  unread: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1`, [threadId]))[0].n,
})

describe('records carry a jump target only for a loadable source', () => {
  it('gives announcement and pin records the source message id', async () => {
    const w = await world()
    const a = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Rain plan.' })
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'Thanks!' })
    const mayaMsg = (await db.query<{ id: string }>(`SELECT id FROM messages WHERE body = 'Thanks!'`))[0].id
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: mayaMsg })
    const d = await as(w.sam)('messages.groupDetails', { threadId: w.threadId })
    expect(d.announcements.items[0].jump).toEqual({ messageId: a.messageId })
    expect(d.pins.items.map((p) => [p.kind, p.jump])).toEqual([['message', { messageId: mayaMsg }], ['announcement', { messageId: a.messageId }]])
  })
})

describe('messages.readAround', () => {
  it('loads an old announcement outside the newest 200, in order, without marking read, notifying or counting', async () => {
    const w = await world()
    const a = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Old announcement' })
    await bulk(w.threadId, w.maya.userId, 230)
    const newest = (await as(w.sam)('messages.read', { threadId: w.threadId })).messages
    expect(newest).toHaveLength(200)
    expect(newest.some((m) => m.id === a.messageId)).toBe(false)
    await db.query(`UPDATE conversation_members SET last_read_at = now() - interval '1 day', marked_unread = true WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.sam.userId])
    const before = await state(w.threadId, w.sam.userId)
    const r = await around(w.sam, w.threadId, a.messageId!)
    expect(r.anchorId).toBe(a.messageId)
    expect(r.messages[0]).toMatchObject({ id: a.messageId, body: 'Old announcement', fromCoach: true })
    expect(r.messages.slice(1).map((m) => m.body)).toEqual(Array.from({ length: 25 }, (_, i) => `bulk ${i + 1}`))
    expect(r).toMatchObject({ hasOlder: false, hasNewer: true })
    expect(await state(w.threadId, w.sam.userId)).toEqual(before)
    const d = await as(w.sam)('messages.groupDetails', { threadId: w.threadId })
    expect(d.announcements.items[0].jump?.messageId).toBe(a.messageId)
  })

  it('windows on both sides with exact bounds and flags', async () => {
    const w = await world()
    await bulk(w.threadId, w.maya.userId, 60)
    const mid = 'msg_bulk30'
    const r = await around(w.maya, w.threadId, mid, { before: 5, after: 3 })
    expect(r.messages.map((m) => m.body)).toEqual(['bulk 25', 'bulk 26', 'bulk 27', 'bulk 28', 'bulk 29', 'bulk 30', 'bulk 31', 'bulk 32', 'bulk 33'])
    expect(r).toMatchObject({ anchorId: mid, hasOlder: true, hasNewer: true })
    const only = await around(w.maya, w.threadId, mid, { before: 0, after: 0 })
    expect(only.messages.map((m) => m.body)).toEqual(['bulk 30'])
    expect(only).toMatchObject({ hasOlder: true, hasNewer: true })
    const tail = await around(w.maya, w.threadId, 'msg_bulk60', { before: 1, after: 100 })
    expect(tail.messages.map((m) => m.body)).toEqual(['bulk 59', 'bulk 60'])
    expect(tail).toMatchObject({ hasOlder: true, hasNewer: false })
    await expect(around(w.maya, w.threadId, mid, { before: 101 })).rejects.toMatchObject({ code: 'bad_request' })
  })

  it('shows senders the way messages.read does, with the same alias and profile rules', async () => {
    const w = await world()
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'Hello from Maya' })
    const id = (await db.query<{ id: string }>(`SELECT id FROM messages WHERE body = 'Hello from Maya'`))[0].id
    const viaRead = (await as(w.sam)('messages.read', { threadId: w.threadId })).messages.find((m) => m.id === id)
    const viaAround = (await around(w.sam, w.threadId, id)).messages.find((m) => m.id === id)
    expect(viaAround).toEqual(viaRead)
  })

  it('does not find or reveal a message the viewer may not load', async () => {
    const w = await world()
    const own = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Inside' })
    await expect(around(w.rae, w.threadId, own.messageId!)).rejects.toMatchObject({ code: 'not_found' })
    const other = await makeProvider('Other Coach')
    await verifySafety(other)
    const second = await makeSeries(other, { title: 'Other', audience: 'all', capacity: 4, startTime: '09:00' })
    await as(w.sam)('bookings.create', { sessionId: second.sessionIds[0] })
    const { threadId: otherThread } = await as(other)('messages.start', { offeringId: second.offering.id })
    await as(other)('messages.send', { threadId: otherThread, body: 'Other thread secret' })
    const foreign = (await db.query<{ id: string }>(`SELECT id FROM messages WHERE body = 'Other thread secret'`))[0].id
    const miss = await around(w.sam, w.threadId, foreign).catch((e) => e)
    expect(miss.code).toBe('not_found')
    expect(JSON.stringify(miss)).not.toContain('Other thread secret')
    await expect(around(w.sam, w.threadId, 'msg_missing')).rejects.toMatchObject({ code: 'not_found' })
    await db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, kind, system_kind) VALUES ('msg_sys', $1, NULL, 'joined', 'system', 'joined')`, [w.threadId])
    await expect(around(w.sam, w.threadId, 'msg_sys')).rejects.toMatchObject({ code: 'not_found' })
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    await expect(around(w.sam, w.threadId, own.messageId!)).rejects.toMatchObject({ code: 'not_found' })
    const mayaView = await around(w.maya, w.threadId, own.messageId!)
    expect(mayaView.messages[0].body).toBe('Inside')
  })

  it('refuses a 1:1 chat', async () => {
    const w = await world()
    const { threadId } = await as(w.sam)('messages.start', { providerId: w.coach.providerId })
    await as(w.sam)('messages.send', { threadId, body: 'Private hello' })
    const id = (await db.query<{ id: string }>(`SELECT id FROM messages WHERE body = 'Private hello'`))[0].id
    await expect(around(w.sam, threadId, id)).rejects.toMatchObject({ code: 'bad_request' })
  })
})

describe('readAround carries the thread view without marking read', () => {
  it('returns the same thread metadata messages.read gives, including send-ability, and leaves read state and unread counts alone', async () => {
    const w = await world()
    const a = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Rain plan.' })
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'Later news.' })
    const before = await state(w.threadId, w.maya.userId)
    const unreadBefore = (await as(w.maya)('messages.threads', {})).find((t) => t.id === w.threadId)!.unread
    const win = await around(w.maya, w.threadId, a.messageId!)
    expect(win.thread).toMatchObject({ id: w.threadId, kind: 'offering', mode: 'chat', cantSend: null, replyPrivately: null, muted: false, notifyTier: 'all', muteChoice: null })
    expect(Object.keys(win.thread).sort()).toEqual(Object.keys((await as(w.sam)('messages.read', { threadId: w.threadId })).thread).sort())
    expect(await state(w.threadId, w.maya.userId)).toEqual(before)
    expect((await as(w.maya)('messages.threads', {})).find((t) => t.id === w.threadId)!.unread).toBe(unreadBefore)
    await as(w.coach)('messages.setMode', { threadId: w.threadId, mode: 'announcement' })
    expect((await around(w.maya, w.threadId, a.messageId!)).thread).toMatchObject({ mode: 'announcement', cantSend: expect.any(String), replyPrivately: { connected: expect.any(Boolean) } })
    await expect(around(w.rae, w.threadId, a.messageId!)).rejects.toMatchObject({ code: 'not_found' })
  })
})
