import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import type { Db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const real = Boolean(process.env.TEST_DATABASE_URL)
const LA = 'America/Los_Angeles'

const gate = vi.hoisted(() => ({ wrap: null as null | ((t: Db) => Db) }))

vi.mock('@/server/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/server/db')>()
  return {
    ...original,
    tx: async <T,>(fn: (t: Db) => Promise<T>): Promise<T> => {
      const wrap = gate.wrap
      gate.wrap = null
      return original.tx((t) => fn(wrap ? wrap(t) : t))
    },
  }
})

const { db } = await import('@/server/db')

beforeEach(async () => {
  gate.wrap = null
  if (real) await resetDb()
})
afterEach(() => { gate.wrap = null })

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function pausedAfter(pattern: RegExp, label: string) {
  let release!: () => void
  let reached!: () => void
  const opened = new Promise<void>((resolve) => { release = resolve })
  const arrived = Promise.race([
    new Promise<void>((resolve) => { reached = resolve }),
    sleep(8000).then(() => { throw new Error(`the transaction never reached the pause point: ${label}`) }),
  ])
  let fired = false
  const wrap = (t: Db): Db => ({
    query: (async (text: string, params?: unknown[]) => {
      const rows = await t.query(text, params as never)
      if (!fired && pattern.test(text)) {
        fired = true
        reached()
        await opened
      }
      return rows
    }) as Db['query'],
  })
  return { wrap, arrived, release }
}

async function lockWaiters(): Promise<number> {
  const rows = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`)
  return rows[0].n
}

const decisionsOf = async (userId: string, offeringId: string) =>
  (await db.query<{ showName: boolean }>(`SELECT show_name AS "showName" FROM chat_first_join WHERE user_id = $1 AND kind = 'offering' AND source_id = $2`, [userId, offeringId])).map((r) => r.showName)
const statusesOf = async (userId: string, offeringId: string) =>
  (await db.query<{ status: string }>(`SELECT status FROM bookings WHERE booked_by_user_id = $1 AND offering_id = $2 ORDER BY created_at`, [userId, offeringId])).map((r) => r.status)
const blocksOf = async (userId: string) =>
  (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM provider_blocks WHERE user_id = $1`, [userId]))[0].n
const preferenceOf = async (userId: string) =>
  (await db.query<{ v: boolean }>(`SELECT show_name_in_new_groups AS v FROM users WHERE id = $1`, [userId]))[0].v

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const day = weekdayOf(addDays(todayIn(LA), 2))
  const clinic = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [day], endDate: addDays(todayIn(LA), 30), startTime: '18:00' })
  const other = await makeSeries(coach, { title: 'Second clinic', audience: 'all', capacity: 10, repeatWeekdays: [day], endDate: addDays(todayIn(LA), 30), startTime: '19:30' })
  const intro = await makeSeries(coach, { title: 'Intro clinic', audience: 'all', capacity: 10, repeatWeekdays: [day], endDate: addDays(todayIn(LA), 30), startTime: '17:00' })
  const me = await makeUser('Maya Chen')
  await as(me)('bookings.create', { sessionId: intro.sessionIds[0] })
  const thread = (await as(coach)('messages.start', { playerId: me.playerId })).threadId
  await as(me)('account.update', { showNameInNewGroups: true })
  return { coach, clinic, other, me, thread }
}

const PROVIDER_READ = /SELECT user_id AS "userId" FROM providers WHERE id = \$1/
const PAIR_LOCK = /pg_try_advisory_xact_lock_shared/
const BLOCK_RECHECK = /SELECT 1 FROM provider_blocks WHERE provider_id = \$1 AND user_id = \$2/
const BLOCK_INSERT = /INSERT INTO provider_blocks/

