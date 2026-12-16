import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

const installMicrosecondClock = async () => {
  await db.query(`DROP TRIGGER IF EXISTS subms_t ON messages`)
  await db.query(`DROP FUNCTION IF EXISTS subms()`)
  await db.query(`DROP SEQUENCE IF EXISTS subms_seq`)
  await db.query(`CREATE SEQUENCE subms_seq`)
  await db.query(`CREATE FUNCTION subms() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN NEW.created_at := date_trunc('second', clock_timestamp()) + (123457 + nextval('subms_seq')) * interval '1 microsecond'; RETURN NEW; END $$`)
  await db.query(`CREATE TRIGGER subms_t BEFORE INSERT ON messages FOR EACH ROW EXECUTE FUNCTION subms()`)
}

const removeMicrosecondClock = async () => {
  await db.query(`DROP TRIGGER IF EXISTS subms_t ON messages`)
  await db.query(`DROP FUNCTION IF EXISTS subms()`)
  await db.query(`DROP SEQUENCE IF EXISTS subms_seq`)
}

beforeEach(async () => {
  await resetDb()
  await installMicrosecondClock()
})
afterEach(removeMicrosecondClock)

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
  return { coach, maya, sam, olive, rae, threadId, send }
}

const messageAt = async (id: string) => (await db.query<{ t: string; us: string; ms: number }>(
  `SELECT created_at::text AS t, to_char(created_at, 'US') AS us, floor(extract(epoch FROM created_at) * 1000)::bigint AS ms FROM messages WHERE id = $1`, [id]))[0]
const announcementAt = async (id: string) => (await db.query<{ t: string }>(`SELECT created_at::text AS t FROM chat_group_announcements WHERE id = $1`, [id]))[0].t
const pinAt = async (id: string) => (await db.query<{ t: string }>(`SELECT origin_at::text AS t FROM chat_group_pins WHERE id = $1`, [id]))[0].t
const subMillisecond = (us: string) => Number(us) % 1000 !== 0
const broadcasts = (userId: string) => db.query<{ kind: string; body: string; dedupe_key: string }>(
  `SELECT kind, body, dedupe_key FROM notifications WHERE user_id = $1 AND kind = 'message.broadcast' ORDER BY created_at, id`, [userId])
