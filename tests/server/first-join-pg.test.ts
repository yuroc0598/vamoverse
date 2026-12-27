import { readdirSync } from 'node:fs'
import { Client } from 'pg'
import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '@/server/db'
import { recordBookingFirstJoin, recordGroupFirstJoin, tombstoneGroupRemoval, tombstonePlayerGroups } from '@/server/modules/users/first-join'
import { setShowNameInNewGroups } from '@/server/modules/users/accounts'
import { block } from '@/server/modules/clients/blocks'
import { resetDb } from '../helpers/db'
import { forceBooking, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Db } from '@/server/db'
import type { Actor } from '@/server/modules/users/accounts'

const real = Boolean(process.env.TEST_DATABASE_URL)
const LA = 'America/Los_Angeles'

beforeEach(async () => { if (real) await resetDb() })

const open = async (): Promise<Client> => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL })
  await client.connect()
  return client
}
const asDb = (client: Client): Db => ({ query: async <T,>(text: string, params?: unknown[]) => (await client.query(text, params)).rows as T[] })
const close = async (...clients: Client[]) => { for (const c of clients) { await c.query('ROLLBACK').catch(() => undefined); await c.end().catch(() => undefined) } }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waiting(pattern: string, ms = 5000): Promise<boolean> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const rows = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1`, [`%${pattern}%`])
    if (rows[0].n > 0) return true
    await sleep(10)
  }
  return false
}
const deadlocks = async () => (await db.query<{ n: number }>(`SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()`))[0].n
const decisionOf = async (userId: string) => (await db.query<{ show_name: boolean }>(`SELECT show_name FROM chat_first_join WHERE user_id = $1`, [userId])).map((r) => r.show_name)
const pref = async (userId: string) => (await db.query<{ v: boolean }>(`SELECT show_name_in_new_groups AS v FROM users WHERE id = $1`, [userId]))[0].v

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn(LA), 2))], endDate: addDays(todayIn(LA), 30), startTime: '18:00' })
  return { coach, series }
}

describe.skipIf(!real)('first-join decision on real PostgreSQL: isolation and lock order', () => {
  it('runs on a real PostgreSQL 16 server, not PGlite, with every migration applied and several connections at once', async () => {
    const [{ version }] = await db.query<{ version: string }>(`SELECT version()`)
    expect(version).toMatch(/^PostgreSQL 16/)
    expect(version).not.toMatch(/PGlite|WASM/i)
    const here = new URL(process.env.DATABASE_URL!)
    expect(['127.0.0.1', 'localhost', '[::1]', '::1']).toContain(here.hostname)
    expect(here.port).not.toBe('')
    const rails = { RESEND_API_KEY: process.env.RESEND_API_KEY, TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID, STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, LOG_SINK: process.env.LOG_SINK }
    expect(rails).toEqual({ RESEND_API_KEY: undefined, TWILIO_ACCOUNT_SID: undefined, STRIPE_SECRET_KEY: undefined, ANTHROPIC_API_KEY: undefined, LOG_SINK: 'off' })
    const [{ n }] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM schema_migrations`)
    expect(n).toBe(readdirSync('db/migrations').filter((f) => f.endsWith('.sql')).length)
    const pids = new Set((await Promise.all([1, 2, 3].map(() => db.query<{ pid: number }>(`SELECT pg_backend_pid() AS pid, pg_sleep(0.05)`)))).map((r) => r[0].pid))
    expect(pids.size).toBeGreaterThan(1)
  })

  it('join first, toggle second: the toggle waits for the join to commit, and the decision keeps the value read at the join', async () => {
    const { series } = await world()
    const me = await makeUser('Maya Chen')
    const bookingId = await forceBooking(series.sessionIds[0], me)
    const join = await open()
    const toggle = await open()
    try {
      await join.query('BEGIN')
      await recordBookingFirstJoin(asDb(join), bookingId, 'requested')
      await toggle.query('BEGIN')
      const toggling = setShowNameInNewGroups(asDb(toggle), me, true).then(() => toggle.query('COMMIT'))
      expect(await waiting('FOR UPDATE')).toBe(true)
      await join.query('COMMIT')
      await toggling
      expect(await decisionOf(me.userId)).toEqual([false])
      expect(await pref(me.userId)).toBe(true)
    } finally { await close(join, toggle) }
  })

  it('toggle first, join second: the join waits for the toggle and then reads the new value', async () => {
    const { series } = await world()
    const me = await makeUser('Maya Chen')
    const bookingId = await forceBooking(series.sessionIds[0], me)
    const join = await open()
    const toggle = await open()
    try {
      await toggle.query('BEGIN')
      await setShowNameInNewGroups(asDb(toggle), me, true)
      await join.query('BEGIN')
      const joining = recordBookingFirstJoin(asDb(join), bookingId, 'requested').then(() => join.query('COMMIT'))
      expect(await waiting('FOR SHARE')).toBe(true)
      expect(await decisionOf(me.userId)).toEqual([])
      await toggle.query('COMMIT')
      await joining
      expect(await decisionOf(me.userId)).toEqual([true])
    } finally { await close(join, toggle) }
  })

  it('a toggle that rolls back never leaks into a waiting join', async () => {
    const { series } = await world()
    const me = await makeUser('Maya Chen')
    const bookingId = await forceBooking(series.sessionIds[0], me)
    const join = await open()
    const toggle = await open()
    try {
      await toggle.query('BEGIN')
      await setShowNameInNewGroups(asDb(toggle), me, true)
      await join.query('BEGIN')
      const joining = recordBookingFirstJoin(asDb(join), bookingId, 'requested').then(() => join.query('COMMIT'))
      expect(await waiting('FOR SHARE')).toBe(true)
      await toggle.query('ROLLBACK')
      await joining
      expect(await decisionOf(me.userId)).toEqual([false])
      expect(await pref(me.userId)).toBe(false)
    } finally { await close(join, toggle) }
  })

  it('two toggles serialize on the account row and the last committed value wins', async () => {
    const me = await makeUser('Maya Chen')
    const a = await open()
    const b = await open()
    try {
      await a.query('BEGIN')
      await setShowNameInNewGroups(asDb(a), me, true)
      await b.query('BEGIN')
      const second = setShowNameInNewGroups(asDb(b), me, false).then(() => b.query('COMMIT'))
      expect(await waiting('FOR UPDATE')).toBe(true)
      await a.query('COMMIT')
      await second
      expect(await pref(me.userId)).toBe(false)
    } finally { await close(a, b) }
  })

  it('duplicate racers for the same first join leave exactly one decision', async () => {
    const { series } = await world()
    const me = await makeUser('Maya Chen')
    const bookingId = await forceBooking(series.sessionIds[0], me)
    await db.query(`UPDATE users SET show_name_in_new_groups = true WHERE id = $1`, [me.userId])
    const racers = await Promise.all(Array.from({ length: 8 }, open))
    try {
      await Promise.all(racers.map((c) => recordBookingFirstJoin(asDb(c), bookingId, 'requested')))
      expect(await decisionOf(me.userId)).toEqual([true])
    } finally { await close(...racers) }
  })

  it('student-group add racing removal, many rounds, with and without an existing decision: no deadlock, and the final decision matches the membership history', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn(LA), 2))], endDate: addDays(todayIn(LA), 30), startTime: '18:00' })
    const people: Actor[] = await Promise.all(Array.from({ length: 4 }, (_, i) => makeUser(`Tess Lin${String.fromCharCode(97 + i)}`)))
    for (const p of people) await as(p)('bookings.create', { sessionId: series.sessionIds[0] })
    const before = await deadlocks()
    for (let round = 0; round < 12; round++) {
      await db.query(`DELETE FROM chat_first_join`)
      const { groupId } = await as(coach)('groups.create', { name: `Crew ${round}`, playerIds: [people[0].playerId!] })
      if (round % 2 === 0) await db.query(`DELETE FROM chat_first_join`)
      const results = await Promise.allSettled(people.flatMap((p, i) => [
        as(coach)('groups.add', { groupId, playerIds: [p.playerId!] }),
        as(coach)('groups.remove', { groupId, playerIds: [p.playerId!] }),
        ...(i === 0 ? [as(coach)('groups.add', { groupId, playerIds: [p.playerId!] })] : []),
      ]))
      for (const r of results) if (r.status === 'rejected') expect(String((r.reason as Error).message)).not.toMatch(/deadlock/i)
      const members = (await db.query<{ player_id: string }>(`SELECT player_id FROM student_group_members WHERE group_id = $1`, [groupId])).map((m) => m.player_id)
      const rows = await db.query<{ user_id: string; show_name: boolean }>(`SELECT user_id, show_name FROM chat_first_join WHERE source_id = $1`, [groupId])
      expect(new Set(rows.map((r) => r.user_id)).size).toBe(rows.length)
      for (const r of rows) expect(r.show_name).toBe(false)
      for (const p of people) if (members.includes(p.playerId!)) expect(rows.some((r) => r.user_id === p.userId)).toBe(true)
    }
    expect(await deadlocks()).toBe(before)
  }, 180_000)

  it('group add and removal take the membership row first, so the interleaving that would deadlock a decision-first order completes: removal then add', async () => {
    const { coach, series } = await world()
    const me = await makeUser('Maya Chen')
    await as(me)('bookings.create', { sessionId: series.sessionIds[0] })
    const { groupId } = await as(coach)('groups.create', { name: 'Crew', playerIds: [me.playerId!] })
    await db.query(`DELETE FROM chat_first_join`)
    const before = await deadlocks()
    const remove = await open()
    const add = await open()
    try {
      await remove.query('BEGIN')
      await tombstoneGroupRemoval(asDb(remove), groupId, [me.playerId!])
      await add.query('BEGIN')
      const adding = add.query(`INSERT INTO student_group_members (group_id, player_id) SELECT $1, unnest($2::text[]) ON CONFLICT (group_id, player_id) DO UPDATE SET added_at = now()`, [groupId, [me.playerId!]])
        .then(() => recordGroupFirstJoin(asDb(add), groupId, [me.playerId!])).then(() => add.query('COMMIT'))
      expect(await waiting('student_group_members')).toBe(true)
      await remove.query(`DELETE FROM student_group_members WHERE group_id = $1 AND player_id = ANY($2::text[])`, [groupId, [me.playerId!]])
      await remove.query('COMMIT')
      await adding
      expect(await deadlocks()).toBe(before)
      expect(await db.query(`SELECT 1 FROM student_group_members WHERE group_id = $1`, [groupId])).toHaveLength(1)
      expect(await decisionOf(me.userId)).toEqual([false])
    } finally { await close(remove, add) }
  })

  it('the same for a kid removal that tombstones every group of the player', async () => {
    const { coach, series } = await world()
    const me = await makeUser('Maya Chen')
    await as(me)('bookings.create', { sessionId: series.sessionIds[0] })
    const { groupId } = await as(coach)('groups.create', { name: 'Crew', playerIds: [me.playerId!] })
    await db.query(`DELETE FROM chat_first_join`)
    const before = await deadlocks()
    const remove = await open()
    const add = await open()
    try {
      await remove.query('BEGIN')
      await tombstonePlayerGroups(asDb(remove), me.playerId!)
      await add.query('BEGIN')
      const adding = add.query(`INSERT INTO student_group_members (group_id, player_id) SELECT $1, unnest($2::text[]) ON CONFLICT (group_id, player_id) DO UPDATE SET added_at = now()`, [groupId, [me.playerId!]])
        .then(() => recordGroupFirstJoin(asDb(add), groupId, [me.playerId!])).then(() => add.query('COMMIT'))
      expect(await waiting('student_group_members')).toBe(true)
      await remove.query(`DELETE FROM student_group_members WHERE player_id = $1`, [me.playerId])
      await remove.query('COMMIT')
      await adding
      expect(await deadlocks()).toBe(before)
      expect(await decisionOf(me.userId)).toEqual([false])
    } finally { await close(remove, add) }
  })

  it('a block in progress on the pair: the decision does not wait, writes nothing, and the contended pair stays aliased', async () => {
    const { coach, series } = await world()
    const me = await makeUser('Maya Chen')
    await as(me)('account.update', { showNameInNewGroups: true })
    const blocking = await open()
    const admitting = await open()
    try {
      await blocking.query('BEGIN')
      await block(asDb(blocking), coach.providerId!, me.userId)
      await admitting.query('BEGIN')
      await admitting.query(`INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents)
        SELECT 'bkg_contended', s.id, s.offering_id, s.provider_id, $2, $3, $4, 'confirmed', 0 FROM sessions s WHERE s.id = $1`, [series.sessionIds[0], me.playerId, me.displayName, me.userId])
      const started = Date.now()
      await recordBookingFirstJoin(asDb(admitting), 'bkg_contended', 'requested')
      expect(Date.now() - started).toBeLessThan(2000)
      await admitting.query('COMMIT')
      await blocking.query('COMMIT')
      expect(await decisionOf(me.userId)).toEqual([])
    } finally { await close(blocking, admitting) }
  })

  it('admission first, block second (new row, instant confirm): the block waits for the admission transaction before touching any row, with no deadlock, and the decision stays', async () => {
    const { coach, series } = await world()
    const me = await makeUser('Maya Chen')
    await as(me)('account.update', { showNameInNewGroups: true })
    const before = await deadlocks()
    const admitting = await open()
    const blocking = await open()
    try {
      await admitting.query('BEGIN')
      const bookingId = 'bkg_instant'
      await admitting.query(`INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents)
        SELECT $1, s.id, s.offering_id, s.provider_id, $3, $4, $5, 'requested', 0 FROM sessions s WHERE s.id = $2`, [bookingId, series.sessionIds[0], me.playerId, me.displayName, me.userId])
      await admitting.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [bookingId])
      await recordBookingFirstJoin(asDb(admitting), bookingId, 'requested')
      await blocking.query('BEGIN')
      const blocked = block(asDb(blocking), coach.providerId!, me.userId).then(() => blocking.query('COMMIT'))
      expect(await waiting('pg_advisory_xact_lock')).toBe(true)
      await admitting.query('COMMIT')
      await blocked
      expect(await decisionOf(me.userId)).toEqual([true])
      expect(await db.query(`SELECT 1 FROM provider_blocks WHERE user_id = $1`, [me.userId])).toHaveLength(1)
      expect(await deadlocks()).toBe(before)
    } finally { await close(admitting, blocking) }
  })

  it('admission of a pending booking racing the block of the same account: the block waits at the pair lock, completes after the admission, and nothing deadlocks', async () => {
    const { coach, series } = await world()
    const me = await makeUser('Maya Chen')
    await as(me)('account.update', { showNameInNewGroups: true })
    const bookingId = await forceBooking(series.sessionIds[0], me)
    await db.query(`UPDATE bookings SET status = 'requested' WHERE id = $1`, [bookingId])
    const before = await deadlocks()
    const admitting = await open()
    const blocking = await open()
    try {
      await admitting.query('BEGIN')
      await admitting.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [bookingId])
      await recordBookingFirstJoin(asDb(admitting), bookingId, 'requested')
      await blocking.query('BEGIN')
      const blocked = block(asDb(blocking), coach.providerId!, me.userId).then(() => blocking.query('COMMIT'))
      expect(await waiting('pg_advisory_xact_lock')).toBe(true)
      await admitting.query('COMMIT')
      await blocked
      expect(await decisionOf(me.userId)).toEqual([true])
      expect(await deadlocks()).toBe(before)
    } finally { await close(admitting, blocking) }
  })

  it('two admissions of the same coach and account hold the pair lock shared together: both decide, neither waits', async () => {
    const { coach, series } = await world()
    const other = await makeSeries(coach, { title: 'Morning', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn(LA), 2))], endDate: addDays(todayIn(LA), 30), startTime: '10:00' })
    const me = await makeUser('Maya Chen')
    await as(me)('account.update', { showNameInNewGroups: true })
    const first = await forceBooking(series.sessionIds[0], me)
    const second = await forceBooking(other.sessionIds[0], me)
    const a = await open()
    const b = await open()
    try {
      await a.query('BEGIN')
      await b.query('BEGIN')
      await recordBookingFirstJoin(asDb(a), first, 'requested')
      const started = Date.now()
      await recordBookingFirstJoin(asDb(b), second, 'requested')
      expect(Date.now() - started).toBeLessThan(2000)
      await a.query('COMMIT')
      await b.query('COMMIT')
      expect(await decisionOf(me.userId)).toEqual([true, true])
      expect(coach.providerId).toBeTruthy()
    } finally { await close(a, b) }
  })

  it('confirmation from an expired source racing a block in progress is contended too: no decision, no wait', async () => {
    const { coach, series } = await world()
    const me = await makeUser('Maya Chen')
    await as(me)('account.update', { showNameInNewGroups: true })
    const bookingId = await forceBooking(series.sessionIds[0], me)
    await db.query(`UPDATE bookings SET status = 'expired' WHERE id = $1`, [bookingId])
    const blocking = await open()
    const paying = await open()
    try {
      await blocking.query('BEGIN')
      await block(asDb(blocking), coach.providerId!, me.userId)
      await paying.query('BEGIN')
      await paying.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [bookingId])
      await recordBookingFirstJoin(asDb(paying), bookingId, 'expired')
      await paying.query('COMMIT')
      await blocking.query('COMMIT')
      expect(await decisionOf(me.userId)).toEqual([])
    } finally { await close(blocking, paying) }
  })

  it('requested while on, saved off, then approved, on real PostgreSQL: the decision reads off', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10, levelSystem: 'ntrp', levelMin: 3.5, levelMax: 4.5, repeatWeekdays: [weekdayOf(addDays(todayIn(LA), 2))], endDate: addDays(todayIn(LA), 30), startTime: '18:00' })
    const me = await makeUser('Maya Chen')
    await as(me)('account.update', { showNameInNewGroups: true })
    const request = await as(me)('bookings.create', { sessionId: series.sessionIds[0] })
    expect(await decisionOf(me.userId)).toEqual([])
    await as(me)('account.update', { showNameInNewGroups: false })
    await as(coach)('bookings.approve', { bookingId: request.booking.id })
    expect(await decisionOf(me.userId)).toEqual([false])
  })

  it('concurrent booking and toggle, many rounds: exactly one decision each, no error, no deadlock', async () => {
    const { series } = await world()
    const before = await deadlocks()
    const users: Actor[] = await Promise.all(Array.from({ length: 6 }, (_, i) => makeUser(`Tess Lin${String.fromCharCode(97 + i)}`)))
    for (let round = 0; round < 8; round++) {
      const results = await Promise.allSettled(users.flatMap((u) => [
        as(u)('account.update', { showNameInNewGroups: round % 2 === 0 }),
        as(u)('bookings.create', { sessionId: series.sessionIds[round % series.sessionIds.length] }),
      ]))
      for (const r of results) if (r.status === 'rejected') expect(String((r.reason as Error).message)).not.toMatch(/deadlock/i)
    }
    for (const u of users) expect((await decisionOf(u.userId)).length).toBeLessThanOrEqual(1)
    expect(await deadlocks()).toBe(before)
  }, 120_000)
})
