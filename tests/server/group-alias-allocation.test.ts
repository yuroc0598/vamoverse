import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db, tx } from '@/server/db'
import { syncMemberRows, syncMembers } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

afterEach(async () => {
  await db.query(`DROP TRIGGER IF EXISTS vv_alias_probe ON conversation_members`)
  await db.query(`DROP FUNCTION IF EXISTS vv_alias_probe()`)
  await db.query(`DROP SEQUENCE IF EXISTS vv_alias_attempts`)
})

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, olive] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam, olive]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  await db.query(`UPDATE conversation_members SET alias = NULL, alias_noun = NULL WHERE conversation_id = $1`, [threadId])
  return { coach, maya, sam, olive, threadId }
}

const aliasRows = (threadId: string) => db.query<{ userId: string; alias: string | null; noun: string | null }>(
  `SELECT user_id AS "userId", alias, alias_noun AS noun FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id`, [threadId])

async function blockAliasWrites() {
  await db.query(`CREATE SEQUENCE vv_alias_attempts`)
  await db.query(`CREATE FUNCTION vv_alias_probe() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      IF OLD.alias IS NULL AND NEW.alias IS NOT NULL THEN
        PERFORM nextval('vv_alias_attempts');
        RAISE EXCEPTION 'alias writes unavailable';
      END IF;
      RETURN NEW;
    END
    $fn$`)
  await db.query(`CREATE TRIGGER vv_alias_probe BEFORE UPDATE OF alias, alias_noun ON conversation_members FOR EACH ROW EXECUTE FUNCTION vv_alias_probe()`)
}

const attempts = async () => {
  const row = (await db.query<{ last: number; called: boolean }>(`SELECT last_value::int AS last, is_called AS called FROM vv_alias_attempts`))[0]
  return row.called ? row.last : 0
}

describe('announce, pin and unpin authorise from membership rows and never touch aliases', () => {
  it('announce, pin and unpin succeed inside their own transaction with every alias write unavailable, and refusals leave no partial rows', async () => {
    const w = await world()
    await blockAliasWrites()
    const counts = async () => (await db.query<{ messages: number; announcements: number; pins: number; notices: number }>(
      `SELECT (SELECT count(*)::int FROM messages WHERE conversation_id = $1) AS messages, (SELECT count(*)::int FROM chat_group_announcements WHERE conversation_id = $1) AS announcements,
         (SELECT count(*)::int FROM chat_group_pins WHERE conversation_id = $1) AS pins, (SELECT count(*)::int FROM notifications WHERE link = $2) AS notices`, [w.threadId, `/messages/${w.threadId}`]))[0]
    const before = await counts()
    await expect(as(w.maya)('messages.announce', { threadId: w.threadId, body: 'x' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(w.maya)('messages.pin', { threadId: w.threadId, messageId: 'msg_none' })).rejects.toMatchObject({ code: 'forbidden' })
    expect(await counts()).toEqual(before)
    const announced = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Bring a water bottle.' })
    expect(announced).toMatchObject({ unchanged: false, pinId: expect.any(String), announcementId: expect.any(String), messageId: expect.any(String) })
    expect(await counts()).toEqual({ messages: 1, announcements: 1, pins: 1, notices: 3 })
    const unpinned = await as(w.coach)('messages.unpin', { threadId: w.threadId, pinId: announced.pinId! })
    expect(unpinned).toMatchObject({ unchanged: false })
    const pinned = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: announced.messageId! })
    expect(pinned).toMatchObject({ unchanged: false, pinId: expect.any(String) })
    expect(await attempts()).toBe(0)
    expect((await aliasRows(w.threadId)).every((r) => r.alias === null)).toBe(true)
  })

  it('ordinary reads still materialise distinct aliases once alias writes work, and the full sync refuses a transaction handle', async () => {
    const w = await world()
    await tx(async (t) => {
      await syncMemberRows(t, w.threadId, 'offering')
      await syncMemberRows(t, w.threadId, 'offering')
    })
    expect((await aliasRows(w.threadId)).every((r) => r.alias === null)).toBe(true)
    await expect(tx((t) => syncMembers(t, w.threadId, 'offering'))).rejects.toThrow(/takes only the pool/)
    expect((await aliasRows(w.threadId)).every((r) => r.alias === null)).toBe(true)
    await as(w.maya)('messages.groupDetails', { threadId: w.threadId })
    const rows = await aliasRows(w.threadId)
    expect(rows.length).toBe(4)
    expect(rows.every((r) => r.alias && r.noun)).toBe(true)
    expect(new Set(rows.map((r) => r.noun)).size).toBe(rows.length)
    expect(new Set(rows.map((r) => r.alias)).size).toBe(rows.length)
    await as(w.sam)('messages.groupDetails', { threadId: w.threadId })
    expect(await aliasRows(w.threadId)).toEqual(rows)
  })
})
