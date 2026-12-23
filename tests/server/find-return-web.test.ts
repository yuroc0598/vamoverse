import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Actor } from '@/server/modules/users/accounts'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/s/lesson', useSearchParams: () => new URLSearchParams() }))

const { default: SessionPage } = await import('@/app/(public)/s/[id]/page')

beforeEach(resetDb)

type From = string | string[] | undefined

async function fixture() {
  const coach = await makeProvider('Alex', { hitting: true })
  await verifySafety(coach)
  const sessionId = (await makeSeries(coach, { kind: 'hitting', startTime: '10:00', audience: 'adults', capacity: 4, priceCents: 4000, methods: ['cash'] })).sessionIds[0]
  return { coach, sessionId }
}

async function html(actor: Actor | null, id: string, from?: From) {
  request.headers = actor
    ? new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${(await createSession(db, actor.userId, 'web')).token}` })
    : new Headers({ host: 'localhost:3000' })
  return renderToStaticMarkup(await SessionPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(from === undefined ? {} : { from }) }))
}

const findBacks = (m: string) => m.match(/<a [^>]*href="\/find"[^>]*>/g) ?? []

it('shows one visible Find return above the lesson for a visitor who came from Find, and nothing else changes', async () => {
  const { sessionId } = await fixture()
  const plain = await html(null, sessionId)
  const fromFind = await html(null, sessionId, '/find')
  expect(findBacks(plain)).toHaveLength(0)
  const backs = fromFind.match(/<a [^>]*href="\/find"[^>]*>.*?<\/a>/g) ?? []
  expect(backs).toHaveLength(1)
  const back = backs[0] ?? ''
  expect(back).toMatch(/<\/svg> Find<\/a>$/)
  expect(fromFind.indexOf('href="/find"')).toBeLessThan(fromFind.indexOf('href="/p/'))
  expect(fromFind.replace(back, '')).toBe(plain)
})

it('keeps the provider link and the booking controls exactly as they were, signed in or not', async () => {
  const { sessionId } = await fixture()
  const viewer = await makeUser('Dave')
  for (const actor of [null, viewer]) {
    const plain = await html(actor, sessionId)
    const fromFind = await html(actor, sessionId, '/find')
    expect(fromFind).toContain('href="/p/')
    expect(fromFind).toContain(`from=%2Fs%2F${sessionId}`)
    expect(fromFind.match(/<form|<button|type="radio"|type="checkbox"/g)).toEqual(plain.match(/<form|<button|type="radio"|type="checkbox"/g))
    expect((plain.match(/<button/g) ?? []).length).toBeGreaterThan(0)
  }
})

it('rejects every other origin, including repeated values, with no change to the page', async () => {
  const { sessionId } = await fixture()
  const plain = await html(null, sessionId)
  for (const from of ['/calendar', '/money', '/lessons', '/sessions/ses_1', '/find?x=1', '/find/', '/findx', '/Find', '//evil.example', 'https://evil.example/find', 'find', '', ['/find', '/find'], ['/find', '/money'], ['/money', '/find'], ['/money']] as From[]) {
    const m = await html(null, sessionId, from)
    expect(findBacks(m), JSON.stringify(from)).toHaveLength(0)
    expect(m, JSON.stringify(from)).toBe(plain)
  }
})

it('leaves the owner view and its Manage link alone when opened from Find', async () => {
  const { coach, sessionId } = await fixture()
  const owner = await html(coach as unknown as Actor, sessionId, '/find')
  expect(findBacks(owner)).toHaveLength(1)
  expect(owner).toContain(`/sessions/${sessionId}?from=%2Fs%2F${sessionId}`)
})
