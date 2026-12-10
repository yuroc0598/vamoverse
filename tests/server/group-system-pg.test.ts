import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { readdirSync, writeFileSync } from 'fs'
import { Client } from 'pg'
import { db, tx, type Db } from '@/server/db'
import { block, blockUser } from '@/server/modules/clients/blocks'
import { assignAliases, GROUP_ALIAS_LOCK_CLASS } from '@/server/modules/messaging/aliases'
import { postGroupLessonMoved } from '@/server/modules/messaging/group-events'
import { unreadCount } from '@/server/modules/messaging/messages'
import { UPDATE_VISIBLE_SQL } from '@/server/modules/messaging/visibility'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'

const REAL = Boolean(process.env.TEST_DATABASE_URL)
const suite = REAL ? describe : describe.skip
const findings: Record<string, unknown>[] = []
const note = (entry: Record<string, unknown>) => { findings.push(entry) }

beforeEach(async () => { if (REAL) await resetDb() })

afterAll(() => {
  if (!REAL) return
  const text = JSON.stringify(findings, null, 2)
  console.log('GROUP_SYSTEM_PG_FINDINGS ' + JSON.stringify(findings))
  if (process.env.VV_PG_REPORT) writeFileSync(process.env.VV_PG_REPORT, text)
})

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try { return await fn(client) } finally { await client.end() }
}

async function until(check: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await check()) return true
    await sleep(20)
  }
  return false
}

const deadlocks = async () => (await db.query<{ n: number }>(`SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()`))[0].n

const waiters = () => db.query<{ pid: number; query: string; event: string }>(
  `SELECT pid, left(query, 80) AS query, wait_event AS event FROM pg_stat_activity
   WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`)

async function sampled<T>(work: Promise<T>, seen: Map<string, number>): Promise<T> {
  let running = true
  const sampler = (async () => {
    while (running) {
      for (const row of await waiters()) {
        const key = `${row.event}:${row.query.replace(/\s+/g, ' ').slice(0, 48)}`
        seen.set(key, (seen.get(key) ?? 0) + 1)
      }
      await sleep(5)
    }
  })()
  try { return await work } finally { running = false; await sampler }
}

const tally = (seen: Map<string, number>) => Object.fromEntries([...seen.entries()].sort())

function errorCode(error: unknown): string {
  const e = error as { code?: string; message?: string }
  return e.code ?? e.message ?? 'unknown'
}

interface World { coach: ProviderActor; bookers: Actor[]; tom: Actor; outsider: Actor; thread: string; sessionId: string; offeringId: string }

