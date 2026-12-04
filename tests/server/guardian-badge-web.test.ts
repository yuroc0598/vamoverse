import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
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
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { POST } = await import('@/app/api/commands/[name]/route')
const { ProviderView } = await import('@/app/(public)/p/[slug]/provider-view')

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior clinic', audience: 'all', capacity: 8, priceCents: 0, methods: [], startDate: inDays(3), allowOverlap: true })
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId]))[0].slug
  const guardian = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(guardian)('family.addJunior', { displayName: name, birthDate: `${new Date().getUTCFullYear() - 9}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  return { coach, sessionId, slug, guardian, kid }
}

async function cookieFor(userId: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  return `${webCookieName()}=${s.token}`
}

async function html(slug: string, cookie: string | null): Promise<string> {
  request.headers = new Headers({ host: 'localhost:3000', ...(cookie ? { cookie } : {}) })
  return renderToStaticMarkup((await ProviderView({ slug, invite: null })) as ReactElement)
}

async function call(name: string, body: unknown, cookie: string | null) {
  const headers = new Headers({ host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' })
  if (cookie) headers.set('cookie', cookie)
  request.headers = headers
  return POST(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
}

const pills = (m: string) => [...m.matchAll(/<(?:span|div)[^>]*class="[^"]*inline-flex[^"]*"[^>]*>([^<]*)<\/(?:span|div)>/g)].map((x) => x[1])

describe('the coach-profile session pill names only an authorized child', () => {
  it('shows "Leo booked" in place of the generic pill for the guardian of exactly one confirmed child', async () => {
    const { sessionId, slug, guardian, kid } = await world()
    const leo = await kid('Leo Kim')
    await as(guardian)('bookings.create', { sessionId, playerIds: [leo] })
    const m = await html(slug, await cookieFor(guardian.userId))
    expect(pills(m)).toContain('Leo booked')
    expect(m).not.toContain('You’re booked')
    expect(m).toContain('Junior clinic')
  })

  it('keeps the existing generic pill for the adult, for two children, and for a payer who is not the guardian', async () => {
    const { sessionId, slug, guardian, kid } = await world()
    const adult = await makeUser('Pat Lee')
    await as(adult)('bookings.create', { sessionId })
    const adultHtml = await html(slug, await cookieFor(adult.userId))
    expect(pills(adultHtml)).toContain('You’re booked')
    const a = await kid('Leo Kim')
    const b = await kid('Mia Kim')
    await as(guardian)('bookings.create', { sessionId, playerIds: [a, b] })
    const two = await html(slug, await cookieFor(guardian.userId))
    expect(pills(two)).toContain('You’re booked')
    expect(two).not.toContain('Leo booked')
    expect(two).not.toContain('Mia booked')
    const payer = await makeUser('Sam Payer')
    const other = await makeUser('Olga Other')
    const child = (await as(other)('family.addJunior', { displayName: 'Noa Other', birthDate: `${new Date().getUTCFullYear() - 8}-04-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    await as(other)('bookings.create', { sessionId, playerIds: [child] })
    expect(await html(slug, await cookieFor(payer.userId))).not.toContain('Noa')
  })

  it('renders the first name as plain text only: markup and replacement patterns in a name stay literal', async () => {
    const { sessionId, slug, guardian, kid } = await world()
    const leo = await kid('Leo Kim')
    await as(guardian)('bookings.create', { sessionId, playerIds: [leo] })
    for (const first of ['<b>Leo</b>', 'Le$&o', 'A{name}B', '"><img']) {
      await db.query(`UPDATE players SET display_name = $2 WHERE id = $1`, [leo, `${first} Kim`])
      const m = await html(slug, await cookieFor(guardian.userId))
      const escaped = first.split(/\s+/)[0].replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
      expect(m, first).toContain(`${escaped} booked`)
      expect(m, first).not.toContain('<img')
      expect(m, first).not.toContain('<b>Leo</b>')
    }
  })

  it('switching viewers and signing out never carries the child name to another render', async () => {
    const { sessionId, slug, guardian, kid, coach } = await world()
    const leo = await kid('Leo Kim')
    await as(guardian)('bookings.create', { sessionId, playerIds: [leo] })
    const guardianCookie = await cookieFor(guardian.userId)
    const stranger = await makeUser('Rae Stranger')
    const strangerCookie = await cookieFor(stranger.userId)
    const coachCookie = await cookieFor(coach.userId)
    const sequence: [string, string | null, boolean][] = [
      ['guardian', guardianCookie, true], ['anonymous', null, false], ['stranger', strangerCookie, false], ['coach', coachCookie, false],
      ['guardian again', guardianCookie, true], ['anonymous again', null, false], ['stranger again', strangerCookie, false],
    ]
    for (const [label, cookie, expectsName] of sequence) {
      const m = await html(slug, cookie)
      expect(m.includes('Leo booked'), label).toBe(expectsName)
      if (!expectsName) { expect(m, label).not.toContain('Leo'); expect(m, label).not.toContain('Kim') }
    }
    const signedOut = await call('auth.signOut', {}, guardianCookie)
    expect(signedOut.status).toBe(200)
    const afterSignOut = await html(slug, guardianCookie)
    expect(afterSignOut).not.toContain('Leo')
    expect(afterSignOut).not.toContain('You’re booked')
  })

  it('the real command route: the guardian response names the child and is private, no-store, varying on Authorization and Cookie; anonymous, stranger and signed-out replays do not', async () => {
    const { sessionId, slug, guardian, kid } = await world()
    const leo = await kid('Leo Kim')
    await as(guardian)('bookings.create', { sessionId, playerIds: [leo] })
    const guardianCookie = await cookieFor(guardian.userId)
    const mine = await call('schedule.public', { slug }, guardianCookie)
    expect(mine.status).toBe(200)
    expect(mine.headers.get('cache-control')).toBe('private, no-store')
    expect((mine.headers.get('vary') ?? '').toLowerCase()).toContain('authorization')
    expect((mine.headers.get('vary') ?? '').toLowerCase()).toContain('cookie')
    expect(JSON.stringify(await mine.json())).toContain('"firstName":"Leo"')
    const anonymous = await call('schedule.public', { slug }, null)
    const anonBody = JSON.stringify(await anonymous.json())
    expect(anonBody).not.toContain('mineChild')
    expect(anonBody).not.toContain('Leo')
    const stranger = await call('schedule.public', { slug }, await cookieFor((await makeUser('Rae Stranger')).userId))
    expect(JSON.stringify(await stranger.json())).not.toContain('Leo')
    await call('auth.signOut', {}, guardianCookie)
    const replay = await call('schedule.public', { slug }, guardianCookie)
    expect(JSON.stringify(await replay.json())).not.toContain('Leo')
  })

  it('the page is forced dynamic and the profile path is private, no-store in the framework headers', async () => {
    const page = await import('@/app/(public)/p/[slug]/page')
    expect(page.dynamic).toBe('force-dynamic')
    const { createRequire } = await import('node:module')
    const config = createRequire(import.meta.url)('../../next.config.js') as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> }
    const rules = await config.headers()
    expect(rules.find((r) => r.source === '/p/:slug')?.headers).toEqual([{ key: 'Cache-Control', value: 'private, no-store' }])
  })

  it('source: only the profile session pill reads mineChild, through the one helper, and never from a payer or Family selection', async () => {
    const { readFileSync } = await import('fs')
    const view = readFileSync('src/app/(public)/p/[slug]/provider-view.tsx', 'utf8')
    expect(view).toContain('childBookedLabel(s.mineChild)')
    expect(view).toContain("mine === 'booked' && 'mineChild' in s")
    expect(view.match(/mineChild/g)).toHaveLength(2)
    const helper = readFileSync('src/lib/session-child.ts', 'utf8')
    expect(helper).not.toMatch(/payer|family|selected|bookedBy/i)
  })
})
