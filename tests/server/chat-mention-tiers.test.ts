import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '@/server/db'
import * as channels from '@/server/modules/notifications/channels'
import { deliverPending } from '@/server/modules/notifications/dispatcher'
import { unreadCount } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

async function groupOf(coach: Awaited<ReturnType<typeof makeProvider>>, title: string, people: Actor[], startTime = '18:00') {
  const series = await makeSeries(coach, {
    title, audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime,
  })
  for (const who of people) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  return (await as(coach)('messages.start', { offeringId: series.offering.id })).threadId
}

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, olive, dana, rae] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn'), makeUser('Dana Cruz'), makeUser('Rae Outsider')])
  const threadId = await groupOf(coach, 'Clinic', [maya, sam, olive, dana])
  const refs = async (who: Actor, thread = threadId) => {
    const r = await as(who)('messages.members', { threadId: thread })
    return r.members.filter((m) => m.mention).map((m) => ({ label: m.label, ref: m.mention! }))
  }
  const refOf = async (who: Actor, label: string, thread = threadId) => (await refs(who, thread)).find((r) => r.label === label)!.ref
  return { coach, maya, sam, olive, dana, rae, threadId, refs, refOf }
}

const rowsFor = (userId: string) => db.query<{ kind: string; email_status: string; push_status: string }>(`SELECT kind, email_status, push_status FROM notifications WHERE user_id = $1 AND kind IN ('message.new', 'message.broadcast') ORDER BY created_at`, [userId])
const mentionRows = () => db.query<{ mentioned_user_id: string; message_id: string }>(`SELECT mentioned_user_id, message_id FROM chat_message_mentions`)


describe('mentions and notification tiers', () => {
  it('pushes and badges a mentioned member on Only @mentions, nobody else on that tier, and never a member on Updates only', async () => {
    const w = await world()
    for (const [who, tier] of [[w.maya, 'mentions'], [w.olive, 'mentions'], [w.dana, 'updates']] as const) await as(who)('messages.notify', { threadId: w.threadId, tier })
    const refs = await w.refs(w.sam)
    const refFor = async (who: Actor) => {
      const members = (await db.query<{ userId: string }>(`SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1`, [w.threadId])).map((m) => m.userId)
      const { mentionRef } = await import('@/server/modules/messaging/mentions')
      expect(members).toContain(who.userId)
      return mentionRef(w.threadId, w.sam.userId, who.userId)
    }
    expect(refs.map((r) => r.ref)).toContain(await refFor(w.maya))
    const base = { maya: await unreadCount(db, w.maya.userId), olive: await unreadCount(db, w.olive.userId), dana: await unreadCount(db, w.dana.userId) }
    await as(w.sam)('messages.send', { threadId: w.threadId, body: 'Maya, Dana: courts moved', mentions: [await refFor(w.maya), await refFor(w.dana)] })
    expect((await rowsFor(w.maya.userId)).map((r) => r.push_status)).toEqual(['pending'])
    expect((await rowsFor(w.olive.userId)).map((r) => r.push_status)).toEqual(['skipped'])
    expect((await rowsFor(w.dana.userId)).map((r) => r.push_status)).toEqual(['skipped'])
    expect(await unreadCount(db, w.maya.userId)).toBe(base.maya + 1)
    expect(await unreadCount(db, w.olive.userId)).toBe(base.olive)
    expect(await unreadCount(db, w.dana.userId)).toBe(base.dana)
  })

  it('sends one notification to a mentioned member on All and keeps email and SMS handling', async () => {
    const w = await world()
    const { mentionRef } = await import('@/server/modules/messaging/mentions')
    await as(w.sam)('messages.send', { threadId: w.threadId, body: 'Maya, hi', mentions: [mentionRef(w.threadId, w.sam.userId, w.maya.userId)] })
    expect(await rowsFor(w.maya.userId)).toEqual([{ kind: 'message.new', email_status: 'pending', push_status: 'pending' }])
  })

  it('lets active timed or Always Mute win over a mention, with fake delivery proving no alert', async () => {
    const w = await world()
    const { mentionRef } = await import('@/server/modules/messaging/mentions')
    const email = vi.spyOn(channels, 'sendEmail').mockResolvedValue()
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const push = vi.spyOn(channels, 'sendPush').mockResolvedValue('sent')
    await db.query(`UPDATE users SET email = $2, phone = '+14155550177', phone_verified_at = now(), notify_email = true, notify_sms = true, notify_push = true WHERE id = $1`, [w.maya.userId, 'maya@example.com'])
    await db.query(`INSERT INTO devices (id, user_id, platform, token, environment) VALUES ('dev_m', $1, 'ios', $2, 'sandbox')`, [w.maya.userId, 'a'.repeat(64)])
    while (await deliverPending(db)) { /* drain booking mail */ }
    email.mockClear(); sms.mockClear(); push.mockClear()
    await as(w.maya)('messages.notify', { threadId: w.threadId, mute: '1h' })
    const mention = [mentionRef(w.threadId, w.sam.userId, w.maya.userId)]
    await as(w.sam)('messages.send', { threadId: w.threadId, body: 'During the mute', mentions: mention })
    await deliverPending(db)
    expect(await rowsFor(w.maya.userId)).toEqual([])
    expect(email.mock.calls.filter((c) => c[0].to === 'maya@example.com')).toEqual([])
    expect(sms.mock.calls.filter((c) => c[0] === '+14155550177')).toEqual([])
    expect(push.mock.calls.filter((c) => c[0].token === 'a'.repeat(64))).toEqual([])
    expect(await unreadCount(db, w.maya.userId)).toBe(0)
    await db.query(`UPDATE conversation_members SET mute_until = now() - interval '1 minute' WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.maya.userId])
    await as(w.sam)('messages.send', { threadId: w.threadId, body: 'After the mute', mentions: mention })
    await deliverPending(db)
    expect(push.mock.calls.filter((c) => c[0].token === 'a'.repeat(64))).toHaveLength(1)
  })
})


describe('deleted messages and mentions', () => {
  it('drops the mention, and the badge it caused, when the message is deleted', async () => {
    const w = await world()
    const { mentionRef } = await import('@/server/modules/messaging/mentions')
    await as(w.olive)('messages.notify', { threadId: w.threadId, tier: 'mentions' })
    await as(w.sam)('messages.send', { threadId: w.threadId, body: 'Olive, you there?', mentions: [mentionRef(w.threadId, w.sam.userId, w.olive.userId)] })
    expect(await unreadCount(db, w.olive.userId)).toBe(1)
    await db.query(`DELETE FROM messages WHERE conversation_id = $1 AND body = 'Olive, you there?'`, [w.threadId])
    expect(await mentionRows()).toEqual([])
    expect(await unreadCount(db, w.olive.userId)).toBe(0)
  })
})
