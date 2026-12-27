import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { forceBooking, makeProvider, makeSeries, makeUser, moveSessionSoon } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: CoachesPage } = await import('@/app/(app)/coaches/page')

beforeEach(resetDb)

async function page(userId: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await CoachesPage()) as ReactElement)
}

describe('Coaches (287)', () => {
  it('shows each coach with photo, name, role, next lesson, Book and Message', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking')`, [coach.providerId, maya.playerId])
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: [], priceCents: 0 })
    await moveSessionSoon(sid, 26)
    await forceBooking(sid, { playerId: maya.playerId, displayName: 'Maya Chen', userId: maya.userId } as never)
    const html = await page(maya.userId)
    expect(html).toMatch(/<h1[^>]*>Coaches<\/h1>/)
    expect(html).toContain('>Alex Rivera<')
    expect(html).toContain('>Coach<')
    expect(html).toMatch(/Next: \w{3}, \w{3} \d{1,2} at \d{1,2}(:\d{2})? [AP]M/)
    expect(html).toContain('>Book<')
    expect(html).toContain('>Message<')
    expect(html).toContain('data-log="coaches.open"')
    expect(html).toContain('data-log="coaches.book"')
    expect(html).toContain('data-log="coaches.message"')
    expect(html).toContain('before:-inset-y-[4px]')
    expect(html).toContain(`data-provider="${coach.providerId}"`)
  })

  it('names the child for a parent and the prepaid lessons for the player herself', async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    const noah = (await as(dave)('family.list', {})).find((p) => p.guardianUserId)!
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking')`, [coach.providerId, noah.id])
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: [], priceCents: 0 })
    await moveSessionSoon(sid, 26)
    await forceBooking(sid, { playerId: noah.id, displayName: 'Noah Kim', userId: dave.userId } as never)
    expect(await page(dave.userId)).toMatch(/Next: [^<]* · <span[^>]*>Noah<\//)
    const maya = await makeUser('Maya Chen')
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking')`, [coach.providerId, maya.playerId])
    const { sessionIds: [sid2] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: [], priceCents: 0 })
    await moveSessionSoon(sid2, 30)
    await forceBooking(sid2, { playerId: maya.playerId, displayName: 'Maya Chen', userId: maya.userId } as never)
    const pkg = await as(coach)('packages.save', { name: '10 private lessons', credits: 10, priceCents: 80000, durationMinutes: 60, kinds: ['private'] }) as { id: string }
    await db.query(`INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, credits_used, status) VALUES ('ppu_test0001', $1, $2, $3, '{private}', 10, 4, 'active')`, [pkg.id, coach.providerId, maya.userId])
    const mine = await page(maya.userId)
    expect(mine).toMatch(/Next: [^<]* · <span[^>]*>6 prepaid left<\//)
    expect(mine).not.toContain('>Paid hitter<')
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking')`, [hitter.providerId, maya.playerId])
    expect(await page(maya.userId)).toContain('>Paid hitter<')
  })

  it('says the coaches come after the first booking when there are none', async () => {
    const html = await page((await makeUser('Priya Nair')).userId)
    expect(html).toContain('Coaches show here after your first booking.')
    expect(html).toContain('href="/find"')
    expect(html).toContain('>Find a coach<')
    expect(html).not.toContain('data-log="coaches.book"')
  })

  it('opens the coach page from the name, Book from open times, and messages by provider', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking')`, [coach.providerId, maya.playerId])
    const html = await page(maya.userId)
    expect(html).toContain('href="/p/')
    expect(html).toMatch(/href="\/p\/[a-z0-9-]+\/book"/)
    expect(html).not.toContain('#book')
    expect(html).not.toContain('Next:')
    const { readFileSync } = await import('fs')
    expect(readFileSync('src/app/(app)/coaches/coach-buttons.tsx', 'utf8')).toContain('start.run({ body: { providerId } })')
  })
})
