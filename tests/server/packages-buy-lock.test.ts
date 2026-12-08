import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

const gate = vi.hoisted(() => ({ before: null as null | (() => Promise<void>) }))
vi.mock('@/server/db', async (load) => {
  const real = await load<typeof import('@/server/db')>()
  return { ...real, tx: async (fn: Parameters<typeof real.tx>[0]) => { const hook = gate.before; gate.before = null; if (hook) await hook(); return real.tx(fn) } }
})

beforeEach(async () => { gate.before = null; await resetDb() })

async function coachWithPack(kinds: string[] = ['group'], duration: number | null = null) {
  const coach = await makeProvider('Alex', { hitting: true })
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const id = newId('pkg')
  await db.query(`INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes) VALUES ($1, $2, 'Group pack', 4, 8000, $3, $4)`, [id, coach.providerId, kinds, duration])
  return { coach, id }
}
const count = async (table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0].n
const refusal = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.message}`)

describe('packages.buy decides on the locked row inside the purchase transaction', () => {
  it('a pack hidden after Buy started but before its transaction is refused with the normal 404 and writes no purchase and no payment', async () => {
    const { id } = await coachWithPack()
    const maya = await makeUser('Maya')
    gate.before = async () => { await db.query(`UPDATE packages SET active = false WHERE id = $1`, [id]) }
    expect(await refusal(as(maya)('packages.buy', { packageId: id }))).toBe('404:Package not found.')
    expect(await count('package_purchases')).toBe(0)
    expect(await count('payments')).toBe(0)
  })

  it('terms changed in that window are what is sold: the purchase and the checkout amount come from the locked row', async () => {
    const { id } = await coachWithPack(['group'], null)
    const maya = await makeUser('Maya')
    gate.before = async () => { await db.query(`UPDATE packages SET price_cents = 9500, credits = 6 WHERE id = $1`, [id]) }
    const { checkoutUrl } = await as(maya)('packages.buy', { packageId: id }) as { checkoutUrl: string }
    const [purchase] = await db.query<{ credits_total: number; kinds: string[] }>(`SELECT credits_total, kinds FROM package_purchases`)
    const [payment] = await db.query<{ amount_cents: number }>(`SELECT amount_cents FROM payments WHERE purpose = 'package'`)
    expect(purchase).toMatchObject({ credits_total: 6, kinds: ['group'] })
    expect(payment.amount_cents).toBe(9500)
    await payCheckout(checkoutUrl)
    expect((await db.query<{ status: string }>(`SELECT status FROM package_purchases`))[0].status).toBe('active')
  })

  it('a pack that became unusable in that window (private pack losing its length) is a 409 and writes nothing', async () => {
    const { id } = await coachWithPack(['private'], 60)
    const maya = await makeUser('Maya')
    gate.before = async () => { await db.query(`UPDATE packages SET duration_minutes = NULL WHERE id = $1`, [id]) }
    expect(await refusal(as(maya)('packages.buy', { packageId: id }))).toBe('409:This prepaid pack is no longer offered.')
    expect(await count('package_purchases')).toBe(0)
    expect(await count('payments')).toBe(0)
  })

  it('an open checkout created before the hide still activates and redeems; the hide only blocks the next sale', async () => {
    const { id } = await coachWithPack()
    const maya = await makeUser('Maya')
    const { checkoutUrl } = await as(maya)('packages.buy', { packageId: id }) as { checkoutUrl: string }
    await db.query(`UPDATE packages SET active = false WHERE id = $1`, [id])
    await payCheckout(checkoutUrl)
    expect((await db.query<{ status: string }>(`SELECT status FROM package_purchases`))[0].status).toBe('active')
    expect(await refusal(as(await makeUser('Sam'))('packages.buy', { packageId: id }))).toBe('404:Package not found.')
  })
})