async function world(count: number, options: { cold?: boolean; waitlisted?: number } = {}): Promise<World> {
  const coach = await makeProvider('Alex Rivera')
  const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: count })
  const bookers: Actor[] = []
  for (let i = 0; i < count; i++) bookers.push(await makeUser(`Booker${String.fromCharCode(65 + i)} Chen`))
  for (const booker of bookers) await as(booker)('bookings.create', { sessionId })
  const thread = (await as(coach)('messages.start', { offeringId: offering.id })).threadId
  await as(coach)('messages.send', { threadId: thread, body: 'Welcome all' })
  for (const booker of bookers) await as(booker)('messages.threads', {})
  const tom = await makeUser('Tom Late')
  await db.query(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2)`, [thread, tom.userId])
  const outsider = await makeUser('Olive Out')
  if (options.cold) await db.query(`DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id = ANY($2)`, [thread, bookers.map((b) => b.userId)])
  return { coach, bookers, tom, outsider, thread, sessionId, offeringId: offering.id }
}

const updateRows = (thread: string) => db.query<{ audience: string; recipient: string | null; key: string; kind: string }>(
  `SELECT audience, recipient_user_id AS recipient, event_key AS key, update_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY created_at, audience, recipient_user_id NULLS FIRST`, [thread])

const visibleLines = async (viewer: Actor, thread: string) => (await db.query<{ kind: string; key: string }>(
  `SELECT m.update_kind AS kind, m.event_key AS key FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
   WHERE m.conversation_id = $1 AND m.kind = 'update' AND ${UPDATE_VISIBLE_SQL('m', '$2', 'c', 'pr')} ORDER BY m.created_at, m.id`, [thread, viewer.userId]))

const moveTo = (w: World, time: string) => as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: time })

suite('the Group schedule line sync on a real PostgreSQL server', () => {
  it('runs against a real multi-session PostgreSQL server that this run owns, not PGlite', async () => {
    const info = await withClient(async (a) => withClient(async (b) => withClient(async (c) => {
      const rows = await Promise.all([a, b, c].map((client) => client.query(
        `SELECT version() AS version, pg_backend_pid() AS pid, current_database() AS database, current_setting('listen_addresses') AS listen, host(inet_server_addr()) AS addr,
                current_setting('server_version_num')::int AS num, current_setting('data_directory') AS data`)))
      return rows.map((r) => r.rows[0] as { version: string; pid: number; database: string; listen: string; addr: string; num: number; data: string })
    })))
    expect(new Set(info.map((r) => r.pid)).size).toBe(3)
    expect(info[0].version).toMatch(/^PostgreSQL 16\.\d+ on x86_64-pc-linux-gnu/)
    expect(info[0].listen).toBe('127.0.0.1')
    expect(info[0].addr).toBe('127.0.0.1')
    expect(info[0].num).toBeGreaterThanOrEqual(160000)
    expect(process.env.DATABASE_URL).toMatch(/^postgres:\/\/postgres@127\.0\.0\.1:\d+\/vamo_grp_pg$/)
    const others = await db.query<{ datname: string }>(`SELECT datname FROM pg_database WHERE datname NOT IN ('postgres', 'template0', 'template1', current_database()) ORDER BY 1`)
    expect(others).toEqual([])
    const migrations = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM schema_migrations`))[0].n
    expect(migrations).toBe(readdirSync('db/migrations').filter((f) => f.endsWith('.sql')).length)
    const rails = { RESEND_API_KEY: process.env.RESEND_API_KEY, TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID, STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, LOG_SINK: process.env.LOG_SINK }
    expect(rails).toEqual({ RESEND_API_KEY: undefined, TWILIO_ACCOUNT_SID: undefined, STRIPE_SECRET_KEY: undefined, ANTHROPIC_API_KEY: undefined, LOG_SINK: 'off' })
    note({ id: 'real_postgres', version: info[0].version, database: info[0].database, backendPids: info.map((r) => r.pid), migrations, otherDatabases: others.length, rails: 'no provider credentials in env, LOG_SINK=off' })
  })

  it('makes a coach move wait for a reader that is mid-way through creating the same member row, then posts exactly one line per eligible recipient', async () => {
    const w = await world(2, { cold: true })
    const [maya, sam] = w.bookers
    const waited = await withClient(async (reader) => {
      await reader.query('BEGIN')
      await reader.query(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2)`, [w.thread, maya.userId])
      const move = moveTo(w, '19:30')
      const blocked = await until(async () => (await waiters()).some((row) => /conversation_members/.test(row.query)))
      const seen = (await waiters()).map((row) => ({ query: row.query, event: row.event }))
      await reader.query('COMMIT')
      await move
      return { blocked, seen }
    })
    expect(waited.blocked).toBe(true)
    const rows = await updateRows(w.thread)
    expect(rows.map((r) => [r.audience, r.recipient])).toHaveLength(3)
    expect(rows.filter((r) => r.audience === 'others').map((r) => r.recipient).sort()).toEqual([maya.userId, sam.userId].sort())
    expect(rows.filter((r) => r.audience === 'coach')).toHaveLength(1)
    expect((await db.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [w.thread, maya.userId])).length).toBe(1)
    note({ id: 'move_waits_for_reader_insert', coachBlockedOnMemberInsert: waited.blocked, waitSeen: waited.seen, lines: rows.length })
  })

  it('does not deadlock or drop an eligible line when a move races many cold readers of the thread, and posts one line per recipient every round', async () => {
    const before = await deadlocks()
    const rounds = Number(process.env.VV_PG_ROUNDS ?? 15)
    const errors: string[] = []
    const seen = new Map<string, number>()
    let completed = 0
    for (let round = 0; round < rounds; round++) {
      await resetDb()
      const w = await world(10, { cold: true })
      const time = round % 2 === 0 ? '19:30' : '17:30'
      const calls = [
        moveTo(w, time),
        ...w.bookers.map((booker) => as(booker)('messages.read', { threadId: w.thread })),
        ...w.bookers.map((booker) => as(booker)('messages.read', { threadId: w.thread })),
        ...w.bookers.slice(0, 5).map((booker) => as(booker)('messages.threads', {})),
        as(w.tom)('messages.read', { threadId: w.thread }),
      ]
      const settled = await sampled(Promise.allSettled(calls), seen)
      const tomResult = settled[settled.length - 1]
      expect(tomResult.status).toBe('rejected')
      expect(errorCode((tomResult as PromiseRejectedResult).reason)).toBe('not_found')
      settled.slice(0, -1).forEach((r, i) => { if (r.status === 'rejected') errors.push(`${i === 0 ? 'move' : i <= 20 ? 'read' : 'threads'}:${errorCode(r.reason)}`) })
      completed += settled.slice(0, -1).filter((r) => r.status === 'fulfilled').length
      const rows = await updateRows(w.thread)
      const others = rows.filter((r) => r.audience === 'others').map((r) => r.recipient)
      expect(settled[0].status).toBe('fulfilled')
      expect(rows.filter((r) => r.audience === 'coach')).toHaveLength(1)
      expect(others.sort()).toEqual(w.bookers.map((b) => b.userId).sort())
      expect(new Set(rows.map((r) => r.key)).size).toBe(1)
      for (const booker of w.bookers) expect((await visibleLines(booker, w.thread)).map((l) => l.kind)).toEqual(['lesson_moved'])
      expect(await visibleLines(w.tom, w.thread)).toEqual([])
      expect(await visibleLines(w.outsider, w.thread)).toEqual([])
    }
    const after = await deadlocks()
    note({ id: 'move_vs_cold_readers', rounds, callsPerRound: 27, fulfilled: completed, errors, deadlocksDelta: after - before, lockWaitsSampled: tally(seen) })
    expect(errors.filter((e) => /40P01|deadlock/.test(e))).toEqual([])
    expect(after - before).toBe(0)
    expect(errors).toEqual([])
  }, 600_000)

  it('does not deadlock or drop an eligible line when a cancel races many cold readers, and posts one line per recipient every round', async () => {
    const before = await deadlocks()
    const rounds = 12
    const errors: string[] = []
    const seen = new Map<string, number>()
    for (let round = 0; round < rounds; round++) {
      await resetDb()
      const w = await world(10, { cold: true })
      const settled = await sampled(Promise.allSettled([
        as(w.coach)('sessions.cancel', { sessionId: w.sessionId, reason: 'Rain' }),
        ...w.bookers.map((booker) => as(booker)('messages.read', { threadId: w.thread })),
        ...w.bookers.map((booker) => as(booker)('messages.read', { threadId: w.thread })),
        ...w.bookers.slice(0, 5).map((booker) => as(booker)('messages.threads', {})),
      ]), seen)
      settled.forEach((r, i) => { if (r.status === 'rejected') errors.push(`${i === 0 ? 'cancel' : 'reader'}:${errorCode(r.reason)}`) })
      expect(settled[0].status).toBe('fulfilled')
      const rows = await updateRows(w.thread)
      expect(rows.filter((r) => r.audience === 'coach')).toHaveLength(1)
      expect(rows.filter((r) => r.audience === 'others').map((r) => r.recipient).sort()).toEqual(w.bookers.map((b) => b.userId).sort())
      expect(new Set(rows.map((r) => r.key))).toEqual(new Set([`lesson_cancelled:${w.sessionId}:c`]))
      expect(await visibleLines(w.tom, w.thread)).toEqual([])
    }
    const after = await deadlocks()
    note({ id: 'cancel_vs_cold_readers', rounds, callsPerRound: 26, errors, deadlocksDelta: after - before, lockWaitsSampled: tally(seen) })
    expect(errors).toEqual([])
    expect(after - before).toBe(0)
  }, 240_000)

  it('serializes two identical concurrent moves so each eligible recipient gets exactly one line', async () => {
    const w = await world(4)
    const settled = await Promise.allSettled([moveTo(w, '19:30'), moveTo(w, '19:30')])
    const rows = await updateRows(w.thread)
    note({ id: 'duplicate_moves', outcomes: settled.map((r) => r.status), lines: rows.length })
    expect(settled.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    expect(rows.filter((r) => r.audience === 'coach')).toHaveLength(1)
    expect(rows.filter((r) => r.audience === 'others').map((r) => r.recipient).sort()).toEqual(w.bookers.map((b) => b.userId).sort())
    expect(new Set(rows.map((r) => r.key))).toEqual(new Set([`lesson_moved:${w.sessionId}:m1`]))
  })

  it('hides a line that lands for a recipient blocked after the eligibility check, from reads, the unread badge and the thread', async () => {
    const w = await world(3)
    const [maya, sam] = w.bookers
    const baseline = { maya: await unreadCount(db, maya.userId), sam: await unreadCount(db, sam.userId) }
    const session = (await db.query<{ id: string; offeringId: string; title: string; providerName: string; timezone: string; startsAt: Date }>(
      `SELECT s.id, s.offering_id AS "offeringId", o.title, u.display_name AS "providerName", pr.timezone, s.starts_at AS "startsAt"
       FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id WHERE s.id = $1`, [w.sessionId]))[0]
    const from = new Date(session.startsAt.getTime() - 3_600_000)
    const interleaved = (base: Db, onSam: () => Promise<void>): Db => ({
      async query<T>(text: string, params?: unknown[]): Promise<T[]> {
        if (/^INSERT INTO messages/.test(text.trim()) && params?.[4] === 'others' && params?.[5] === sam.userId) await onSam()
        return base.query<T>(text, params)
      },
    })
    let blockedAfterCheck = false
    const result = await tx((t) => postGroupLessonMoved(interleaved(t, async () => {
      await tx((b) => block(b, w.coach.providerId, sam.userId))
      blockedAfterCheck = true
    }), session as never, from))
    expect(blockedAfterCheck).toBe(true)
    expect(result.status).toBe('posted')
    const rows = await updateRows(w.thread)
    const samRow = rows.filter((r) => r.recipient === sam.userId)
    expect(samRow).toHaveLength(1)
    expect(await visibleLines(sam, w.thread)).toEqual([])
    const badge = { maya: (await unreadCount(db, maya.userId)) - baseline.maya, sam: (await unreadCount(db, sam.userId)) - baseline.sam }
    expect(badge).toEqual({ maya: 1, sam: 0 })
    await expect(as(sam)('messages.read', { threadId: w.thread })).rejects.toMatchObject({ code: 'not_found' })
    const listed = await as(sam)('messages.threads', {})
    expect(JSON.stringify(listed)).not.toMatch(/moved/)
    expect((await visibleLines(maya, w.thread)).map((l) => l.kind)).toEqual(['lesson_moved'])
    expect((await as(maya)('messages.read', { threadId: w.thread })).messages.filter((m) => m.update)).toHaveLength(1)
    note({ id: 'block_after_eligibility_check', storedRowForBlockedRecipient: samRow.length, visibleToBlocked: 0, badgeDeltaBlocked: badge.sam, badgeDeltaEligible: badge.maya, baselineUnreadBlocked: baseline.sam, readForBlocked: 'not_found' })
  })

  const aliasSetup = async (mode: 'count' | 'unavailable') => {
    await db.query(`DROP TRIGGER IF EXISTS vv_alias_probe ON conversation_members`)
    await db.query(`DROP FUNCTION IF EXISTS vv_alias_probe()`)
    await db.query(`DROP SEQUENCE IF EXISTS vv_alias_attempts`)
    await db.query(`CREATE SEQUENCE vv_alias_attempts`)
    await db.query(`CREATE FUNCTION vv_alias_probe() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        IF OLD.alias IS NULL AND NEW.alias IS NOT NULL THEN
          PERFORM nextval('vv_alias_attempts');
          ${mode === 'unavailable' ? `RAISE EXCEPTION 'alias writes unavailable';` : ''}
        END IF;
        RETURN NEW;
      END
      $fn$`)
    await db.query(`CREATE TRIGGER vv_alias_probe BEFORE UPDATE OF alias, alias_noun ON conversation_members FOR EACH ROW EXECUTE FUNCTION vv_alias_probe()`)
  }
  const aliasTeardown = async () => {
    await db.query(`DROP TRIGGER IF EXISTS vv_alias_probe ON conversation_members`)
    await db.query(`DROP FUNCTION IF EXISTS vv_alias_probe()`)
    await db.query(`DROP SEQUENCE IF EXISTS vv_alias_attempts`)
  }
  const attempts = async () => {
    const row = (await db.query<{ last: number; called: boolean }>(`SELECT last_value::int AS last, is_called AS called FROM vv_alias_attempts`))[0]
    return row.called ? row.last : 0
  }

  it('stores the real move and cancel lines exactly once per eligible recipient while every alias write is unavailable', async () => {
    const results: Record<string, unknown>[] = []
    for (const action of ['move', 'cancel'] as const) {
      await resetDb()
      const w = await world(4, { cold: true })
      const bookerIds = w.bookers.map((b) => b.userId)
      await aliasSetup('unavailable')
      try {
        const startBefore = (await db.query<{ at: Date; status: string }>(`SELECT starts_at AS at, status FROM sessions WHERE id = $1`, [w.sessionId]))[0]
        if (action === 'move') await moveTo(w, '19:30')
        else await as(w.coach)('sessions.cancel', { sessionId: w.sessionId, reason: 'Rain' })
        const startAfter = (await db.query<{ at: Date; status: string }>(`SELECT starts_at AS at, status FROM sessions WHERE id = $1`, [w.sessionId]))[0]
        const rows = await updateRows(w.thread)
        const members = await db.query<{ userId: string; alias: string | null }>(`SELECT user_id AS "userId", alias FROM conversation_members WHERE conversation_id = $1`, [w.thread])
        const emitterAttempts = await attempts()
        expect(action === 'move' ? startAfter.at.getTime() !== startBefore.at.getTime() : startAfter.status !== startBefore.status).toBe(true)
        expect(rows).toHaveLength(bookerIds.length + 1)
        expect(rows.filter((r) => r.audience === 'coach')).toHaveLength(1)
        expect(rows.filter((r) => r.audience === 'others').map((r) => r.recipient).sort()).toEqual([...bookerIds].sort())
        expect(new Set(rows.map((r) => r.key)).size).toBe(1)
        for (const booker of w.bookers) expect((await visibleLines(booker, w.thread)).map((l) => l.kind)).toEqual([action === 'move' ? 'lesson_moved' : 'lesson_cancelled'])
        expect(emitterAttempts).toBe(0)
        expect(bookerIds.every((id) => members.some((m) => m.userId === id))).toBe(true)
        expect(members.filter((m) => bookerIds.includes(m.userId)).every((m) => m.alias === null)).toBe(true)
        await expect(as(w.bookers[0])('messages.read', { threadId: w.thread })).rejects.toThrow(/alias writes unavailable/)
        expect(await attempts()).toBeGreaterThanOrEqual(1)
        results.push({ action, lines: rows.length, emitterAliasAttempts: emitterAttempts, membersWithoutAlias: members.filter((m) => m.alias === null).length })
      } finally {
        await aliasTeardown()
      }
    }
    note({ id: 'lines_while_alias_writes_unavailable', results })
  }, 60_000)

  it('allocates distinct stable aliases from many pool connections at once with exactly one update per pending row and no unique violation', async () => {
    const w = await world(6)
    const bookerIds = w.bookers.map((b) => b.userId)
    await db.query(`UPDATE conversation_members SET alias = NULL, alias_noun = NULL WHERE conversation_id = $1`, [w.thread])
    const pendingRows = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversation_members WHERE conversation_id = $1 AND alias IS NULL`, [w.thread]))[0].n
    await aliasSetup('count')
    try {
      const seen = new Map<string, number>()
      const settled = await sampled(Promise.allSettled([
        ...Array.from({ length: 8 }, () => assignAliases(w.thread)),
        ...w.bookers.map((booker) => as(booker)('messages.read', { threadId: w.thread })),
        ...w.bookers.map((booker) => as(booker)('messages.threads', {})),
      ]), seen)
      const members = await db.query<{ userId: string; alias: string | null; noun: string | null }>(`SELECT user_id AS "userId", alias, alias_noun AS noun FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id`, [w.thread])
      const updates = await attempts()
      await Promise.all(Array.from({ length: 4 }, () => assignAliases(w.thread)))
      const again = await db.query<{ userId: string; alias: string | null; noun: string | null }>(`SELECT user_id AS "userId", alias, alias_noun AS noun FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id`, [w.thread])
      note({ id: 'concurrent_alias_allocation', pendingRows, callers: settled.length, outcomes: settled.filter((r) => r.status === 'rejected').length, aliasUpdates: updates, lockWaitsSampled: tally(seen) })
      expect(settled.map((r) => r.status)).toEqual(Array(settled.length).fill('fulfilled'))
      expect(members.length).toBe(pendingRows)
      expect(updates).toBe(pendingRows)
      expect(members.every((m) => m.alias && m.noun)).toBe(true)
      expect(new Set(members.map((m) => m.noun)).size).toBe(members.length)
      expect(new Set(members.map((m) => m.alias)).size).toBe(members.length)
      expect(again).toEqual(members)
      expect(await attempts()).toBe(pendingRows)
      expect(bookerIds.every((id) => members.some((m) => m.userId === id))).toBe(true)
    } finally {
      await aliasTeardown()
    }
  }, 60_000)

  it('makes alias allocation wait on its per-conversation lock while the real move proceeds and stores its lines without touching that lock', async () => {
    const w = await world(3)
    const bookerIds = w.bookers.map((b) => b.userId)
    await db.query(`UPDATE conversation_members SET alias = NULL, alias_noun = NULL WHERE conversation_id = $1`, [w.thread])
    const outcome = await withClient(async (holder) => {
      await holder.query('BEGIN')
      await holder.query(`SELECT pg_advisory_xact_lock($1::int, hashtext($2))`, [GROUP_ALIAS_LOCK_CLASS, w.thread])
      const allocation = assignAliases(w.thread)
      const waiting = await until(async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND classid = $1`, [GROUP_ALIAS_LOCK_CLASS]))[0].n > 0)
      const untouched = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversation_members WHERE conversation_id = $1 AND alias IS NULL`, [w.thread]))[0].n
      await moveTo(w, '19:30')
      const rows = await updateRows(w.thread)
      await holder.query('COMMIT')
      await allocation
      return { waiting, untouched, rows }
    })
    const after = await db.query<{ alias: string | null }>(`SELECT alias FROM conversation_members WHERE conversation_id = $1`, [w.thread])
    note({ id: 'alias_lock_waits_emitter_does_not', allocationWaited: outcome.waiting, pendingWhileHeld: outcome.untouched, linesWhileHeld: outcome.rows.length })
    expect(outcome.waiting).toBe(true)
    expect(outcome.untouched).toBeGreaterThan(0)
    expect(outcome.rows).toHaveLength(bookerIds.length + 1)
    expect(outcome.rows.filter((r) => r.audience === 'others').map((r) => r.recipient).sort()).toEqual([...bookerIds].sort())
    expect(after.every((m) => m.alias)).toBe(true)
  }, 30_000)

  it('keeps the same guarantees when a provider block or a user block races the move, including a waitlisted cancel on the same session', async () => {
    const before = await deadlocks()
    const rounds = 24
    const errors: string[] = []
    const seen = new Map<string, number>()
    const outcomes: { storedBeforeBlock: number; notStored: number; samBadgeDeltas: number[] } = { storedBeforeBlock: 0, notStored: 0, samBadgeDeltas: [] }
    for (let round = 0; round < rounds; round++) {
      await resetDb()
      const w = await world(3)
      const [maya, sam, dave] = w.bookers
      const baseSam = await unreadCount(db, sam.userId)
      const baseMaya = await unreadCount(db, maya.userId)
      const waitlisted = await makeUser('Wendy Late')
      const waitBooking = await as(waitlisted)('bookings.create', { sessionId: w.sessionId }).then((r) => r, () => null)
      const useUserBlock = round % 2 === 1
      const blockNow = async (): Promise<void> => { await (useUserBlock ? tx((t) => blockUser(t, w.coach.userId, sam.userId)) : tx((t) => block(t, w.coach.providerId, sam.userId))) }
      const moveFirst = round % 3 !== 0
      const offset = (round * 7) % 31
      const blocker: Promise<unknown> = moveFirst ? sleep(offset).then(() => blockNow()) : blockNow()
      const mover = moveFirst ? moveTo(w, round % 2 === 0 ? '19:30' : '17:30') : sleep(offset % 9).then(() => moveTo(w, round % 2 === 0 ? '19:30' : '17:30'))
      const settled = await sampled(Promise.allSettled([blocker, mover]), seen)
      settled.forEach((r, i) => { if (r.status === 'rejected') errors.push(`${i}:${errorCode(r.reason)}`) })
      const rows = await updateRows(w.thread)
      const forSam = rows.filter((r) => r.recipient === sam.userId).length
      if (forSam) outcomes.storedBeforeBlock++
      else outcomes.notStored++
      expect(await visibleLines(sam, w.thread)).toEqual([])
      const samDelta = (await unreadCount(db, sam.userId)) - baseSam
      expect(samDelta).toBeLessThanOrEqual(0)
      outcomes.samBadgeDeltas.push(samDelta)
      expect((await unreadCount(db, maya.userId)) - baseMaya).toBe(1)
      expect((await visibleLines(maya, w.thread)).map((l) => l.kind)).toEqual(['lesson_moved'])
      expect((await visibleLines(dave, w.thread)).map((l) => l.kind)).toEqual(['lesson_moved'])
      expect(rows.filter((r) => r.recipient === maya.userId)).toHaveLength(1)
      expect(rows.filter((r) => r.recipient === dave.userId)).toHaveLength(1)
      expect(rows.filter((r) => r.audience === 'coach')).toHaveLength(1)
      expect(await visibleLines(waitlisted, w.thread)).toEqual([])
      void waitBooking
    }
    const after = await deadlocks()
    note({ id: 'block_vs_move', rounds, errors, deadlocksDelta: after - before, ...outcomes, lockWaitsSampled: tally(seen) })
    expect(errors).toEqual([])
    expect(after - before).toBe(0)
  }, 240_000)
})
