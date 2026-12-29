import { setHours, listAvailability, setLessonGap } from '@/api/sdk.gen'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { GapController, type GapCalls, type GapView } from '@/lib/calendar-gap'
import { pageFetch, webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db } from '../helpers/db'
import { chatBoundaryOf } from '@/web/boundaries'
import { todayIn } from '@/lib/time'
import { daysFromToday } from '../helpers/days'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_API_BASE_URL = process.env.API_URL
  return { headers: new Headers() }
})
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

const { gapCalls } = await import('@/lib/client/calendar-gap')
const { default: CalendarGapPage } = await import('@/app/(app)/calendar/gap/page')
const { GapChoice } = await import('@/app/(app)/calendar/gap/gap-choice')
const { GapHeader } = await import('@/app/(app)/calendar/gap/gap-header')

beforeEach(resetDb)

const LA = 'America/Los_Angeles'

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
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  return (await CalendarGapPage({ searchParams: Promise.resolve(params) })) as ReactElement
}

async function coach() {
  const c = await makeProvider('Gap Coach')
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = $2 WHERE id = $1`, [c.providerId, LA])
  await as(c)(setHours, { body: { hours: [{ weekday: 1, startTime: '09:00', endTime: '12:00' }], gapMinutes: 0 } })
  return c
}

describe('the Time between lessons page', () => {
  it('opens for the signed-in provider with the gap and revision from one day of open times in their own today', async () => {
    const c = await coach()
    const today = todayIn(LA)
    const read = await as(c)(listAvailability, { query: { from: today, to: today } })
    const tree = await render(c.userId, { view: 'week', date: daysFromToday(2) })
    const [choice] = findDeep(tree, GapChoice)
    expect(choice.props).toMatchObject({ initial: { gapMinutes: read.gapMinutes, revision: read.revision }, today })
    const key = (await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [c.userId]))[0].id
    expect(choice.props.chatBoundary).toBe(chatBoundaryOf(key))
    expect(choice.key).toBe(chatBoundaryOf(key))
    await as(c)(setLessonGap, { body: { gapMinutes: 15, revision: read.revision } })
    const after = await as(c)(listAvailability, { query: { from: today, to: today } })
    expect(after.gapMinutes).toBe(15)
    const [fresh] = findDeep(await render(c.userId, {}), GapChoice)
    expect(fresh.props).toMatchObject({ initial: { gapMinutes: 15, revision: after.revision } })
  })

  it('goes back to the originating Calendar view and date, and never to an arbitrary address', async () => {
    const c = await coach()
    const date = daysFromToday(2)
    const back = async (params: Record<string, string | string[]>) => findDeep(await render(c.userId, params), GapHeader)[0].props as { href: string }
    expect(await back({ view: 'week', date })).toEqual({ href: `/calendar?view=week&date=${date}` })
    expect((await back({ view: 'month' })).href).toBe('/calendar?view=month')
    for (const params of [{} as Record<string, string | string[]>, { view: 'bogus', date: 'junk' }, { view: 'https://evil.example', date: '//evil.example' }, { view: ['week'], date: [date] }]) expect((await back(params)).href).toBe('/calendar')
  })

  it('asks the server again for the day it shows when it is not clear whether the gap was saved', async () => {
    const c = await coach()
    const today = todayIn(LA)
    const s = await webSession(c.userId)
    vi.stubGlobal('fetch', pageFetch(`${webCookieName()}=${s.cookie}`))
    const before = await as(c)(listAvailability, { query: { from: today, to: today } })
    const views: GapView[] = []
    const lost: GapCalls = { ...gapCalls, save: async (wish) => { await gapCalls.save(wish); return null } }
    const controller = new GapController({ gapMinutes: 0, revision: before.revision }, today, s.boundary, lost, (view) => views.push(view))
    await controller.choose(30)
    vi.unstubAllGlobals()
    expect(views.map((view) => view.phase)).toEqual(['saving', 'checking', 'idle'])
    expect(controller.state.snapshot).toEqual({ gapMinutes: 30, revision: before.revision + 1 })
  })

  it('is for a provider only', async () => {
    const player = await makeUser('Pat Player')
    await expect(render(player.userId, {})).rejects.toMatchObject({ message: 'NEXT_REDIRECT' })
  })
})
