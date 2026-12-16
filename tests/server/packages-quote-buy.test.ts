import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { seed } from '../../scripts/seed-data'
import { loadActor } from '@/server/modules/users/accounts'
import { runAs } from '@/server/commands/run'
import { resetDb } from '../helpers/db'

function env() {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', '2026-12-01T00:25:00Z')
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('packages quote + buy with method (210 shared Pay sheet)', () => {
  it('quotes pay options, suggested method and the coach pay details', async () => {
    env()
    const [a] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'alex@demo.vamoverse.app'`)
    const alex = (await loadActor(db, a.id))!
    await runAs(alex)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@demo.vamoverse.app', takesCash: true })
    const pack = await runAs(alex)('packages.save', { name: '5 hitting sessions', credits: 5, priceCents: 27500, durationMinutes: 90, kinds: ['hitting'] }) as unknown as { id: string }
    const [m] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const maya = (await loadActor(db, m.id))!
    const quote = await runAs(maya)('packages.quote', { packageId: pack.id }) as unknown as {
      package: { name: string }; payOptions: { method: string; totalCents: number }[]; suggestedMethod: string | null;
      payHow: { venmoHandle: string | null; zelleContact: string | null } }
    expect(quote.package.name).toBe('5 hitting sessions')
    expect(quote.payOptions.map((o) => o.method).sort()).toEqual(['card', 'cash', 'venmo', 'zelle'])
    expect(quote.suggestedMethod).toBe('card')
    expect(quote.payHow.venmoHandle).toBe('alex-tennis')
    expect(quote.payHow.zelleContact).toBe('alex@demo.vamoverse.app')
  }, 300_000)

  it('buys with venmo or cash: active pack, recorded method, confirmation message, no checkout', async () => {
    env()
    const [a] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'alex@demo.vamoverse.app'`)
    const alex = (await loadActor(db, a.id))!
    await runAs(alex)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@demo.vamoverse.app', takesCash: true })
    const pack = await runAs(alex)('packages.save', { name: '5 hitting sessions', credits: 5, priceCents: 27500, durationMinutes: 90, kinds: ['hitting'] }) as unknown as { id: string }
    const [m] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const maya = (await loadActor(db, m.id))!
    const bought = await runAs(maya)('packages.buy', { packageId: pack.id, method: 'venmo' }) as unknown as { purchase: { id: string }; checkoutUrl: string | null; message: string }
    expect(bought.checkoutUrl).toBeNull()
    expect(bought.message).toBe('Thanks. Alex is told you sent $275.')
    const zelle = await runAs(maya)('packages.buy', { packageId: pack.id, method: 'zelle' }) as unknown as { message: string }
    expect(zelle.message).toBe('Thanks. Alex is told you sent $275.')
    const [row] = await db.query<{ status: string; method: string | null }>(
      `SELECT status, pay_method AS method FROM package_purchases WHERE id = $1`, [bought.purchase.id])
    expect(row).toMatchObject({ status: 'pending', method: 'venmo' })
    const cash = await runAs(maya)('packages.buy', { packageId: pack.id, method: 'cash' }) as unknown as { message: string }
    expect(cash.message).toBe('Pay Alex at your next session.')
    const card = await runAs(maya)('packages.buy', { packageId: pack.id, method: 'card' }) as unknown as { checkoutUrl: string | null }
    expect(typeof card.checkoutUrl).toBe('string')
    const legacy = await runAs(maya)('packages.buy', { packageId: pack.id }) as unknown as { checkoutUrl: string | null }
    expect(typeof legacy.checkoutUrl).toBe('string')
  }, 300_000)
})
