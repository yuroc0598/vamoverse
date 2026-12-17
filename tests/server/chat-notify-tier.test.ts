import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { unreadCount } from '@/server/modules/messaging/messages'
import { postUpdate } from '@/server/modules/messaging/updates'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, notificationsFor } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 6 })
  const maya = await makeUser('Maya Lopez')
  const nia = await makeUser('Nia Okafor')
  await as(maya)('bookings.create', { sessionId })
  await as(nia)('bookings.create', { sessionId })
  const threadId = (await as(coach)('messages.start', { offeringId: offering.id })).threadId
  const direct = (await as(coach)('messages.start', { playerId: maya.playerId })).threadId
  return { coach, maya, nia, threadId, direct }
}

const pushes = async (userId: string) => (await notificationsFor(userId)).filter((k) => k === 'message.new' || k === 'message.broadcast').length
const row = async (who: Parameters<typeof as>[0], threadId: string) => (await as(who)('messages.threads', {})).find((t) => t.id === threadId)!
const member = async (userId: string, threadId: string) =>
  (await db.query<{ notify_tier: string; muted_at: Date | null; mute_until: Date | null }>(`SELECT notify_tier, muted_at, mute_until FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [threadId, userId]))[0]
const secondsUntil = async (userId: string, threadId: string) =>
  Number((await db.query<{ s: string }>(`SELECT extract(epoch FROM (mute_until - now())) AS s FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [threadId, userId]))[0].s)

