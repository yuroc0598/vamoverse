import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeUser } from '../helpers/factories'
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
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))
vi.mock('next/image', () => ({ default: () => null }))

const { default: PersonPage } = await import('@/app/(app)/people/[playerId]/page')

beforeEach(resetDb)

async function backOf(provider: { userId: string }, playerId: string, from?: string): Promise<{ href: string; label: string }> {
  const s = await createSession(db, provider.userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  const html = renderToStaticMarkup((await PersonPage({ params: Promise.resolve({ playerId }), searchParams: Promise.resolve(from ? { from } : {}) })) as ReactElement)
  const tag = /<a[^>]*aria-label="[^"]*"[^>]*>/.exec(html)![0]
  const href = /href="([^"]+)"/.exec(tag)![1].replace(/&amp;/g, '&')
  const label = /aria-label="([^"]+)"/.exec(tag)![1].trim()
  expect(html).not.toMatch(/<a[^>]*>\s*(Students|Players|Chat|Calendar)\s*<\//)
  return { href, label }
}

async function clientOf(provider: Awaited<ReturnType<typeof makeProvider>>, name: string) {
  const person = await makeUser(name)
  await as(person)('clients.join', { code: await inviteCode(provider) })
  return person.playerId
}

describe('the person page Back arrow keeps its target without a visible label', () => {
  it('a paid hitter coming from the roster sees Players, an explicit origin included', async () => {
    const hitter = await makeProvider('Sam Lee', { coaching: false, hitting: true })
    const playerId = await clientOf(hitter, 'Ken Ito')
    expect(await backOf(hitter, playerId)).toEqual({ href: '/students', label: 'Players' })
    expect(await backOf(hitter, playerId, '/students')).toEqual({ href: '/students', label: 'Players' })
    expect(await backOf(hitter, playerId, '/students?x=1')).toEqual({ href: '/students?x=1', label: 'Players' })
  })

  it('a coach coming from the roster sees Students', async () => {
    const coach = await makeProvider('Alex Rivera')
    const playerId = await clientOf(coach, 'Maya Chen')
    expect(await backOf(coach, playerId)).toEqual({ href: '/students', label: 'Students' })
    expect(await backOf(coach, playerId, '/students')).toEqual({ href: '/students', label: 'Students' })
  })

  it('an unrelated origin keeps its own label and href for both roles', async () => {
    const hitter = await makeProvider('Sam Lee', { coaching: false, hitting: true })
    const coach = await makeProvider('Alex Rivera')
    const [a, b] = [await clientOf(hitter, 'Ken Ito'), await clientOf(coach, 'Maya Chen')]
    expect(await backOf(hitter, a, '/messages/thr_1')).toEqual({ href: '/messages/thr_1', label: 'Chat' })
    expect(await backOf(coach, b, '/messages/thr_1')).toEqual({ href: '/messages/thr_1', label: 'Chat' })
    expect(await backOf(hitter, a, '/calendar')).toEqual({ href: '/calendar', label: 'Calendar' })
  })
})
