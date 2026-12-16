import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { seed } from '../../scripts/seed-data'
import { loadActor } from '@/server/modules/users/accounts'
import { runAs } from '@/server/commands/run'
import { as } from '../helpers/run'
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

describe('packages.delete (278 Delete pack)', () => {
  it('takes the pack off sale and out of every list; sold packs keep credits and redemption', async () => {
    env()
    const [a] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'sam@demo.vamoverse.app'`)
    const sam = (await loadActor(db, a.id))!
    const pack = await runAs(sam)('packages.save', { name: '5 hitting sessions', credits: 5, priceCents: 27500, durationMinutes: 90, kinds: ['hitting'] }) as unknown as { id: string }
    await runAs(sam)('payHow.update', { venmoHandle: 'sam-okafor' })
    const [m] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const maya = (await loadActor(db, m.id))!
    const bought = await runAs(maya)('packages.buy', { packageId: pack.id, method: 'venmo' }) as unknown as { purchase: { id: string } }
    await runAs(sam)('packages.markPaid', { purchaseId: bought.purchase.id })
    const del = await runAs(sam)('packages.delete', { packageId: pack.id }) as unknown as { deleted: boolean }
    expect(del).toEqual({ deleted: true })
    const listed = await runAs(sam)('packages.list', {}) as unknown as { id: string }[]
    expect(listed.some((p) => p.id === pack.id)).toBe(false)
    const [slug] = await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE user_id = $1`, [a.id])
    const pub = await as(null)('packages.public', { slug: slug.slug }) as unknown as { id: string }[]
    expect(pub.some((p) => p.id === pack.id)).toBe(false)
    await expect(runAs(maya)('packages.quote', { packageId: pack.id })).rejects.toMatchObject({ code: 'not_found' })
    await expect(runAs(maya)('packages.buy', { packageId: pack.id, method: 'venmo' })).rejects.toMatchObject({ code: 'not_found' })
    const { lockUsableCredit, spendCredit, creditBalance } = await import('@/server/modules/packages/packages')
    const usable = await lockUsableCredit(db, maya.userId, sam.providerId!, { kind: 'hitting', durationMinutes: 90 })
    expect(usable).toBe(bought.purchase.id)
    await spendCredit(db, bought.purchase.id)
    expect(await creditBalance(db, maya.userId, sam.providerId!, { kind: 'hitting', durationMinutes: 90 })).toBe(4)
    const again = await runAs(sam)('packages.delete', { packageId: pack.id }) as unknown as { deleted: boolean }
    expect(again).toEqual({ deleted: true })
  }, 300_000)

  it('refuses another coach’s pack and edits of a deleted pack', async () => {
    env()
    const [a] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'sam@demo.vamoverse.app'`)
    const sam = (await loadActor(db, a.id))!
    const pack = await runAs(sam)('packages.save', { name: '5 hitting sessions', credits: 5, priceCents: 27500, durationMinutes: 90, kinds: ['hitting'] }) as unknown as { id: string }
    const [x] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'alex@demo.vamoverse.app'`)
    const alex = (await loadActor(db, x.id))!
    await expect(runAs(alex)('packages.delete', { packageId: pack.id })).rejects.toMatchObject({ code: 'not_found' })
    await runAs(sam)('packages.delete', { packageId: pack.id })
    await expect(runAs(sam)('packages.save', { id: pack.id, name: '5 hitting sessions', credits: 5, priceCents: 27500, durationMinutes: 90, kinds: ['hitting'] as ('hitting')[] })).rejects.toMatchObject({ code: 'not_found' })
  }, 300_000)
})
