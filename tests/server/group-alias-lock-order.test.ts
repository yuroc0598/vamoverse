import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db, tx } from '@/server/db'
import { ALIAS_ADJECTIVES, ALIAS_NOUNS, assignAliases } from '@/server/modules/messaging/aliases'
import { syncMemberRows } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const REAL = Boolean(process.env.TEST_DATABASE_URL)
const real = REAL ? describe : describe.skip
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(resetDb)

afterEach(async () => {
  await db.query(`DROP TRIGGER IF EXISTS vv_lock_order ON conversation_members`)
  await db.query(`DROP FUNCTION IF EXISTS vv_lock_order()`)
  await db.query(`DROP TABLE IF EXISTS vv_alias_tx_log`)
})

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const fam = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of fam) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  await db.query(`UPDATE conversation_members SET alias = NULL, alias_noun = NULL WHERE conversation_id = $1`, [threadId])
  return { coach, fam, threadId }
}

const members = (threadId: string) => db.query<{ userId: string; alias: string | null; noun: string | null; left: boolean }>(
  `SELECT user_id AS "userId", alias, alias_noun AS noun, left_at IS NOT NULL AS "left" FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id`, [threadId])

const pendingOrder = (threadId: string) => db.query<{ userId: string }>(
  `SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1 AND alias IS NULL ORDER BY joined_at, user_id`, [threadId])

async function logAliasUpdates(sideEffect = '') {
  await db.query(`CREATE TABLE vv_alias_tx_log (txid bigint NOT NULL, user_id text NOT NULL)`)
  await db.query(`CREATE FUNCTION vv_lock_order() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      IF pg_trigger_depth() = 1 AND OLD.alias IS NULL AND NEW.alias IS NOT NULL THEN
        INSERT INTO vv_alias_tx_log (txid, user_id) VALUES (txid_current(), NEW.user_id);
        ${sideEffect}
      END IF;
      RETURN NEW;
    END
    $fn$`)
  await db.query(`CREATE TRIGGER vv_lock_order BEFORE UPDATE OF alias ON conversation_members FOR EACH ROW EXECUTE FUNCTION vv_lock_order()`)
}

const updateLog = () => db.query<{ txid: string; userId: string }>(`SELECT txid::text AS txid, user_id AS "userId" FROM vv_alias_tx_log ORDER BY ctid`)

describe('alias allocation takes one member-row lock per standalone transaction', () => {
  it('updates exactly one member row in each allocation transaction and still gives every pending member a distinct stable alias', async () => {
    const w = await world()
    await logAliasUpdates()
    const pending = await pendingOrder(w.threadId)
    expect(pending.length).toBeGreaterThanOrEqual(4)
    await assignAliases(w.threadId)
    const log = await updateLog()
    expect(log.map((x) => x.userId)).toEqual(pending.map((x) => x.userId))
    expect(new Set(log.map((x) => x.txid)).size).toBe(pending.length)
    const rows = await members(w.threadId)
    expect(rows.every((x) => x.alias && x.noun)).toBe(true)
    expect(new Set(rows.map((x) => x.alias)).size).toBe(rows.length)
    expect(new Set(rows.map((x) => x.noun)).size).toBe(rows.length)
    for (const x of rows) {
      const [adjective, ...rest] = x.alias!.split(' ')
      expect(ALIAS_ADJECTIVES as readonly string[]).toContain(adjective)
      expect(rest.join(' ')).toBe(x.noun)
      expect(ALIAS_NOUNS as readonly string[]).toContain(x.noun)
    }
  })

  it('does not touch an ordinary read with nothing pending and repeats no attempt for a second call', async () => {
    const w = await world()
    await assignAliases(w.threadId)
    await logAliasUpdates()
    await assignAliases(w.threadId)
    expect(await updateLog()).toEqual([])
  })

  it('skips a member who vanished or was already assigned between the snapshot and its own transaction, without an update attempt or an error', async () => {
    const w = await world()
    const pending = await pendingOrder(w.threadId)
    expect(pending.length).toBeGreaterThanOrEqual(4)
    const [first, second, third] = pending.map((x) => x.userId)
    await logAliasUpdates(`
        IF NEW.user_id = '${first}' THEN
          DELETE FROM conversation_members WHERE conversation_id = NEW.conversation_id AND user_id = '${third}';
          UPDATE conversation_members SET alias = '~Marker One', alias_noun = '~Marker' WHERE conversation_id = NEW.conversation_id AND user_id = '${second}';
        END IF;`)
    await assignAliases(w.threadId)
    const log = await updateLog()
    expect(log.map((x) => x.userId)).toEqual(pending.map((x) => x.userId).filter((id) => id !== second && id !== third))
    const rows = await members(w.threadId)
    expect(rows.find((x) => x.userId === third)).toBeUndefined()
    expect(rows.find((x) => x.userId === second)?.alias).toBe('~Marker One')
    expect(rows.every((x) => x.alias && x.noun)).toBe(true)
    expect(new Set(rows.map((x) => x.alias)).size).toBe(rows.length)
  })

  it('shares work between concurrent callers: every pending row is updated once in total and aliases stay distinct', async () => {
    const w = await world()
    await logAliasUpdates()
    const pending = await pendingOrder(w.threadId)
    await Promise.all(Array.from({ length: 6 }, () => assignAliases(w.threadId)))
    const log = await updateLog()
    expect(log.map((x) => x.userId).sort()).toEqual(pending.map((x) => x.userId).sort())
    expect(new Set(log.map((x) => x.txid)).size).toBe(pending.length)
    const rows = await members(w.threadId)
    expect(new Set(rows.map((x) => x.alias)).size).toBe(rows.length)
    expect(new Set(rows.map((x) => x.noun)).size).toBe(rows.length)
  })
})