describe('the additive preference and the server-timed mute', () => {
  it('a legacy indefinite mute is still Always: muted, mute tier, no push row, not in the Chat badge, and unmuting returns to All', async () => {
    const { coach, maya, threadId } = await world()
    await db.query(`UPDATE conversation_members SET muted_at = now() - interval '40 days' WHERE conversation_id = $1 AND user_id = $2`, [threadId, maya.userId])
    await as(coach)('messages.send', { threadId, body: 'While muted' })
    expect(await pushes(maya.userId)).toBe(0)
    expect(await unreadCount(db, maya.userId)).toBe(0)
    expect(await row(maya, threadId)).toMatchObject({ muted: true, notifyTier: 'mute', muteUntil: null, swipeLeft: 'delete' })
    await as(maya)('messages.mute', { threadId, muted: false })
    expect(await row(maya, threadId)).toMatchObject({ muted: false, notifyTier: 'all', muteUntil: null, swipeLeft: 'delete' })
    expect(await member(maya.userId, threadId)).toMatchObject({ notify_tier: 'all', muted_at: null, mute_until: null })
    await as(coach)('messages.send', { threadId, body: 'After' })
    expect(await pushes(maya.userId)).toBe(1)
  })

  it('the legacy mute command is byte-compatible: it returns { muted }, mutes indefinitely and clears any timed mute', async () => {
    const { maya, threadId } = await world()
    expect(await as(maya)('messages.mute', { threadId, muted: true })).toEqual({ muted: true })
    expect(await member(maya.userId, threadId)).toMatchObject({ notify_tier: 'all', mute_until: null })
    expect((await member(maya.userId, threadId)).muted_at).not.toBeNull()
    await as(maya)('messages.notify', { threadId, mute: '1h' })
    expect(await as(maya)('messages.mute', { threadId, muted: true })).toEqual({ muted: true })
    expect(await member(maya.userId, threadId)).toMatchObject({ mute_until: null })
    expect(await as(maya)('messages.mute', { threadId, muted: false })).toEqual({ muted: false })
    expect(await member(maya.userId, threadId)).toMatchObject({ muted_at: null, mute_until: null })
  })

  it.each([['1h', 3600], ['8h', 28800], ['1w', 604800]] as const)('mute %s lasts exactly that long on the database clock, with no client time involved', async (mute, seconds) => {
    const { maya, threadId } = await world()
    const done = await as(maya)('messages.notify', { threadId, mute })
    expect(done).toMatchObject({ notifyTier: 'mute', muted: true })
    expect(done.muteUntil).toBeInstanceOf(Date)
    const left = await secondsUntil(maya.userId, threadId)
    expect(left).toBeGreaterThan(seconds - 30)
    expect(left).toBeLessThanOrEqual(seconds)
    expect(await member(maya.userId, threadId)).toMatchObject({ muted_at: null, notify_tier: 'all' })
  })

  it('a timed mute behaves exactly like Always while it lasts, then returns silently to All with unread messages counting again and no row created at expiry', async () => {
    const { coach, maya, nia, threadId } = await world()
    await as(maya)('messages.notify', { threadId, mute: '1h' })
    await as(coach)('messages.send', { threadId, body: 'First during the mute' })
    await as(coach)('messages.send', { threadId, body: 'Second during the mute' })
    expect(await pushes(maya.userId)).toBe(0)
    expect(await unreadCount(db, maya.userId)).toBe(0)
    expect(await pushes(nia.userId)).toBe(2)
    expect(await row(maya, threadId)).toMatchObject({ muted: true, notifyTier: 'mute', swipeLeft: 'delete' })
    const before = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n
    await db.query(`UPDATE conversation_members SET mute_until = now() - interval '1 second' WHERE conversation_id = $1 AND user_id = $2`, [threadId, maya.userId])
    expect(await row(maya, threadId)).toMatchObject({ muted: false, notifyTier: 'all', muteUntil: null, swipeLeft: 'delete' })
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n).toBe(before)
    expect(await unreadCount(db, maya.userId)).toBe(2)
    await as(coach)('messages.send', { threadId, body: 'After the mute' })
    expect(await pushes(maya.userId)).toBe(1)
  })

  it('picking a tier ends a mute, and muting resets the tier to All, so expiry and Unmute never restore the earlier tier', async () => {
    const { maya, threadId } = await world()
    await as(maya)('messages.notify', { threadId, tier: 'updates' })
    expect(await row(maya, threadId)).toMatchObject({ notifyTier: 'updates', muted: false })
    await as(maya)('messages.notify', { threadId, mute: '8h' })
    expect(await member(maya.userId, threadId)).toMatchObject({ notify_tier: 'all' })
    await db.query(`UPDATE conversation_members SET mute_until = now() - interval '1 minute' WHERE conversation_id = $1 AND user_id = $2`, [threadId, maya.userId])
    expect(await row(maya, threadId)).toMatchObject({ notifyTier: 'all', muted: false })
    await as(maya)('messages.notify', { threadId, tier: 'mentions' })
    await as(maya)('messages.notify', { threadId, mute: 'always' })
    expect(await row(maya, threadId)).toMatchObject({ notifyTier: 'mute', muted: true, muteUntil: null })
    await as(maya)('messages.mute', { threadId, muted: false })
    expect(await row(maya, threadId)).toMatchObject({ notifyTier: 'all', muted: false })
    await as(maya)('messages.notify', { threadId, mute: '1w' })
    await as(maya)('messages.notify', { threadId, tier: 'all' })
    expect(await member(maya.userId, threadId)).toMatchObject({ notify_tier: 'all', muted_at: null, mute_until: null })
  })

  it('the database refuses a row that is both muted forever and timed, or muted on a non-All tier', async () => {
    const { maya, threadId } = await world()
    await expect(db.query(`UPDATE conversation_members SET muted_at = now(), mute_until = now() + interval '1 hour' WHERE conversation_id = $1 AND user_id = $2`, [threadId, maya.userId])).rejects.toThrow(/conversation_members_mute_shape_check/)
    await expect(db.query(`UPDATE conversation_members SET mute_until = now() + interval '1 hour', notify_tier = 'mentions' WHERE conversation_id = $1 AND user_id = $2`, [threadId, maya.userId])).rejects.toThrow(/conversation_members_mute_shape_check/)
    await expect(db.query(`UPDATE conversation_members SET notify_tier = 'everything' WHERE conversation_id = $1 AND user_id = $2`, [threadId, maya.userId])).rejects.toThrow(/notify_tier_check/)
  })

  const statusOf = async (userId: string) => (await db.query<{ email_status: string; sms_status: string; push_status: string }>(`SELECT email_status, sms_status, push_status FROM notifications WHERE user_id = $1 AND kind = 'message.new'`, [userId]))

  it('a plain send does not push or badge a member on Only @mentions or Updates only, keeps its email and SMS handling, and still counts for All', async () => {
    const { coach, maya, nia, threadId } = await world()
    await as(maya)('messages.notify', { threadId, tier: 'updates' })
    await as(nia)('messages.notify', { threadId, tier: 'mentions' })
    const before = { maya: await unreadCount(db, maya.userId), nia: await unreadCount(db, nia.userId) }
    await as(coach)('messages.send', { threadId, body: 'Hello everyone' })
    for (const who of [maya, nia]) expect(await statusOf(who.userId)).toEqual([{ email_status: 'pending', sms_status: 'pending', push_status: 'skipped' }])
    expect(await unreadCount(db, maya.userId)).toBe(before.maya)
    expect(await unreadCount(db, nia.userId)).toBe(before.nia)
    expect(await row(maya, threadId)).toMatchObject({ notifyTier: 'updates', unread: 0, muted: false })
    expect(await row(nia, threadId)).toMatchObject({ notifyTier: 'mentions', unread: 0, muted: false })
    await as(maya)('messages.notify', { threadId, tier: 'all' })
    await as(coach)('messages.send', { threadId, body: 'Second' })
    expect((await statusOf(maya.userId)).map((r) => r.push_status).sort()).toEqual(['pending', 'skipped'])
    expect(await unreadCount(db, maya.userId)).toBeGreaterThanOrEqual(1)
  })

  it('Updates only counts a typed update and nothing else, even a plain send from a host; Only @mentions counts neither until a structured mention exists', async () => {
    const { coach, maya, nia, threadId } = await world()
    const group = threadId
    await as(maya)('messages.notify', { threadId: group, tier: 'updates' })
    await as(nia)('messages.notify', { threadId: group, tier: 'mentions' })
    await as(coach)('messages.send', { threadId: group, body: 'Plain from the coach' })
    expect(await unreadCount(db, maya.userId)).toBe(0)
    await postUpdate(db, { kind: 'lesson_moved', eventKey: 'lesson_moved:ses_1:t1', actor: 'coach', target: { conversationId: group }, recipients: 'all',
      params: { coach: 'Alex', title: 'Clinic', day: 'Wed', from: '3:30 PM', to: '4:30 PM' }, subject: { type: 'session', id: 'ses_1' } })
    expect(await unreadCount(db, maya.userId)).toBe(1)
    expect(await unreadCount(db, nia.userId)).toBe(0)
    expect(await row(maya, group)).toMatchObject({ unread: 1 })
    expect(await row(nia, group)).toMatchObject({ unread: 0 })
    const readState = (await db.query<{ at: Date | null }>(`SELECT last_read_at AS at FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [group, maya.userId]))[0].at
    expect(readState === null || readState instanceof Date).toBe(true)
  })

  it('1:1 behavior is unchanged: the preference is refused for a direct chat, the legacy mute still works there, and its rows stay on All', async () => {
    const { coach, maya, direct } = await world()
    await expect(as(maya)('messages.notify', { threadId: direct, tier: 'updates' })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(maya)('messages.notify', { threadId: direct, mute: '1h' })).rejects.toMatchObject({ code: 'bad_request' })
    expect(await member(maya.userId, direct)).toMatchObject({ notify_tier: 'all', mute_until: null, muted_at: null })
    await as(maya)('messages.mute', { threadId: direct, muted: true })
    await as(coach)('messages.send', { threadId: direct, body: 'Hi' })
    expect(await pushes(maya.userId)).toBe(0)
    await as(maya)('messages.mute', { threadId: direct, muted: false })
    await as(coach)('messages.send', { threadId: direct, body: 'Hi again' })
    expect(await pushes(maya.userId)).toBe(1)
  })

  it('only the member’s own row changes, a non-member is refused, and the input must name exactly one of tier or mute with known values', async () => {
    const { coach, maya, nia, threadId } = await world()
    const outsider = await makeUser('Olu Bello')
    await expect(as(outsider)('messages.notify', { threadId, mute: '1h' })).rejects.toMatchObject({ code: 'not_found' })
    await as(maya)('messages.notify', { threadId, mute: '1h' })
    expect(await member(nia.userId, threadId)).toMatchObject({ notify_tier: 'all', muted_at: null, mute_until: null })
    expect(await member(coach.userId, threadId)).toMatchObject({ notify_tier: 'all', muted_at: null, mute_until: null })
    await expect(as(maya)('messages.notify', { threadId })).rejects.toBeTruthy()
    await expect(as(maya)('messages.notify', { threadId, tier: 'all', mute: '1h' })).rejects.toBeTruthy()
    await expect(as(maya)('messages.notify', { threadId, mute: '2h' } as never)).rejects.toBeTruthy()
    await expect(as(maya)('messages.notify', { threadId, tier: 'everything' } as never)).rejects.toBeTruthy()
  })

  it('email and SMS rows of a recipient who is not muted are identical whatever other members chose (the existing ten-minute email collapse is the only difference between two rows), and the coach announcement keeps its row for everyone not muted', async () => {
    const { coach, maya, nia, threadId } = await world()
    await as(coach)('messages.send', { threadId, body: 'Baseline' })
    const shape = async (userId: string) => JSON.stringify(await db.query(`SELECT kind, email_status, sms_status, push_status, link FROM notifications WHERE user_id = $1 AND kind LIKE 'message.%' ORDER BY created_at, id`, [userId]))
    const baseline = await shape(nia.userId)
    await as(maya)('messages.notify', { threadId, mute: '1w' })
    await as(coach)('messages.send', { threadId, body: 'Second' })
    const afterTwo = JSON.parse(await shape(nia.userId)) as { kind: string; email_status: string; sms_status: string; push_status: string }[]
    expect(afterTwo).toHaveLength(2)
    expect(afterTwo[0]).toEqual(JSON.parse(baseline)[0])
    expect(afterTwo[1]).toEqual({ ...afterTwo[0], email_status: 'skipped' })
    await as(coach)('messages.setMode', { threadId, mode: 'announcement' })
    await as(coach)('messages.send', { threadId, body: 'Announcement text' })
    expect(await notificationsFor(nia.userId)).toContain('message.broadcast')
    expect(await notificationsFor(maya.userId)).not.toContain('message.broadcast')
  })

  it('listing threads and members does not write, and the three payloads agree on the effective setting', async () => {
    const { maya, threadId } = await world()
    await as(maya)('messages.notify', { threadId, mute: '8h' })
    const snapshot = async () => JSON.stringify(await db.query(`SELECT * FROM conversation_members ORDER BY conversation_id, user_id`))
    const before = await snapshot()
    const list = await row(maya, threadId)
    const members = await as(maya)('messages.members', { threadId })
    expect(await snapshot()).toBe(before)
    const read = await as(maya)('messages.read', { threadId })
    for (const view of [list, read.thread, members]) expect(view).toMatchObject({ muted: true, notifyTier: 'mute' })
    expect(list.muteUntil).toBeInstanceOf(Date)
    expect(String(read.thread.muteUntil)).toBe(String(list.muteUntil))
    expect(String(members.muteUntil)).toBe(String(list.muteUntil))
  })
})

describe('the chosen mute duration is returned on every read', () => {
  it('returns 1h, 8h, 1w or always while a mute is active, and null after expiry, unmute or a tier choice', async () => {
    const { maya, threadId } = await world()
    for (const mute of ['1h', '8h', '1w', 'always'] as const) {
      const done = await as(maya)('messages.notify', { threadId, mute })
      expect(done.muteChoice).toBe(mute)
      expect(await row(maya, threadId)).toMatchObject({ muteChoice: mute, muted: true })
      expect((await as(maya)('messages.members', { threadId })).muteChoice).toBe(mute)
      expect((await as(maya)('messages.read', { threadId })).thread.muteChoice).toBe(mute)
    }
    await as(maya)('messages.notify', { threadId, mute: '8h' })
    await db.query(`UPDATE conversation_members SET mute_until = now() - interval '1 minute' WHERE conversation_id = $1 AND user_id = $2`, [threadId, maya.userId])
    expect(await row(maya, threadId)).toMatchObject({ muted: false, muteChoice: null, muteUntil: null })
    await as(maya)('messages.notify', { threadId, mute: '1w' })
    await as(maya)('messages.notify', { threadId, tier: 'updates' })
    expect(await row(maya, threadId)).toMatchObject({ muteChoice: null, notifyTier: 'updates' })
    await as(maya)('messages.notify', { threadId, mute: '1h' })
    expect(await as(maya)('messages.mute', { threadId, muted: true })).toEqual({ muted: true })
    expect(await row(maya, threadId)).toMatchObject({ muteChoice: 'always', muteUntil: null })
    await as(maya)('messages.mute', { threadId, muted: false })
    expect(await row(maya, threadId)).toMatchObject({ muteChoice: null, muted: false })
    await db.query(`UPDATE conversation_members SET muted_at = now() - interval '40 days' WHERE conversation_id = $1 AND user_id = $2`, [threadId, maya.userId])
    expect(await row(maya, threadId)).toMatchObject({ muteChoice: 'always' })
  })
})
