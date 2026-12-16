import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { afterEach, vi } from 'vitest'
import * as channels from '@/server/modules/notifications/channels'
import { deliverPending } from '@/server/modules/notifications/dispatcher'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { unreadCount } from '@/server/modules/messaging/messages'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, olive, rae] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn'), makeUser('Rae Outsider')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam, olive]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  const send = async (who: Actor, body: string) => {
    await as(who)('messages.send', { threadId, body })
    return (await db.query<{ id: string }>(`SELECT id FROM messages WHERE conversation_id = $1 AND body = $2 ORDER BY created_at DESC LIMIT 1`, [threadId, body]))[0].id
  }
  return { coach, maya, sam, olive, rae, threadId, send, series }
}

const notified = (userId: string) => db.query<{ kind: string; body: string }>(`SELECT kind, body FROM notifications WHERE user_id = $1 AND kind IN ('message.broadcast', 'message.new') ORDER BY created_at`, [userId])
const pins = async (who: Actor, threadId: string) => (await as(who)('messages.groupDetails', { threadId })).pins.items

describe('messages.announce', () => {
  it('posts one message, pins it at the top and notifies the members who have not muted the group, in one step', async () => {
    const w = await world()
    await as(w.sam)('messages.mute', { threadId: w.threadId, muted: true })
    const r = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Bring a water bottle.' })
    expect(r).toMatchObject({ unchanged: false, pinId: expect.any(String), announcementId: expect.any(String), messageId: expect.any(String) })
    expect(r.pins.items).toHaveLength(1)
    expect(r.pins.items[0]).toMatchObject({ kind: 'announcement', label: 'Announcement', text: 'Bring a water bottle.', author: { coach: true } })
    const sent = await db.query<{ body: string; kind: string }>(`SELECT body, kind FROM messages WHERE conversation_id = $1`, [w.threadId])
    expect(sent).toEqual([{ body: 'Bring a water bottle.', kind: 'text' }])
    for (const who of [w.maya, w.olive]) expect(await notified(who.userId)).toEqual([{ kind: 'message.broadcast', body: 'Bring a water bottle.' }])
    expect(await notified(w.sam.userId)).toEqual([])
    const sam = await as(w.sam)('messages.groupDetails', { threadId: w.threadId })
    expect(sam.announcements.items.map((a) => [a.text, a.pinned])).toEqual([['Bring a water bottle.', true]])
    expect(sam.pins.items.map((p) => p.text)).toEqual(['Bring a water bottle.'])
    expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND link = $2`, [w.sam.userId, `/messages/${w.threadId}`])).toEqual([])
    expect(await notified(w.coach.userId)).toEqual([])
    const maya = await as(w.maya)('messages.groupDetails', { threadId: w.threadId })
    expect(maya.announcements.items.map((a) => [a.text, a.pinned])).toEqual([['Bring a water bottle.', true]])
    expect(maya.pins.items.map((p) => p.text)).toEqual(['Bring a water bottle.'])
  })

  it('is coach-only, group-only and not for outsiders, and refuses an empty message before anything is written', async () => {
    const w = await world()
    for (const who of [w.maya, w.sam]) await expect(as(who)('messages.announce', { threadId: w.threadId, body: 'x' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(w.rae)('messages.announce', { threadId: w.threadId, body: 'x' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(w.coach)('messages.announce', { threadId: w.threadId, body: '   ' })).rejects.toMatchObject({ code: 'bad_request' })
    expect(await db.query(`SELECT 1 FROM messages WHERE conversation_id = $1`, [w.threadId])).toEqual([])
    expect(await db.query(`SELECT 1 FROM chat_group_announcements`)).toEqual([])
    expect(await db.query(`SELECT 1 FROM chat_group_pins`)).toEqual([])
    expect(await db.query(`SELECT 1 FROM notifications WHERE kind = 'message.broadcast'`)).toEqual([])
  })

  it('does not notify a member who left or one the coach blocked', async () => {
    const w = await world()
    await db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.olive.userId])
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Hello.' })
    expect(await notified(w.olive.userId)).toEqual([])
    expect(await notified(w.sam.userId)).toEqual([])
    expect(await notified(w.maya.userId)).toHaveLength(1)
  })
})

describe('messages.pin and messages.unpin', () => {
  it('pins any text message, newest pin first, with no notification, and unpins by pin id', async () => {
    const w = await world()
    const mine = await w.send(w.coach, 'Courts 3–4 this week.')
    const theirs = await w.send(w.maya, 'Can I bring my sister?')
    const before = (await notified(w.sam.userId)).length
    const a = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: mine })
    const b = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: theirs })
    expect(a).toMatchObject({ unchanged: false, announcementId: null })
    expect(b.pins.items.map((p) => [p.kind, p.text, p.label])).toEqual([['message', 'Can I bring my sister?', 'Pinned message'], ['message', 'Courts 3–4 this week.', 'Pinned message']])
    expect((await notified(w.sam.userId)).length).toBe(before)
    const gone = await as(w.coach)('messages.unpin', { threadId: w.threadId, pinId: b.pinId! })
    expect(gone).toMatchObject({ unchanged: false })
    expect(gone.pins.items.map((p) => p.text)).toEqual(['Courts 3–4 this week.'])
    expect(await as(w.coach)('messages.unpin', { threadId: w.threadId, pinId: b.pinId! })).toMatchObject({ unchanged: true })
  })

  it('pinning an already-pinned message, or an announcement’s own message, changes nothing and never duplicates', async () => {
    const w = await world()
    const id = await w.send(w.coach, 'Hello team.')
    const first = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: id })
    const again = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: id })
    expect(again).toMatchObject({ unchanged: true, pinId: first.pinId })
    expect(again.pins.items).toHaveLength(1)
    const ann = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Rain plan: indoor courts.' })
    const repeat = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: ann.messageId! })
    expect(repeat).toMatchObject({ unchanged: true, pinId: ann.pinId, announcementId: ann.announcementId })
    expect(repeat.pins.items.map((p) => p.kind)).toEqual(['announcement', 'message'])
    expect(await db.query(`SELECT 1 FROM chat_group_pins`)).toHaveLength(2)
  })

  it('is coach-only and refuses an unknown, foreign or non-text message', async () => {
    const w = await world()
    const id = await w.send(w.maya, 'Hi.')
    for (const who of [w.maya, w.sam]) await expect(as(who)('messages.pin', { threadId: w.threadId, messageId: id })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(w.rae)('messages.pin', { threadId: w.threadId, messageId: id })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(w.coach)('messages.pin', { threadId: w.threadId, messageId: 'msg_missing' })).rejects.toMatchObject({ code: 'not_found' })
    await db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, kind, system_kind) VALUES ('msg_sys', $1, NULL, 'joined', 'system', 'joined')`, [w.threadId])
    await expect(as(w.coach)('messages.pin', { threadId: w.threadId, messageId: 'msg_sys' })).rejects.toMatchObject({ code: 'not_found' })
    for (const who of [w.maya, w.sam]) await expect(as(who)('messages.unpin', { threadId: w.threadId, pinId: 'x' })).rejects.toMatchObject({ code: 'forbidden' })
    expect(await db.query(`SELECT 1 FROM chat_group_pins`)).toEqual([])
  })

  it('shows members the pins but only the coach the actions, and a later reader sees what was pinned', async () => {
    const w = await world()
    const id = await w.send(w.maya, 'Question about gate B.')
    expect((await as(w.coach)('messages.groupDetails', { threadId: w.threadId })).can).toMatchObject({ announce: true, pin: true })
    expect((await as(w.maya)('messages.groupDetails', { threadId: w.threadId })).can).toMatchObject({ announce: false, pin: false })
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: id })
    expect((await pins(w.sam, w.threadId)).map((p) => p.text)).toEqual(['Question about gate B.'])
    expect((await pins(w.sam, w.threadId))[0].jump).toEqual({ messageId: id })
  })
})