real('allocator against the coach-side membership sync on real PostgreSQL', () => {
  const waiters = () => db.query<{ event: string }>(
    `SELECT wait_event AS event FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`)
  const deadlocks = async () => (await db.query<{ n: number }>(`SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()`))[0].n
  const settle = <T>(work: Promise<T>) => work.then(() => 'ok', (e: { code?: string; message: string }) => `${e.code ?? ''} ${e.message}`)

  for (const round of [1, 2, 3]) {
    it(`three pending members that the coach sync leaves, allocated in the reverse of the table scan order and the coach last, round ${round}`, async () => {
      const w = await world()
      const ids = w.fam.map((f) => f.userId)
      const families = (await db.query<{ userId: string }>(
        `SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1 AND user_id = ANY($2) ORDER BY ctid`, [w.threadId, ids])).map((x) => x.userId)
      expect(families.length).toBe(3)
      const setJoined = (id: string, minutes: number) => db.query(
        `UPDATE conversation_members SET joined_at = now() - ($3 || ' minutes')::interval WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, id, String(minutes)])
      for (const [i, id] of families.entries()) await setJoined(id, 30 + i)
      await setJoined(w.coach.userId, 0)
      await db.query(`UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = ANY($1)`, [ids])
      const allocatorOrder = (await pendingOrder(w.threadId)).map((x) => x.userId)
      const scanOrder = (await db.query<{ userId: string }>(
        `SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1 AND user_id = ANY($2) ORDER BY ctid`, [w.threadId, ids])).map((x) => x.userId)
      expect(allocatorOrder.length).toBeGreaterThanOrEqual(4)
      expect(allocatorOrder.slice(0, 3)).toEqual([...scanOrder].reverse())
      expect(allocatorOrder[3]).toBe(w.coach.userId)
      await db.query(`CREATE FUNCTION vv_lock_order() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF OLD.alias IS NULL AND NEW.alias IS NOT NULL THEN PERFORM pg_sleep(1.2); END IF; RETURN NEW; END $f$`)
      await db.query(`CREATE TRIGGER vv_lock_order BEFORE UPDATE OF alias ON conversation_members FOR EACH ROW EXECUTE FUNCTION vv_lock_order()`)
      const before = await deadlocks()
      let running = true
      let observed = 0
      const sampler = (async () => { while (running) { observed += (await waiters()).length; await sleep(25) } })()
      try {
        const allocator = settle(assignAliases(w.threadId))
        await sleep(400)
        const coachSync = settle(tx(async (t) => { await syncMemberRows(t, w.threadId, 'offering') }))
        const [a, c] = await Promise.all([allocator, coachSync])
        running = false
        await sampler
        expect({ allocator: a, coach: c }).toEqual({ allocator: 'ok', coach: 'ok' })
        expect(await deadlocks()).toBe(before)
        expect(observed).toBeGreaterThan(0)
        const rows = await members(w.threadId)
        expect(rows.filter((x) => x.left).length).toBe(3)
        expect(rows.every((x) => x.alias && x.noun)).toBe(true)
        expect(new Set(rows.map((x) => x.alias)).size).toBe(rows.length)
      } finally {
        running = false
        await sampler
      }
    }, 120_000)
  }
})
