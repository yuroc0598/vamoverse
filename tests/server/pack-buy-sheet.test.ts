import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { ask } from '@/web/ask'
import { apiUrl, internalSecret } from '@/web/config'
import { call, connect } from '@/lib/api'
import { buyPackage, quotePackage } from '@/api/sdk.gen'
import { packSheetProps } from '@/lib/pay-quote'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))

beforeEach(resetDb)

describe('pack Buy opens the pay sheet (13, 103)', () => {
  it('quotes the pack and adapts it to the sheet with card and report lines', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    const pkg = await as(coach)('packages.save', { name: '10 private lessons', credits: 10, priceCents: 80000, validDays: 180, durationMinutes: 60, kinds: ['private'] }) as { id: string }
    const maya = await makeUser('Maya Chen')
    const s = await createSession(db, maya.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const quote = await ask(quotePackage, { path: { packageId: pkg.id } })
    expect(quote.package.id).toBe(pkg.id)
    expect(quote.payOptions.length).toBeGreaterThan(0)
    const sheet = packSheetProps(quote, { coachFirst: 'Alex' })
    expect(sheet.bill.title).toContain('10 private lessons')
    expect(quote.version).toMatch(/^[0-9a-f]{16}$/)
    expect(sheet.target).toEqual({ packageId: pkg.id, packVersion: quote.version })
    expect(sheet.payRequest).not.toBeNull()
    expect(sheet.reportLines.length).toBeGreaterThan(0)
  })

  it('Buy fetches the quote and opens the shared sheet', async () => {
    const { readFileSync } = await import('fs')
    const buy = readFileSync('src/app/(public)/p/[slug]/pack-buy.tsx', 'utf8')
    expect(buy).toContain('quotePackage')
    expect(buy).toContain('packSheetProps')
    expect(buy).toContain('<PaySheet')
    expect(buy).not.toContain('buyPackage')
  })

  it('stops a purchase at a changed price and says the new one, then buys at it', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await db.query("UPDATE providers SET venmo_handle = 'alexcoach' WHERE user_id = $1", [coach.userId])
    const pkg = await as(coach)('packages.save', { name: '10 private lessons', credits: 10, priceCents: 50000, validDays: 180, durationMinutes: 60, kinds: ['private'] }) as { id: string }
    const maya = await makeUser('Maya Chen')
    const s = await createSession(db, maya.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const shown = packSheetProps(await ask(quotePackage, { path: { packageId: pkg.id } }), { coachFirst: 'Alex' })
    await db.query('UPDATE packages SET price_cents = 60000 WHERE id = $1', [pkg.id])
    const server = connect(apiUrl())
    const buy = (seenCents: number) => call(buyPackage, { path: { packageId: pkg.id }, body: { method: 'venmo', seenCents } }, server, { ...Object.fromEntries(request.headers), origin: 'http://localhost:3000', 'x-vamo-internal-key': internalSecret(), 'Idempotency-Key': `pack-${seenCents}-${pkg.id}` })
    await expect(buy(shown.how.amountCents)).rejects.toMatchObject({ reason: 'amount_changed', message: '10 private lessons now costs $600, not $500. Nothing was bought.' })
    expect(await db.query('SELECT id FROM package_purchases')).toHaveLength(0)
    const fresh = packSheetProps(await ask(quotePackage, { path: { packageId: pkg.id } }), { coachFirst: 'Alex' })
    expect((fresh.payRequest as { body: object }).body).toEqual({ method: 'card', seenCents: 60000, version: fresh.target.packVersion })
    expect((await buy(fresh.how.amountCents)).message).toBe('Thanks. Alex is told you sent $600.')
  })

  it('stops a purchase when the days changed at the same price, then buys what the sheet shows', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await db.query("UPDATE providers SET venmo_handle = 'alexcoach' WHERE user_id = $1", [coach.userId])
    const pkg = await as(coach)('packages.save', { name: '10 private lessons', credits: 10, priceCents: 50000, validDays: 180, durationMinutes: 60, kinds: ['private'] }) as { id: string }
    const maya = await makeUser('Maya Chen')
    const s = await createSession(db, maya.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const open = async () => packSheetProps(await ask(quotePackage, { path: { packageId: pkg.id } }), { coachFirst: 'Alex' })
    const server = connect(apiUrl())
    const headers = (key: string) => ({ ...Object.fromEntries(request.headers), origin: 'http://localhost:3000', 'x-vamo-internal-key': internalSecret(), 'Idempotency-Key': key })
    const buy = (sheet: Awaited<ReturnType<typeof open>>) => call(buyPackage, { path: { packageId: pkg.id }, body: { method: 'venmo', seenCents: sheet.how.amountCents, version: sheet.target.packVersion } }, server, headers(`pack-days-${sheet.target.packVersion}`))
    const shown = await open()
    await db.query('UPDATE packages SET valid_days = 90 WHERE id = $1', [pkg.id])
    await expect(buy(shown)).rejects.toMatchObject({ reason: 'amount_changed', message: '10 private lessons has changed since you opened it. Nothing was bought.' })
    expect(await db.query('SELECT id FROM package_purchases')).toHaveLength(0)
    const fresh = await open()
    expect(fresh.target.packVersion).not.toBe(shown.target.packVersion)
    expect((await buy(fresh)).message).toBe('Thanks. Alex is told you sent $500.')
    expect(await db.query<{ days: number }>('SELECT valid_days AS days FROM package_purchases')).toEqual([{ days: 90 }])
  })
})
