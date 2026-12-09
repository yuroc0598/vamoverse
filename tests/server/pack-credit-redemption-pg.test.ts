import { Client } from 'pg'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, type Db } from '@/server/db'
import { newId } from '@/server/ids'
import { takePrepaidLesson } from '@/server/modules/bookings/prepaid'
import { requireSession } from '@/server/modules/schedule/sessions'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const isolated = process.env.PACK_CREDIT_PG_ISOLATED === '1'
const unavailable = { status: 409, details: { reason: 'prepaid_unavailable' } }

async function open() {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL, lock_timeout: 12_000, statement_timeout: 20_000 })
  await client.connect()
  return client
}

const asDb = (client: Client): Db => ({ query: async <T,>(text: string, params?: unknown[]) => (await client.query(text, params)).rows as T[] })
const rollback = async (client: Client) => { await client.query('ROLLBACK').catch(() => undefined) }

async function fixture(count: number) {
  const coach = await makeProvider('Alex', { hitting: true })
  const holder = await makeUser('Maya')
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const session = async (kind: 'group' | 'hitting', startTime: string) => (await makeSeries(coach, {
    kind, capacity: 3, startDate: inDays(4), startTime, priceCents: 4000, methods: ['venmo'], acceptsCredits: true,
  })).sessionIds[0]
  const sessions = [await session('hitting', '10:00'), await session('group', '12:00')] as const
  const packageId = newId('pkg')
  await db.query(`INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes)
    VALUES ($1, $2, 'Race fixture pack', 1, 4000, ARRAY['group','hitting'], 60)`, [packageId, coach.providerId])
  const purchaseIds = Array.from({ length: count }, () => newId('pkp'))
  for (const [index, id] of purchaseIds.entries()) {
    await db.query(`INSERT INTO package_purchases
      (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, status, expires_at)
      VALUES ($1, $2, $3, $4, ARRAY['group','hitting'], 1, 60, 'active', CASE WHEN $5::boolean THEN now() + interval '7 days' END)`,
    [id, packageId, coach.providerId, holder.userId, index === 0])
  }
  return { coach, holder, sessions, purchaseIds }
}

async function used(purchaseIds: string[]) {
  return (await db.query<{ used: number }>(`SELECT credits_used AS used FROM package_purchases WHERE id = ANY($1::text[])
    ORDER BY expires_at NULLS LAST, id`, [purchaseIds])).map((row) => row.used)
}

async function expectRowWait(waiter: number, owner: number) {
  await vi.waitFor(async () => {
    const rows = await db.query(`SELECT pid FROM pg_stat_activity
      WHERE pid = $1 AND wait_event_type = 'Lock' AND $2::int = ANY(pg_blocking_pids(pid))
        AND query ILIKE 'SELECT id FROM package_purchases%FOR UPDATE'`, [waiter, owner])
    expect(rows, 'the second SELECT FOR UPDATE must already be waiting on the first spend').toHaveLength(1)
  }, { timeout: 5000, interval: 20 })
}

