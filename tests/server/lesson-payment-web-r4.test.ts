import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Actor } from '@/server/modules/users/accounts'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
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
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/s/lesson', useSearchParams: () => new URLSearchParams() }))

const { default: SessionPage } = await import('@/app/(public)/s/[id]/page')

beforeEach(resetDb)

async function family() {
  const coach = await makeProvider('Alex', { hitting: true })
  await verifySafety(coach)
  const payer = await makeUser('Dave')
  const birthDate = `${new Date().getUTCFullYear() - 10}-03-01`
  const kid = (displayName: string) => as(payer)('family.addJunior', { displayName, birthDate, guardianConsent: true, level: { tier: 'green_ball' } })
  const noah = await kid('Noah Kim')
  const leo = await kid('Leo Kim')
  const slot = async (kind: 'private' | 'hitting' | 'group', startTime: string) => (await makeSeries(coach, {
    kind, startTime, audience: 'juniors', capacity: kind === 'private' ? 1 : 4, priceCents: 4000, methods: ['cash'],
  })).sessionIds[0]
  return { payer, noah, leo, slot }
}

async function html(actor: Actor | null, id: string, players?: string) {
  request.headers = actor
    ? new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${(await createSession(db, actor.userId, 'web')).token}` })
    : new Headers({ host: 'localhost:3000' })
  return renderToStaticMarkup(await SessionPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ players }) }))
}

it('asks for one player on a private lesson and still permits multiple selections for a group', async () => {
  const { payer, noah, leo, slot } = await family()
  const players = `${noah.id},${leo.id}`
  const privateLesson = await html(payer, await slot('private', '10:00'), players)
  expect(privateLesson.match(/type="radio"/g)).toHaveLength(3)
  expect(privateLesson).toContain('Pick who’s playing')
  expect(privateLesson).not.toContain('checked=""')
  const group = await html(payer, await slot('group', '12:00'), players)
  expect(group.match(/type="checkbox"/g)).toHaveLength(3)
  expect(group.match(/checked=""/g)).toHaveLength(2)
})

it('keeps a separate paid-hitting booking open for an eligible sibling without exposing either child to another viewer', async () => {
  const { payer, noah, leo, slot } = await family()
  const sessionId = await slot('hitting', '10:00')
  const book = (playerId: string) => as(payer)('bookings.create', { sessionId, playerIds: [playerId], method: 'cash' })
  const first = await book(noah.id)
  const afterFirst = await html(payer, sessionId, leo.id)
  expect(afterFirst).toContain(`/b/${first.booking.id}`)
  expect(afterFirst).toContain('Noah Kim has')
  expect(afterFirst).toContain('Book your spot')
  expect(afterFirst).toContain(`value="${leo.id}"`)
  expect(afterFirst).not.toContain(`value="${noah.id}"`)
  const second = await book(leo.id)
  const afterBoth = await html(payer, sessionId)
  expect(afterBoth).toContain(`/b/${first.booking.id}`)
  expect(afterBoth).toContain(`/b/${second.booking.id}`)
  expect(afterBoth).not.toContain('Book your spot')
  const visitor = await html(await makeUser('Other parent'), sessionId)
  for (const text of ['Noah Kim', 'Leo Kim', first.booking.id, second.booking.id]) expect(visitor).not.toContain(text)
})