async function finish(w: Awaited<ReturnType<typeof world>>, decisions: boolean[]) {
  const { coach, clinic, other, me, thread } = w
  await as(me)('account.update', { showNameInNewGroups: false })
  expect(await preferenceOf(me.userId)).toBe(false)
  await as(coach)('messages.unblock', { threadId: thread })
  expect(await blocksOf(me.userId)).toBe(0)
  expect(await decisionsOf(me.userId, clinic.offering.id)).toEqual(decisions)
  await as(me)('bookings.create', { sessionId: other.sessionIds[0] })
  expect(await decisionsOf(me.userId, other.offering.id)).toEqual([false])
  expect(await decisionsOf(me.userId, clinic.offering.id)).toEqual(decisions)
}

describe.skipIf(!real)('a coach block racing a booking admission, on real PostgreSQL through the real commands', () => {
  it('block committed before the admission takes its pair lock: no decision, the admission proceeds aliased; Off then unblock revives nothing', async () => {
    const w = await world()
    const { coach, clinic, me, thread } = w
    const pause = pausedAfter(PROVIDER_READ, 'before the pair lock')
    gate.wrap = pause.wrap
    const booking = as(me)('bookings.create', { sessionId: clinic.sessionIds[0] })
    booking.catch(() => undefined)
    await pause.arrived
    expect(await decisionsOf(me.userId, clinic.offering.id)).toEqual([])
    await as(coach)('messages.block', { threadId: thread })
    expect(await blocksOf(me.userId)).toBe(1)
    pause.release()
    await booking
    expect(await statusesOf(me.userId, clinic.offering.id)).toEqual(['confirmed'])
    expect(await decisionsOf(me.userId, clinic.offering.id)).toEqual([])
    await finish(w, [])
  }, 60000)

  it.each([
    ['right after it holds the pair lock', PAIR_LOCK],
    ['right after the block re-read under that lock', BLOCK_RECHECK],
  ] as const)('admission first, paused %s: the block queues behind it, the decision keeps the join-time value, Off then unblock never rewrites it', async (label, pattern) => {
    const w = await world()
    const { coach, clinic, me, thread } = w
    const pause = pausedAfter(pattern, label)
    gate.wrap = pause.wrap
    const booking = as(me)('bookings.create', { sessionId: clinic.sessionIds[0] })
    booking.catch(() => undefined)
    await pause.arrived
    const blocking = as(coach)('messages.block', { threadId: thread })
    blocking.catch(() => undefined)
    const seen = await Promise.race([blocking.then(() => 'committed' as const), sleep(1500).then(() => 'waiting' as const)])
    expect(seen).toBe('waiting')
    expect(await lockWaiters()).toBeGreaterThan(0)
    expect(await blocksOf(me.userId)).toBe(0)
    pause.release()
    await booking
    await blocking
    expect(await blocksOf(me.userId)).toBe(1)
    expect(await statusesOf(me.userId, clinic.offering.id)).toEqual(['confirmed'])
    expect(await decisionsOf(me.userId, clinic.offering.id)).toEqual([true])
    await finish(w, [true])
  }, 60000)

  it('block in progress when the admission asks for the pair lock: no decision, the admission is not refused or stalled; Off then unblock revives nothing', async () => {
    const w = await world()
    const { coach, clinic, me, thread } = w
    const pause = pausedAfter(BLOCK_INSERT, 'block holding the pair lock')
    gate.wrap = pause.wrap
    const blocking = as(coach)('messages.block', { threadId: thread })
    blocking.catch(() => undefined)
    await pause.arrived
    const admitted = await Promise.race([as(me)('bookings.create', { sessionId: clinic.sessionIds[0] }).then(() => 'done' as const), sleep(8000).then(() => 'stalled' as const)])
    expect(admitted).toBe('done')
    expect(await statusesOf(me.userId, clinic.offering.id)).toEqual(['confirmed'])
    expect(await decisionsOf(me.userId, clinic.offering.id)).toEqual([])
    pause.release()
    await blocking
    expect(await blocksOf(me.userId)).toBe(1)
    expect(await decisionsOf(me.userId, clinic.offering.id)).toEqual([])
    await finish(w, [])
  }, 60000)
})
