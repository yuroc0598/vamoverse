import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db } from '../helpers/db'
import { daysFromToday } from '../helpers/days'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries } from '../helpers/factories'
import { addCourt } from '@/api/sdk.gen'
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
const { default: SessionPage } = await import('@/app/(app)/sessions/[id]/page')
const { SessionManageBody } = await import('@/app/(app)/sessions/[id]/session-body')
const { CalendarGrid } = await import('@/components/calendar-grid/calendar-grid')
const { BackLink } = await import('@/components/back-to-me')
const { renderToStaticMarkup } = await import('react-dom/server')
const { createElement } = await import('react')

beforeEach(resetDb)

const D = daysFromToday(3)

type Node = ReactElement<{ children?: unknown }>
function findDeep(node: unknown, type: unknown, out: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((n) => findDeep(n, type, out))
  else if (node && typeof node === 'object' && !(node instanceof Date) && !('props' in (node as object))) Object.values(node as object).forEach((v) => findDeep(v, type, out))
  else if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (el.type === type) out.push(el)
    Object.values((el.props ?? {}) as Record<string, unknown>).forEach((v) => { if (v && typeof v === 'object') findDeep(v, type, out) })
  }
  return out
}

const sign = async (userId: string) => {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
}
async function calendar(userId: string, params: Record<string, string>) {
  await sign(userId)
  const shell = (await CalendarPage({ searchParams: Promise.resolve(params) })) as ReactElement<Record<string, unknown>>
  return (typeof shell.type === 'function' ? await (shell.type as (p: unknown) => Promise<unknown>)(shell.props) : shell) as ReactElement
}
async function detail(userId: string, id: string, search: Record<string, string>) {
  await sign(userId)
  return (await SessionPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(search) } as never)) as ReactElement
}
const backOf = (tree: unknown) => {
  const direct = findDeep(tree, BackLink)[0]
  const el = direct ?? (() => {
    const body = findDeep(tree, SessionManageBody)[0]
    const rendered = (body.type as (props: unknown) => unknown)(body.props)
    return findDeep(rendered, BackLink)[0]
  })()
  const { href, label } = el.props as unknown as { href: string; label: string }
  return { href, label }
}

async function coachWithLesson() {
  const coach = await makeProvider('Alex Rivera')
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  await as(coach)(addCourt, { body: { name: 'Acorn Park' } })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 0, methods: [], repeatWeekdays: null, startDate: D })
  return { coach, sessionId }
}

const sessionHrefs = (html: string) => [...html.matchAll(/href="(\/sessions\/[^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'))
const gridHtml = (tree: ReactElement) => { const [grid] = findDeep(tree, CalendarGrid); expect(grid, 'the Calendar grid is mounted').toBeDefined(); return renderToStaticMarkup(createElement(CalendarGrid, grid.props as never)) }

describe('opening a lesson from the Day grid and going Back', () => {
  it('carries the opened Day view and civil date on the Day grid lesson link, the same way Week carries its own', async () => {
    const { coach, sessionId } = await coachWithLesson()
    const day = await calendar(coach.userId, { view: 'day', date: D })
    const hrefs = sessionHrefs(gridHtml(day))
    expect(hrefs).toEqual([`/sessions/${sessionId}?from=${encodeURIComponent(`/calendar?view=day&date=${D}`)}`])
  })

  it('keeps the filter out of the link, even when the URL carries one', async () => {
    const { coach } = await coachWithLesson()
    const hrefs = sessionHrefs(gridHtml(await calendar(coach.userId, { view: 'day', date: D, who: 'kid1' })))
    expect(hrefs).toHaveLength(1)
    expect(hrefs[0]).not.toContain('who')
    expect(hrefs[0]).not.toContain('kid1')
  })

  it('goes Back from the lesson page to that Day and date, not to Today', async () => {
    const { coach, sessionId } = await coachWithLesson()
    const hrefs = sessionHrefs(gridHtml(await calendar(coach.userId, { view: 'day', date: D })))
    const from = new URL(hrefs[0], 'http://localhost').searchParams.get('from')!
    expect(from).toBe(`/calendar?view=day&date=${D}`)
    expect(backOf(await detail(coach.userId, sessionId, { from }))).toEqual({ href: `/calendar?view=day&date=${D}`, label: 'Calendar' })
  })

  it('leaves Week and the originless and unsafe returns as they were', async () => {
    const { coach, sessionId } = await coachWithLesson()
    const weekFrom = `/calendar?view=week&date=${D}`
    expect(backOf(await detail(coach.userId, sessionId, { from: weekFrom }))).toEqual({ href: weekFrom, label: 'Calendar' })
    expect(backOf(await detail(coach.userId, sessionId, {}))).toEqual({ href: '/calendar', label: 'Calendar' })
    for (const bad of ['//evil.example/calendar', 'https://evil.example/calendar', 'calendar?view=day']) expect(backOf(await detail(coach.userId, sessionId, { from: bad }))).toEqual({ href: '/calendar', label: 'Calendar' })
    const wk = sessionHrefs(gridHtml(await calendar(coach.userId, { view: 'week', date: D })))
    expect(wk).toHaveLength(1)
    expect(wk[0].startsWith(`/sessions/${sessionId}?from=%2Fcalendar%3Fview%3Dweek%26date%3D`)).toBe(true)
  })
})

describe('the Series details row (193)', () => {
  const bodyHtml = async (userId: string, id: string) => {
    const tree = await detail(userId, id, {})
    const [body] = findDeep(tree, SessionManageBody)
    return renderToStaticMarkup(createElement(SessionManageBody, body.props as never))
  }
  it('links a series to its offering and stays quiet on a single date', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
    await as(coach)(addCourt, { body: { name: 'Acorn Park' } })
    const series = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 0, methods: [], repeatWeekdays: [3], startDate: D })
    expect(series.sessionIds.length).toBeGreaterThan(1)
    const seriesHtml = await bodyHtml(coach.userId, series.sessionIds[0]!)
    expect(seriesHtml).toContain('Series details')
    expect(seriesHtml).toContain(`/offerings/${series.offering.id}`)
    const single = await makeSeries(coach, { title: 'Single', capacity: 4, priceCents: 0, methods: [], repeatWeekdays: null, startDate: D })
    expect(single.sessionIds).toHaveLength(1)
    expect(await bodyHtml(coach.userId, single.sessionIds[0]!)).not.toContain('Series details')
  })
})

describe('Edit opens the edit page (E1)', () => {
  it('links Edit to /sessions/[id]/edit', async () => {
    const { default: Link } = await import('next/link')
    const { coach, sessionId } = await coachWithLesson()
    const tree = await detail(coach.userId, sessionId, {})
    const [body] = findDeep(tree, SessionManageBody)
    const rendered = (body.type as (props: unknown) => unknown)(body.props)
    const edits = findDeep(rendered, Link).filter((el) => (el.props as { href?: string }).href === `/sessions/${sessionId}/edit`)
    expect(edits.length).toBeGreaterThan(0)
    expect(edits.some((el) => JSON.stringify(el.props.children).includes('Edit'))).toBe(true)
  })
})
