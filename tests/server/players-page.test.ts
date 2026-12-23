import { beforeAll, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { db } from '@/server/db'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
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

const { default: PlayerPage } = await import('@/app/(app)/players/[userId]/page')

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

let maya: Actor, sarah: Actor, alex: Actor, dave: Actor, ken: Actor

async function open(viewer: Actor | null, userId: string): Promise<string> {
  if (viewer) {
    const s = await createSession(db, viewer.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  } else request.headers = new Headers({ host: 'localhost:3000' })
  return renderToStaticMarkup((await PlayerPage({ params: Promise.resolve({ userId }) })) as ReactElement)
}

const code = async (promise: Promise<unknown>) => promise.then(() => 'ok', (e: { digest?: string; message?: string }) => e.digest ?? e.message ?? 'error')

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[maya, sarah, alex, dave, ken] = await Promise.all(['+14155550103', '+14155550104', '+14155550101', '+14155550105', '+14155550107'].map(byPhone))
}, 120_000)

describe('the adult profile page', () => {
  it('shows a person’s name, role, rating, city and @username and nothing to tap', async () => {
    const found = (await as(maya)('players.search', { query: 'Sarah', adultOnly: true })).results.find((r) => r.name === 'Sarah Patel')!
    expect(found.target).toEqual({ kind: 'adult', slug: null, userId: sarah.userId, href: `/players/${sarah.userId}` })
    const html = await open(maya, sarah.userId)
    expect(html).toContain('Sarah Patel')
    expect(html).toContain('@sarahpatel')
    expect(html).toMatch(/Player · NTRP 3\.5/)
    expect(html).toContain('href="/find"')
    expect(html).not.toContain('<button')
    expect(html.match(/<a /g)).toHaveLength(1)
  })

  it('never carries a child, a contact, a player id or any action, even for a parent a coach may open', async () => {
    const html = await open(maya, sarah.userId)
    for (const bad of ['<button', 'ply_', 'playerId', 'tel:', 'mailto:', 'Add<', 'Message<', 'Book<']) expect(html).not.toContain(bad)
    expect(await code(open(maya, dave.userId))).toBe('NEXT_HTTP_ERROR_FALLBACK;404')
    const coachView = await open(alex, dave.userId)
    expect(coachView).toContain('Dave Kim')
    for (const kid of ['Leo', 'Mia', 'Noah', 'Parent of']) expect(coachView).not.toContain(kid)
    for (const bad of ['<button', 'ply_', 'playerId']) expect(coachView).not.toContain(bad)
  })

  it('a provider’s id sends you to their page, and yourself, a stranger id or a guest is not found or sent to sign in', async () => {
    expect(await code(open(maya, alex.userId))).toContain('/p/alex-rivera')
    expect(await code(open(maya, maya.userId))).toBe('NEXT_HTTP_ERROR_FALLBACK;404')
    expect(await code(open(maya, 'usr_does_not_exist'))).toBe('NEXT_HTTP_ERROR_FALLBACK;404')
    expect(await code(open(null, sarah.userId))).toMatch(/NEXT_REDIRECT.*login/)
  })

  it('a child is never reachable, and a person who hid from Find or blocked you is not found', async () => {
    const kenKid = (await as(ken)('family.list', {})).find((p) => p.guardianUserId)!
    expect(await code(open(maya, kenKid.id))).toBe('NEXT_HTTP_ERROR_FALLBACK;404')
    await db.query(`UPDATE users SET find_visibility = 'none' WHERE id = $1`, [sarah.userId])
    expect(await code(open(maya, sarah.userId))).toBe('NEXT_HTTP_ERROR_FALLBACK;404')
    await db.query(`UPDATE users SET find_visibility = 'everyone' WHERE id = $1`, [sarah.userId])
    expect(await code(open(maya, sarah.userId))).toBe('ok')
  })
})

describe('source pins for the profile route', () => {
  it('the page is dynamic, reads only getPerson, and is registered as a Web page', async () => {
    const { readFileSync } = await import('fs')
    const page = readFileSync('src/app/(app)/players/[userId]/page.tsx', 'utf8')
    expect(page).toContain("dynamic = 'force-dynamic'")
    expect(page).toContain('ask(getPerson, { path: { userId } })')
    expect(page).not.toMatch(/playerId|connections\.|messages\.|can\./)
    expect(readFileSync('src/lib/app-routes.ts', 'utf8')).toContain("'/players/:userId'")
  })
})