async function overlappingSpends(count: number) {
  const { holder, sessions, purchaseIds } = await fixture(count)
  const [hitting, group] = await Promise.all(sessions.map((id) => requireSession(db, id)))
  const first = await open()
  try {
    const second = await open()
    let waiting: Promise<PromiseSettledResult<string>[]> | undefined
    try {
      const firstPid = (await first.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid
      const secondPid = (await second.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid
      expect(firstPid).not.toBe(secondPid)
      await first.query('BEGIN ISOLATION LEVEL READ COMMITTED')
      await second.query('BEGIN ISOLATION LEVEL READ COMMITTED')
      expect(await takePrepaidLesson(asDb(first), holder.userId, hitting)).toBe(purchaseIds[0])
      waiting = Promise.allSettled([takePrepaidLesson(asDb(second), holder.userId, group)])
      await expectRowWait(secondPid, firstPid)
      await first.query('COMMIT')
      const [result] = await waiting
      if (result.status === 'fulfilled') await second.query('COMMIT')
      else await rollback(second)
      return { result, purchaseIds }
    } finally {
      await rollback(first)
      await waiting
      await rollback(second)
      await second.end()
    }
  } finally {
    await first.end()
  }
}

async function concurrentBookings(count: number) {
  const { coach, holder, sessions, purchaseIds } = await fixture(count)
  const booking = (sessionId: string) => as(holder)('bookings.create', { sessionId, useCredit: true })
  const gate = await open()
  let waiting: Promise<PromiseSettledResult<Awaited<ReturnType<typeof booking>>>[]> | undefined
  try {
    await gate.query('BEGIN')
    await gate.query('SELECT pg_advisory_xact_lock(hashtext($1))', [coach.providerId])
    waiting = Promise.allSettled(sessions.map(booking))
    await vi.waitFor(async () => {
      const queued = (await gate.query(`SELECT DISTINCT waiting.pid FROM pg_locks held JOIN pg_locks waiting
        ON waiting.locktype = held.locktype AND waiting.database = held.database AND waiting.classid = held.classid
          AND waiting.objid = held.objid AND waiting.objsubid = held.objsubid
        WHERE held.pid = pg_backend_pid() AND held.locktype = 'advisory' AND held.granted AND NOT waiting.granted`)).rows
      expect(queued, 'both booking transactions must queue on the same provider lock before release').toHaveLength(2)
    }, { timeout: 5000, interval: 20 })
    expect(await used(purchaseIds)).toEqual(purchaseIds.map(() => 0))
    await gate.query('COMMIT')
    return { outcomes: await waiting, sessions, purchaseIds }
  } finally {
    await rollback(gate)
    await waiting
    await gate.end()
  }
}

describe.skipIf(!isolated)('pack credits on disposable PostgreSQL', () => {
  beforeAll(async () => {
    if (!process.env.TEST_DATABASE_URL || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL) {
      throw new Error('Pack credit races require an explicit disposable TEST_DATABASE_URL')
    }
    const [server] = await db.query<{ version: string; name: string; localSocket: boolean; listen: string; isolation: string }>(`SELECT version(), current_database() AS name,
      inet_server_addr() IS NULL AS "localSocket", current_setting('listen_addresses') AS listen,
      current_setting('default_transaction_isolation') AS isolation`)
    expect(server).toMatchObject({ version: /^PostgreSQL \d/, name: /^vamo_pack_credit_[a-z0-9_]+$/, localSocket: true, listen: '', isolation: 'read committed' })
    expect(server.version).not.toMatch(/PGlite|WASM|emscripten/i)
  })
  beforeEach(resetDb)

  it('rechecks an exhausted credit after a row-lock wait and refuses without overdraw', async () => {
    const { result, purchaseIds } = await overlappingSpends(1)
    expect(result).toMatchObject({ status: 'rejected', reason: unavailable })
    expect(await used(purchaseIds)).toEqual([1])
  }, 30000)

  it('continues past the exhausted first purchase after a row-lock wait and spends the second', async () => {
    const { result, purchaseIds } = await overlappingSpends(2)
    expect(result).toEqual({ status: 'fulfilled', value: purchaseIds[1] })
    expect(await used(purchaseIds)).toEqual([1, 1])
  }, 30000)

  it.each([1, 2])('queues two single-player bookings on the same provider and confirms exactly %i with credit', async (count) => {
    const { outcomes, sessions, purchaseIds } = await concurrentBookings(count)
    const matched = outcomes.flatMap((result, index) => {
      if (result.status === 'rejected') {
        expect(result.reason).toMatchObject(unavailable)
        return []
      }
      expect(result.value).toMatchObject({ booking: { sessionId: sessions[index], status: 'confirmed', paymentStatus: 'credit', payMethod: null }, checkoutUrl: null })
      return [{ id: result.value.booking.id, sessionId: sessions[index], purchaseId: result.value.booking.packagePurchaseId }]
    })
    expect(matched).toHaveLength(count)
    expect(matched.map((row) => row.purchaseId).sort()).toEqual([...purchaseIds].sort())
    expect(await used(purchaseIds)).toEqual(purchaseIds.map(() => 1))
    const rows = await db.query(`SELECT id, session_id AS "sessionId", package_purchase_id AS "purchaseId" FROM bookings
      WHERE session_id = ANY($1::text[])`, [sessions])
    expect(rows).toHaveLength(count)
    expect(rows).toEqual(expect.arrayContaining(matched))
    expect(await db.query('SELECT id FROM payments')).toEqual([])
  }, 30000)
})