describe('an ended group', () => {
  it('stays readable but refuses announce, pin and unpin, and shows the coach no actions', async () => {
    const w = await world()
    const id = await w.send(w.maya, 'Last one.')
    const pinned = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: id })
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE offering_id = $1`, [w.series.offering.id])
    await db.query(`UPDATE clients SET status = 'active'`)
    const d = await as(w.coach)('messages.groupDetails', { threadId: w.threadId })
    expect(d).toMatchObject({ ended: true, can: { announce: false, pin: false } })
    expect(d.pins.items).toHaveLength(1)
    await expect(as(w.coach)('messages.announce', { threadId: w.threadId, body: 'x' })).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'group_ended' } })
    await expect(as(w.coach)('messages.pin', { threadId: w.threadId, messageId: id })).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'group_ended' } })
    await expect(as(w.coach)('messages.unpin', { threadId: w.threadId, pinId: pinned.pinId! })).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'group_ended' } })
    expect(await db.query(`SELECT 1 FROM chat_group_pins`)).toHaveLength(1)
  })
})

describe('mute and read state', () => {
  it('leaves a muted member silent in every channel and changes nobody’s read state but the sender’s, like an ordinary send', async () => {
    const w = await world()
    await as(w.sam)('messages.mute', { threadId: w.threadId, muted: true })
    const readOf = async () => Object.fromEntries((await db.query<{ userId: string; at: Date | null }>(`SELECT user_id AS "userId", last_read_at AS at FROM conversation_members WHERE conversation_id = $1`, [w.threadId])).map((r) => [r.userId, r.at?.toISOString() ?? null]))
    const before = await readOf()
    await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Heads up.' })
    const after = await readOf()
    for (const who of [w.maya, w.sam, w.olive]) expect(after[who.userId]).toBe(before[who.userId])
    expect(after[w.coach.userId]).not.toBe(before[w.coach.userId])
    expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND link = $2`, [w.sam.userId, `/messages/${w.threadId}`])).toEqual([])
    const unreadSam = await as(w.sam)('messages.threads', {})
    expect(JSON.stringify(unreadSam)).toContain('Clinic')
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: await w.send(w.coach, 'Pin me.') })
    expect(await db.query(`SELECT 1 FROM notifications WHERE kind = 'message.broadcast' AND user_id = $1`, [w.maya.userId])).toHaveLength(1)
  })
})

