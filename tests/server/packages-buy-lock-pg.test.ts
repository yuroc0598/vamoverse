import { Client } from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const real = Boolean(process.env.TEST_DATABASE_URL)
const open: Client[] = []

beforeEach(async () => { if (real) await resetDb() })
afterEach(async () => { for (const c of open.splice(0)) { await c.query('ROLLBACK').catch(() => undefined); await c.end().catch(() => undefined) } })

const connect = async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL })
  await c.connect()
  open.push(c)
  return c
}

async function waiting(pattern: string) {
  for (let i = 0; i < 200; i++) {
    const rows = await db.query(`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE $1 AND pid <> pg_backend_pid()`, [pattern])
    if (rows.length) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`nothing is waiting on a lock for ${pattern}`)
}

async function fixture() {
  const coach = await makeProvider('Alex', { hitting: true })
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const id = newId('pkg')
  await db.query(`INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes) VALUES ($1, $2, 'Group pack', 4, 8000, ARRAY['group']::text[], NULL)`, [id, coach.providerId])
  return { id, maya: await makeUser('Maya') }
}
const count = async (table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0].n
const outcome = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.message}`)

describe.skipIf(!real)('packages.buy against a concurrent hide on real PostgreSQL (two connections)', () => {
  it('hide commits first: Buy waits on the package row, then refuses with 404 and writes no purchase and no payment', async () => {
    const { id, maya } = await fixture()
    const hider = await connect()
    await hider.query('BEGIN')
    await hider.query(`UPDATE packages SET active = false WHERE id = $1`, [id])
    const buy = outcome(as(maya)('packages.buy', { packageId: id }))
    await waiting('%FROM packages k WHERE k.id = $1 FOR SHARE%')
    expect(await count('package_purchases')).toBe(0)
    await hider.query('COMMIT')
    expect(await buy).toBe('404:Package not found.')
    expect(await count('package_purchases')).toBe(0)
    expect(await count('payments')).toBe(0)
  })

  it('purchase holds the package row first: the hide waits for it, the purchase and its checkout finish, then the hide lands', async () => {
    const { id, maya } = await fixture()
    const blocker = await connect()
    await blocker.query('BEGIN')
    await blocker.query('LOCK TABLE package_purchases IN ACCESS EXCLUSIVE MODE')
    const buy = outcome(as(maya)('packages.buy', { packageId: id }))
    await waiting('%INSERT INTO package_purchases%')
    const hider = await connect()
    let hidden = false
    const hide = hider.query(`UPDATE packages SET active = false WHERE id = $1`, [id]).then(() => { hidden = true })
    await waiting('UPDATE packages SET active = false%')
    expect(hidden).toBe(false)
    await blocker.query('ROLLBACK')
    expect(await buy).toBe('ok')
    await hide
    expect(hidden).toBe(true)
    expect(await count('package_purchases')).toBe(1)
    expect((await db.query<{ status: string; kinds: string[]; credits_total: number }>(`SELECT status, kinds, credits_total FROM package_purchases`))[0]).toEqual({ status: 'pending', kinds: ['group'], credits_total: 4 })
    expect((await db.query<{ amount_cents: number }>(`SELECT amount_cents FROM payments WHERE purpose = 'package'`))[0].amount_cents).toBe(8000)
    expect((await db.query<{ active: boolean }>(`SELECT active FROM packages WHERE id = $1`, [id]))[0].active).toBe(false)
    expect(await outcome(as(await makeUser('Sam'))('packages.buy', { packageId: id }))).toBe('404:Package not found.')
  })

  it('many buyers racing one hide: every purchase that exists was made before the hide, and none is made after it', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDb()
      const { id } = await fixture()
      const buyers = await Promise.all(['A', 'B', 'C', 'D'].map((n) => makeUser(`Buyer ${n}`)))
      const hide = db.query(`UPDATE packages SET active = false WHERE id = $1`, [id])
      const results = await Promise.all(buyers.map((b) => outcome(as(b)('packages.buy', { packageId: id }))))
      await hide
      for (const r of results) expect(['ok', '404:Package not found.']).toContain(r)
      expect(await count('package_purchases')).toBe(results.filter((r) => r === 'ok').length)
      expect(await count('payments')).toBe(results.filter((r) => r === 'ok').length)
    }
  })
})