const notificationTotal = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n
const counts = async (threadId: string) => ({
  messages: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1`, [threadId]))[0].n,
  announcements: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_group_announcements WHERE conversation_id = $1`, [threadId]))[0].n,
  pins: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_group_pins WHERE conversation_id = $1`, [threadId]))[0].n,
})
const when = (value: unknown) => new Date(value as string | number | Date).getTime()

describe('announce and pin copy the message time exactly, to the microsecond', () => {
  it('announce stores the same microsecond time on the message, the announcement and its pin', async () => {
    const w = await world()
    const r = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Bring a water bottle.' })
    const message = await messageAt(r.messageId!)
    expect(subMillisecond(message.us)).toBe(true)
    expect(await announcementAt(r.announcementId!)).toBe(message.t)
    expect(await pinAt(r.pinId!)).toBe(message.t)
    expect(r.pins.items).toHaveLength(1)
    expect(r.pins.items[0]).toMatchObject({ kind: 'announcement', text: 'Bring a water bottle.' })
  })

  it('announce works on the natural database clock too', async () => {
    await removeMicrosecondClock()
    const w = await world()
    const r = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Natural clock.' })
    const message = await messageAt(r.messageId!)
    expect(await announcementAt(r.announcementId!)).toBe(message.t)
    expect(await pinAt(r.pinId!)).toBe(message.t)
  })

  it('pinning an ordinary message copies its exact time, shows it first, and a second pin changes nothing', async () => {
    const w = await world()
    const theirs = await w.send(w.maya, 'See you at six.')
    const mine = await w.send(w.coach, 'Courts 3 and 4 today.')
    const first = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: theirs })
    const second = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: mine })
    expect(first).toMatchObject({ unchanged: false, announcementId: null, messageId: theirs })
    for (const [pin, id] of [[first.pinId!, theirs], [second.pinId!, mine]] as const) {
      const message = await messageAt(id)
      expect(subMillisecond(message.us)).toBe(true)
      expect(await pinAt(pin)).toBe(message.t)
    }
    expect(second.pins.items.map((p) => p.text)).toEqual(['Courts 3 and 4 today.', 'See you at six.'])
    const again = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: theirs })
    expect(again).toMatchObject({ unchanged: true, pinId: first.pinId })
    expect((await counts(w.threadId)).pins).toBe(2)
  })

  it('re-pinning an announcement’s message after an unpin copies its exact time and keeps the announcement link; unpin and re-pin stay idempotent', async () => {
    const w = await world()
    const ann = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Practice moves to court 2.' })
    const message = await messageAt(ann.messageId!)
    const gone = await as(w.coach)('messages.unpin', { threadId: w.threadId, pinId: ann.pinId! })
    expect(gone.pins.items).toEqual([])
    expect(await as(w.coach)('messages.unpin', { threadId: w.threadId, pinId: ann.pinId! })).toMatchObject({ unchanged: true })
    const back = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: ann.messageId! })
    expect(back).toMatchObject({ unchanged: false, announcementId: ann.announcementId, messageId: ann.messageId })
    expect(await pinAt(back.pinId!)).toBe(message.t)
    expect(back.pins.items).toHaveLength(1)
    expect(back.pins.items[0]).toMatchObject({ kind: 'announcement', text: 'Practice moves to court 2.' })
    expect(await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: ann.messageId! })).toMatchObject({ unchanged: true, pinId: back.pinId })
    expect(await announcementAt(ann.announcementId!)).toBe(message.t)
  })

  it('every read path reports that same instant to the millisecond and the jump target still resolves', async () => {
    const w = await world()
    const ann = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Bring a racquet.' })
    const ordinary = await w.send(w.maya, 'Count me in.')
    const pinned = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: ordinary })
    const annMs = (await messageAt(ann.messageId!)).ms
    const ordMs = (await messageAt(ordinary)).ms
    for (const who of [w.coach, w.maya]) {
      const details = await as(who)('messages.groupDetails', { threadId: w.threadId })
      expect(details.announcements.items.map((a) => [a.text, when(a.sentAt)])).toEqual([['Bring a racquet.', annMs]])
      const byId = new Map(details.pins.items.map((p) => [p.id, when(p.sentAt)]))
      expect(byId.get(ann.pinId!)).toBe(annMs)
      expect(byId.get(pinned.pinId!)).toBe(ordMs)
      const pages = await as(who)('messages.groupRecords', { threadId: w.threadId, which: 'pins' })
      expect(pages.items.map((p) => [p.id, when(p.sentAt)]).sort()).toEqual([[ann.pinId!, annMs], [pinned.pinId!, ordMs]].sort())
      const around = await as(who)('messages.readAround', { threadId: w.threadId, messageId: ann.messageId! })
      expect(around.anchorId).toBe(ann.messageId)
      expect(around.messages.some((m) => m.id === ann.messageId)).toBe(true)
    }
  })

  it('changes no permission or notification beyond the ordinary command effects', async () => {
    const w = await world()
    await as(w.sam)('messages.mute', { threadId: w.threadId, muted: true })
    const before = await notificationTotal()
    const r = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Heads up.' })
    for (const who of [w.maya, w.olive]) {
      expect(await broadcasts(who.userId)).toEqual([{ kind: 'message.broadcast', body: 'Heads up.', dedupe_key: `msg:${r.messageId}:${who.userId}` }])
    }
    expect(await broadcasts(w.sam.userId)).toEqual([])
    expect(await broadcasts(w.coach.userId)).toEqual([])
    expect(await broadcasts(w.rae.userId)).toEqual([])
    const afterAnnounce = await notificationTotal()
    expect(afterAnnounce - before).toBe(2)
    const ordinary = await w.send(w.maya, 'Thanks!')
    const afterSend = await notificationTotal()
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: ordinary })
    await as(w.coach)('messages.unpin', { threadId: w.threadId, pinId: r.pinId! })
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: r.messageId! })
    expect(await notificationTotal()).toBe(afterSend)
    const written = await counts(w.threadId)
    for (const who of [w.maya, w.sam, w.olive]) {
      await expect(as(who)('messages.announce', { threadId: w.threadId, body: 'nope' })).rejects.toMatchObject({ code: 'forbidden' })
      await expect(as(who)('messages.pin', { threadId: w.threadId, messageId: ordinary })).rejects.toMatchObject({ code: 'forbidden' })
      await expect(as(who)('messages.unpin', { threadId: w.threadId, pinId: r.pinId! })).rejects.toMatchObject({ code: 'forbidden' })
    }
    await expect(as(w.rae)('messages.announce', { threadId: w.threadId, body: 'nope' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(w.rae)('messages.pin', { threadId: w.threadId, messageId: ordinary })).rejects.toMatchObject({ code: 'not_found' })
    expect(await counts(w.threadId)).toEqual(written)
    expect(await notificationTotal()).toBe(afterSend)
  })

  it('refuses a message of another conversation and leaves every row alone', async () => {
    const w = await world()
    const other = await world()
    const foreign = await other.send(other.maya, 'Somewhere else.')
    const before = await counts(w.threadId)
    await expect(as(w.coach)('messages.pin', { threadId: w.threadId, messageId: foreign })).rejects.toMatchObject({ code: 'not_found' })
    expect(await counts(w.threadId)).toEqual(before)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_group_pins WHERE conversation_id = $1`, [other.threadId]))[0].n).toBe(0)
  })
})