describe('Chat badge', () => {
  it('counts an announcement for an unmuted member, never for a muted one, and Pin or Unpin change nobody’s count', async () => {
    const w = await world()
    await as(w.sam)('messages.mute', { threadId: w.threadId, muted: true })
    const counts = async () => ({ maya: await unreadCount(db, w.maya.userId), sam: await unreadCount(db, w.sam.userId), coach: await unreadCount(db, w.coach.userId) })
    const before = await counts()
    const a = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Badge test.' })
    const after = await counts()
    expect(after.maya).toBe(before.maya + 1)
    expect(after.sam).toBe(before.sam)
    expect(after.coach).toBe(before.coach)
    const pin = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: await w.send(w.coach, 'Another.') })
    const afterSend = await counts()
    await as(w.coach)('messages.unpin', { threadId: w.threadId, pinId: pin.pinId! })
    expect(await counts()).toEqual(afterSend)
    await as(w.sam)('messages.mute', { threadId: w.threadId, muted: false })
    expect(await unreadCount(db, w.sam.userId)).toBeGreaterThanOrEqual(2)
    expect(a.announcementId).toBeTruthy()
  })
})

describe('retention when an account is deleted', () => {
  async function wipe(w: Awaited<ReturnType<typeof world>>, who: Actor) {
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = $1`, [who.userId])
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE offering_id = $1`, [w.series.offering.id])
    await as(who)('account.delete', { confirm: 'DELETE' })
  }

  it('keeps a deleted member’s pinned message and shows it as Deleted account with no photo, profile or coach flag', async () => {
    const w = await world()
    const id = await w.send(w.olive, 'Olive question')
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: id })
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = $1`, [w.olive.userId])
    await as(w.olive)('account.delete', { confirm: 'DELETE' })
    expect(await db.query(`SELECT 1 FROM chat_group_pins`)).toHaveLength(1)
    const pin = (await as(w.maya)('messages.groupDetails', { threadId: w.threadId })).pins.items[0]
    expect(pin).toMatchObject({ text: 'Olive question', author: { label: 'Deleted account', photoUrl: null, coach: false, shownAs: 'alias' }, jump: { messageId: id } })
    expect(JSON.stringify(pin)).not.toMatch(/Olive Quinn|Deleted user/)
  })

  it('keeps a deleted coach’s announcement and its pin, visible to entitled readers as Deleted account', async () => {
    const w = await world()
    await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Rain plan: indoor courts.' })
    const messages = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages`))[0].n
    await wipe(w, w.coach)
    expect(await db.query(`SELECT 1 FROM chat_group_announcements`)).toHaveLength(1)
    expect(await db.query(`SELECT 1 FROM chat_group_pins`)).toHaveLength(1)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages`))[0].n).toBe(messages)
    const d = await as(w.maya)('messages.groupDetails', { threadId: w.threadId })
    const expected = { text: 'Rain plan: indoor courts.', author: { label: 'Deleted account', photoUrl: null, coach: false, shownAs: 'alias' } }
    expect(d.pins.items[0]).toMatchObject(expected)
    expect(d.announcements.items[0]).toMatchObject({ ...expected, pinned: true })
    expect(JSON.stringify(d.pins.items) + JSON.stringify(d.announcements.items)).not.toMatch(/Alex Rivera|Deleted user/)
    const outsider = await as(w.rae)('messages.groupDetails', { threadId: w.threadId }).catch((e) => e)
    expect(outsider.code).toBe('not_found')
  })
})

describe('Announce delivery policy: push only', () => {
  async function reachable(w: Awaited<ReturnType<typeof world>>) {
    for (const who of [w.maya, w.sam, w.olive]) {
      await db.query(`UPDATE users SET email = $2, phone = $3, phone_verified_at = now(), notify_email = true, notify_sms = true, notify_push = true WHERE id = $1`, [who.userId, `${who.userId}@example.com`, `+1415555${String(1000 + [w.maya, w.sam, w.olive].indexOf(who))}`])
      await db.query(`INSERT INTO devices (id, user_id, platform, token, environment) VALUES ($1, $2, 'ios', $3, 'sandbox')`, [`dev_${who.userId}`, who.userId, who.userId.replace(/[^0-9a-f]/g, '').padEnd(64, 'a')])
    }
  }

  it('sends the announcement as push to eligible members and never as email or SMS, while an ordinary host broadcast keeps its channels', async () => {
    const w = await world()
    await reachable(w)
    const email = vi.spyOn(channels, 'sendEmail').mockResolvedValue()
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const push = vi.spyOn(channels, 'sendPush').mockResolvedValue('sent')
    await as(w.sam)('messages.mute', { threadId: w.threadId, muted: true })
    while (await deliverPending(db)) { /* drain what booking set up */ }
    email.mockClear(); sms.mockClear(); push.mockClear()
    await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Rain plan: indoor courts.' })
    await deliverPending(db)
    expect(email).not.toHaveBeenCalled()
    expect(sms).not.toHaveBeenCalled()
    const pushed = push.mock.calls.map((c) => c[0].link)
    expect(pushed.length).toBe(2)
    expect(new Set(pushed)).toEqual(new Set([`/messages/${w.threadId}`]))
    const rows = await db.query<{ user_id: string; email_status: string; sms_status: string; push_status: string }>(`SELECT user_id, email_status, sms_status, push_status FROM notifications WHERE kind = 'message.broadcast' ORDER BY user_id`)
    expect(rows).toHaveLength(2)
    for (const r of rows) expect(r).toMatchObject({ email_status: 'skipped', sms_status: 'skipped', push_status: 'sent' })
    expect(rows.map((r) => r.user_id)).not.toContain(w.sam.userId)

    await as(w.coach)('messages.setMode', { threadId: w.threadId, mode: 'announcement' })
    email.mockClear(); sms.mockClear()
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'Ordinary host broadcast.' })
    await deliverPending(db)
    expect(email).toHaveBeenCalled()
    expect(sms).toHaveBeenCalled()
  })

  it('keeps Pin and Unpin silent in every channel and keeps a muted entitled member free of alerts while they can still read it', async () => {
    const w = await world()
    await reachable(w)
    const email = vi.spyOn(channels, 'sendEmail').mockResolvedValue()
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const push = vi.spyOn(channels, 'sendPush').mockResolvedValue('sent')
    await as(w.sam)('messages.mute', { threadId: w.threadId, muted: true })
    const id = await w.send(w.maya, 'Question.')
    await deliverPending(db)
    const quiet = { email: email.mock.calls.length, sms: sms.mock.calls.length, push: push.mock.calls.length }
    const pin = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: id })
    await as(w.coach)('messages.unpin', { threadId: w.threadId, pinId: pin.pinId! })
    await deliverPending(db)
    expect({ email: email.mock.calls.length, sms: sms.mock.calls.length, push: push.mock.calls.length }).toEqual(quiet)
    const before = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1`, [w.sam.userId]))[0].n
    await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Muted members read this.' })
    await deliverPending(db)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1`, [w.sam.userId]))[0].n).toBe(before)
    const sam = await as(w.sam)('messages.groupDetails', { threadId: w.threadId })
    expect(sam.announcements.items.map((a) => a.text)).toEqual(['Muted members read this.'])
    expect(sam.pins.items.map((p) => p.text)).toEqual(['Muted members read this.'])
  })
})

describe('Announce with timed mute and notification tiers (N1)', () => {
  const pushed = async (userId: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'message.broadcast'`, [userId]))[0].n
  const tierRow = (userId: string, threadId: string) => db.query<{ notify_tier: string; muted_at: Date | null; mute_until: Date | null }>(`SELECT notify_tier, muted_at, mute_until FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [threadId, userId]).then((r) => r[0])
  const lastRead = (userId: string, threadId: string) => db.query<{ at: Date | null; unread: boolean }>(`SELECT last_read_at AS at, marked_unread AS unread FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [threadId, userId]).then((r) => r[0])

  it('qualifies for every tier, as push and a Chat badge count, without ordinary mention tags or any read-state change', async () => {
    const w = await world()
    for (const [who, tier] of [[w.maya, 'all'], [w.sam, 'mentions'], [w.olive, 'updates']] as const) await as(who)('messages.notify', { threadId: w.threadId, tier })
    expect((await tierRow(w.sam.userId, w.threadId)).notify_tier).toBe('mentions')
    const before = { maya: await lastRead(w.maya.userId, w.threadId), sam: await lastRead(w.sam.userId, w.threadId), olive: await lastRead(w.olive.userId, w.threadId) }
    const counts = { maya: await unreadCount(db, w.maya.userId), sam: await unreadCount(db, w.sam.userId), olive: await unreadCount(db, w.olive.userId) }
    await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Everyone, courts moved.' })
    for (const who of [w.maya, w.sam, w.olive]) expect(await pushed(who.userId)).toBe(1)
    expect(await unreadCount(db, w.maya.userId)).toBe(counts.maya + 1)
    expect(await unreadCount(db, w.sam.userId)).toBe(counts.sam + 1)
    expect(await unreadCount(db, w.olive.userId)).toBe(counts.olive + 1)
    expect({ maya: await lastRead(w.maya.userId, w.threadId), sam: await lastRead(w.sam.userId, w.threadId), olive: await lastRead(w.olive.userId, w.threadId) }).toEqual(before)
    const stored = await db.query<{ body: string }>(`SELECT body FROM messages WHERE conversation_id = $1`, [w.threadId])
    expect(stored).toEqual([{ body: 'Everyone, courts moved.' }])
    expect(stored[0].body).not.toMatch(/@/)
    for (const who of [w.maya, w.sam, w.olive]) expect((await tierRow(who.userId, w.threadId)).muted_at).toBeNull()
  })

  it('lets an active timed mute win, and delivers again the moment it expires', async () => {
    const w = await world()
    await as(w.maya)('messages.notify', { threadId: w.threadId, mute: '1h' })
    const during = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'While timed-muted.' })
    expect(await pushed(w.maya.userId)).toBe(0)
    expect(await unreadCount(db, w.maya.userId)).toBe(0)
    const read = await as(w.maya)('messages.groupDetails', { threadId: w.threadId })
    expect(read.announcements.items.map((a) => a.text)).toEqual(['While timed-muted.'])
    expect(read.pins.items[0].jump).toEqual({ messageId: during.messageId })
    await db.query(`UPDATE conversation_members SET mute_until = now() - interval '1 minute' WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.maya.userId])
    expect((await as(w.maya)('messages.threads', {})).find((t) => t.id === w.threadId)).toMatchObject({ muted: false, notifyTier: 'all', muteUntil: null })
    await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'After expiry.' })
    expect(await pushed(w.maya.userId)).toBe(1)
    expect(await unreadCount(db, w.maya.userId)).toBeGreaterThanOrEqual(1)
  })

  it('lets Always Mute win over any tier, and unmuting returns to All', async () => {
    const w = await world()
    await as(w.sam)('messages.notify', { threadId: w.threadId, tier: 'updates' })
    await as(w.sam)('messages.notify', { threadId: w.threadId, mute: 'always' })
    expect(await tierRow(w.sam.userId, w.threadId)).toMatchObject({ notify_tier: 'all', mute_until: null })
    await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Muted always.' })
    expect(await pushed(w.sam.userId)).toBe(0)
    expect(await unreadCount(db, w.sam.userId)).toBe(0)
    expect((await as(w.sam)('messages.groupDetails', { threadId: w.threadId })).announcements.items).toHaveLength(1)
    await as(w.sam)('messages.mute', { threadId: w.threadId, muted: false })
    await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Back on.' })
    expect(await pushed(w.sam.userId)).toBe(1)
  })

  it('leaves ordinary sends exactly as before: a tier does not change who an ordinary message notifies, and Pin and Unpin stay silent', async () => {
    const w = await world()
    await as(w.maya)('messages.notify', { threadId: w.threadId, tier: 'mentions' })
    const ordinary = async (userId: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'message.new'`, [userId]))[0].n
    const before = await ordinary(w.maya.userId)
    const id = await w.send(w.sam, 'Plain message.')
    expect(await ordinary(w.maya.userId)).toBe(before + 1)
    const pin = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: id })
    await as(w.coach)('messages.unpin', { threadId: w.threadId, pinId: pin.pinId! })
    expect(await ordinary(w.maya.userId)).toBe(before + 1)
    expect(await pushed(w.maya.userId)).toBe(0)
  })
})
