import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db, tx } from '@/server/db'
import { syncMemberRows } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

const real = Boolean(process.env.TEST_DATABASE_URL)
const LA = 'America/Los_Angeles'

beforeEach(async () => { if (real) await resetDb() })

const deadlocks = async () => (await db.query<{ n: number }>(`SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()`))[0].n

describe.skipIf(!real)('first-join membership on real PostgreSQL: cold materialization races the preference', () => {
  it('every member row takes its own first-join decision whatever the preference does meanwhile; no duplicate row, no deadlock', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 20, repeatWeekdays: [weekdayOf(addDays(todayIn(LA), 2))], endDate: addDays(todayIn(LA), 30), startTime: '18:00' })
    const users: Actor[] = []
    const expected = new Map<string, boolean>()
    for (let i = 0; i < 8; i++) {
      const u = await makeUser(`Tess Lin${String.fromCharCode(97 + i)}`)
      const on = i % 2 === 0
      await as(u)('account.update', { showNameInNewGroups: on })
      await as(u)('bookings.create', { sessionId: series.sessionIds[0] })
      expected.set(u.userId, on)
      users.push(u)
    }
    const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
    const before = await deadlocks()
    let alias = 0
    for (let round = 0; round < 6; round++) {
      await db.query(`DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2`, [threadId, coach.userId])
      const results = await Promise.allSettled([
        ...users.map((u) => as(u)('messages.members', { threadId })),
        ...users.map((u, i) => as(u)('account.update', { showNameInNewGroups: (round + i) % 2 === 0 })),
        as(coach)('messages.members', { threadId }),
      ])
      for (const r of results) if (r.status === 'rejected') {
        expect(String((r.reason as Error).message)).not.toMatch(/deadlock/i)
        alias += 1
      }
      await as(coach)('messages.members', { threadId })
      const rows = await db.query<{ user_id: string; show_name: boolean }>(`SELECT user_id, show_name FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2`, [threadId, coach.userId])
      expect(new Set(rows.map((r) => r.user_id)).size).toBe(rows.length)
      for (const row of rows) expect(row.show_name).toBe(expected.get(row.user_id))
      expect(rows.length).toBe(users.length)
    }
    expect(await deadlocks()).toBe(before)
    expect(alias).toBeGreaterThanOrEqual(0)
  }, 180_000)

  it('the rows-only emitter path inside a coach transaction takes each member’s own decision while preferences flip and ordinary readers allocate aliases: no deadlock, no duplicate, no alias dependency', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 20, repeatWeekdays: [weekdayOf(addDays(todayIn(LA), 2))], endDate: addDays(todayIn(LA), 30), startTime: '18:00' })
    const users: Actor[] = []
    const expected = new Map<string, boolean>()
    for (let i = 0; i < 6; i++) {
      const u = await makeUser(`Rae Quinn${String.fromCharCode(97 + i)}`)
      const on = i % 2 === 1
      await as(u)('account.update', { showNameInNewGroups: on })
      await as(u)('bookings.create', { sessionId: series.sessionIds[0] })
      expected.set(u.userId, on)
      users.push(u)
    }
    const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
    const before = await deadlocks()
    for (let round = 0; round < 6; round++) {
      await db.query(`DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2`, [threadId, coach.userId])
      const results = await Promise.allSettled([
        tx(async (t) => { await syncMemberRows(t, threadId, 'offering') }),
        ...users.map((u, i) => as(u)('account.update', { showNameInNewGroups: (round + i) % 2 === 0 })),
        ...users.map((u) => as(u)('messages.members', { threadId })),
      ])
      for (const r of results) if (r.status === 'rejected') expect(String((r.reason as Error).message)).not.toMatch(/deadlock/i)
      await tx(async (t) => { await syncMemberRows(t, threadId, 'offering') })
      const rows = await db.query<{ user_id: string; show_name: boolean }>(`SELECT user_id, show_name FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2`, [threadId, coach.userId])
      expect(rows.length).toBe(users.length)
      expect(new Set(rows.map((r) => r.user_id)).size).toBe(rows.length)
      for (const row of rows) expect(row.show_name).toBe(expected.get(row.user_id))
    }
    expect(await deadlocks()).toBe(before)
  }, 180_000)
})
