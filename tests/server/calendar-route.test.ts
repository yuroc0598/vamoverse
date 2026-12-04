import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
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
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { default: CalendarPage } = await import('@/app/(app)/calendar/page')
const { CalendarGrid } = await import('@/components/calendar-grid/calendar-grid')

beforeEach(resetDb)

const D = daysFromToday(3)

type Node = ReactElement<{ children?: unknown }>
function find(node: unknown, type: unknown, out: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((n) => find(n, type, out))
  else if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (el.type === type) out.push(el)
    find(el.props?.children, type, out)
  }
  return out
}

async function page(userId: string, params: Record<string, string>) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  const shell = (await CalendarPage({ searchParams: Promise.resolve(params) })) as ReactElement<Record<string, unknown>>
  const tree = typeof shell.type === 'function' ? await (shell.type as (p: unknown) => Promise<unknown>)(shell.props) : shell
  return tree as ReactElement
}

describe('the real Calendar route', () => {
  it('mounts the grid for a coach whose server reports writes allowed, with the existing list as its fallback', async () => {
    const c = await makeProvider('Coach')
    await db.query(`UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1`, [c.providerId])
    await as(c)('courts.save', { name: 'Acorn Park' })
    const day = await page(c.userId, { view: 'day', date: D })
    const [grid] = find(day, CalendarGrid)
    expect(grid).toBeDefined()
    const p = grid.props as unknown as { view: string; dates: string[]; read: { revision: number; role: string | null; capabilities: Record<string, { allowed: boolean }> }; sources: unknown[]; fallback: unknown }
    expect(p.view).toBe('day')
    expect(p.dates).toEqual([D])
    expect(typeof p.read.revision).toBe('number')
    expect(p.read.capabilities.create.allowed && p.read.capabilities.edit.allowed && p.read.capabilities.remove.allowed).toBe(true)
    expect(p.sources).toHaveLength(1)
    expect(p.fallback).toBeTruthy()
    const crossesAsFunction = (value: unknown): boolean => typeof value === 'function' || (value !== null && typeof value === 'object' && !(value instanceof Date) && Object.values(value as object).some(crossesAsFunction))
    expect(Object.entries(grid.props as object).filter(([key]) => key !== 'fallback').filter(([, value]) => crossesAsFunction(value)).map(([key]) => key)).toEqual([])
    expect((grid.props as { dayHrefs?: Record<string, string> }).dayHrefs).toEqual({ [D]: `/calendar?view=day&date=${D}` })
    const week = find(await page(c.userId, { view: 'week', date: D }), CalendarGrid)[0].props as unknown as { view: string; dates: string[] }
    expect(week.view).toBe('week')
    expect(week.dates).toHaveLength(7)
  })

  it('keeps today’s Calendar for a coach with no private-lesson length yet, and for a player', async () => {
    const c = await makeProvider('Coach')
    await db.query(`UPDATE providers SET private_minutes = NULL WHERE id = $1`, [c.providerId])
    expect(find(await page(c.userId, { view: 'day', date: D }), CalendarGrid)).toHaveLength(0)
    const player = await makeUser('Pat Player')
    expect(find(await page(player.userId, {}), CalendarGrid)).toHaveLength(0)
  })

  it('a hitting-only coach is read with the inferred role and still gets the grid', async () => {
    const c = await makeProvider('Hitter')
    await db.query(`UPDATE providers SET offers_coaching = false, offers_hitting = true, hitting_minutes = 45, private_minutes = NULL, timezone = 'America/Los_Angeles' WHERE id = $1`, [c.providerId])
    await as(c)('courts.save', { name: 'Acorn Park' })
    const [grid] = find(await page(c.userId, { view: 'day', date: D }), CalendarGrid)
    expect(grid).toBeDefined()
    expect((grid.props as unknown as { read: { role: string } }).read.role).toBe('hitting')
  })
})
