import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { calendarCourtsHref } from '@/lib/calendar-courts'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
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

const { default: CalendarCourtsPage } = await import('@/app/(app)/calendar/courts/page')
const { CourtsHeader } = await import('@/app/(app)/calendar/courts/courts-header')
const { CourtsManager } = await import('@/app/(app)/settings/business/business-forms')

beforeEach(resetDb)

type Node = ReactElement<Record<string, unknown>>

function findDeep(node: unknown, type: unknown, out: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((n) => findDeep(n, type, out))
  else if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (el.type === type) out.push(el)
    Object.values((el.props ?? {}) as Record<string, unknown>).forEach((v) => { if (v && typeof v === 'object') findDeep(v, type, out) })
  }
  return out
}

async function render(userId: string, params: Record<string, string | string[]>) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return (await CalendarCourtsPage({ searchParams: Promise.resolve(params) })) as ReactElement
}

describe('the dedicated Courts page', () => {
  it('shows the signed-in coach their own authorized court list through the existing editor, and nobody else’s', async () => {
    const c = await makeProvider('Courts Coach')
    const other = await makeProvider('Other Coach')
    await as(c)('courts.save', { name: 'Mitchell Park', address: '600 E Meadow Dr', bookingUrl: 'https://example.com/book', bookingNote: 'Opens 7 days ahead at 8am' })
    await as(other)('courts.save', { name: 'Elsewhere Courts' })
    const tree = await render(c.userId, {})
    const [manager] = findDeep(tree, CourtsManager)
    const courts = manager.props.courts as { name: string; address: string | null }[]
    expect(courts.map((court) => court.name)).toEqual(['Mitchell Park'])
    expect(courts[0].address).toBe('600 E Meadow Dr')
    expect(manager.props.courts).toEqual(await as(c)('courts.list', {}))
    expect(findDeep(tree, CourtsManager)).toHaveLength(1)
  })

  it('goes back to the originating Calendar view, date and filter, and never to an arbitrary address', async () => {
    const c = await makeProvider('Back Coach')
    const date = daysFromToday(2)
    const back = async (params: Record<string, string | string[]>) => findDeep(await render(c.userId, params), CourtsHeader)[0].props as { href: string }
    expect(await back({ view: 'week', date })).toEqual({ href: `/calendar?view=week&date=${date}` })
    expect(await back({ view: 'day', date, who: 'teach' })).toEqual({ href: `/calendar?view=day&date=${date}&who=teach` })
    expect((await back({ view: 'month' })).href).toBe('/calendar?view=month')
    for (const params of [{} as Record<string, string | string[]>, { view: 'bogus', date: 'junk' }, { view: 'https://evil.example', date: '//evil.example', who: '' }, { view: ['week'], date: [date], who: ['teach'] }]) expect((await back(params)).href).toBe('/calendar')
    expect(calendarCourtsHref({ view: 'week', date })).toBe(`/calendar/courts?view=week&date=${date}`)
  })

  it('is for a provider only', async () => {
    const player = await makeUser('Pat Player')
    await expect(render(player.userId, {})).rejects.toMatchObject({ message: 'NEXT_REDIRECT' })
  })

  it('does not write anything just by being opened', async () => {
    const c = await makeProvider('Quiet Coach')
    await as(c)('courts.save', { name: 'Quiet Court' })
    const before = await db.query(`SELECT * FROM courts WHERE provider_id = $1 ORDER BY id`, [c.providerId])
    await render(c.userId, { view: 'week', date: daysFromToday(1) })
    expect(await db.query(`SELECT * FROM courts WHERE provider_id = $1 ORDER BY id`, [c.providerId])).toEqual(before)
  })
})
