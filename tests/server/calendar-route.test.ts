import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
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
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { default: CalendarPage } = await import('@/app/(app)/calendar/page')
const { CalendarGrid } = await import('@/components/calendar-grid/calendar-grid')
const { CalendarContent } = await import('@/components/calendar-list/calendar-content')
const { CalendarActions, Segments } = await import('@/components/calendar-card')
const { PlayerBookings } = await import('@/components/player-bookings')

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

function order(tree: unknown, types: [string, unknown][]): string[] {
  const hits: string[] = []
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object' || node instanceof Date) return
    if ('props' in node) {
      const el = node as Node
      const hit = types.find(([, t]) => el.type === t)
      if (hit) hits.push(hit[0])
      Object.values(el.props ?? {}).forEach(walk)
    } else Object.values(node).forEach(walk)
  }
  walk(tree)
  return hits
}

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

async function page(userId: string, params: Record<string, string>, token?: string) {  const s = token ? { token } : await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  const shell = (await CalendarPage({ searchParams: Promise.resolve(params) })) as ReactElement<Record<string, unknown>>
  const tree = typeof shell.type === 'function' ? await (shell.type as (p: unknown) => Promise<unknown>)(shell.props) : shell
  return tree as ReactElement
}

const noType = (key: string, value: unknown) => (key === 'type' ? undefined : value)
const flatProps = (props: unknown) => JSON.stringify(props, noType)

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

  it('never shows To do on any Calendar view, for a player or a coach, with the tabs full width and the bookings list last', async () => {
    const types: [string, unknown][] = [['coachHeader', CalendarActions], ['tabs', Segments], ['content', CalendarContent], ['grid', CalendarGrid], ['bookings', PlayerBookings]]
    const player = await makeUser('Pat Player')
    expect(order(await page(player.userId, {}), types)).toEqual(['content', 'tabs'])
    for (const view of ['list', 'day', 'week', 'month']) expect(order(await page(player.userId, { view, date: D }), types)).not.toContain('todo')
    expect(order(await page(player.userId, { view: 'day', date: D }), types)).toEqual(['content', 'tabs'])
    const c = await makeProvider('Coach')
    await db.query(`UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1`, [c.providerId])
    for (const view of ['list', 'month']) expect(order(await page(c.userId, { view }), types)).toEqual(['content', 'coachHeader', 'tabs'])
    for (const view of ['week', 'day']) expect(order(await page(c.userId, { view, date: D }), types)).not.toContain('todo')
    expect(order(await page(c.userId, { view: 'week', date: D }), types).slice(0, 2)).toEqual(['coachHeader', 'tabs'])
    const day = order(await page(c.userId, { view: 'day', date: D }), types)
    expect(day.slice(0, 2)).toEqual(['coachHeader', 'tabs'])
    expect(day.at(-1)).toBe('grid')
    for (const tree of [await page(player.userId, {}), await page(c.userId, { view: 'week', date: D })]) expect(findDeep(tree, Segments)[0].props).toMatchObject({ light: true, full: true })
    const coachHeader = findDeep(await page(c.userId, { view: 'list' }), CalendarActions)[0].props as unknown as { today: string | null; moreItems: unknown[]; addItems: unknown[] }
    expect(coachHeader.moreItems).toEqual([])
    expect((coachHeader as unknown as { moreLook?: string }).moreLook).toBeUndefined()
    expect(coachHeader.today).toBe('/calendar?view=list&now=1#today')
    expect(findDeep(await page(player.userId, {}), CalendarActions)).toHaveLength(0)
  })

  it('gives a player the agenda from calendar.list with no second bookings section and the four views', async () => {
    const player = await makeUser('Pat Player')
    const tree = await page(player.userId, {})
    const [content] = findDeep(tree, CalendarContent)
    expect(content).toBeDefined()
    const props = content.props as unknown as { mode: string; zone: string; scope: { items: unknown[]; chips: unknown[]; empty: { text: string } | null } }
    expect(props.mode).toBe('list')
    expect(props.scope.items).toEqual([])
    expect(props.scope.chips).toEqual([])
    expect(props.scope.empty?.text).toBe('Nothing booked yet.')
    expect(findDeep(tree, PlayerBookings)).toHaveLength(0)
    const options = (findDeep(tree, Segments)[0].props as unknown as { options: { label: string; href: string; active: boolean }[] }).options
    expect(options.map((o) => [o.label, o.active])).toEqual([['List', true], ['Day', false], ['Week', false], ['Month', false]])
    expect(options[0].href).toBe('/calendar?view=list')
    expect(options[1].href).toMatch(/^\/calendar\?view=day&date=\d{4}-\d{2}-\d{2}$/)
  })

  it('keeps managed-child selection out of the URL, the props and the tree for a two-child parent', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const y = new Date().getUTCFullYear()
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${y - 9}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    for (const [kid, hour] of [[mia, '17:30'], [leo, '18:45']] as const) {
      const { sessionIds } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'all', capacity: 4, methods: ['cash'], priceCents: 2500, startDate: daysFromToday(5), startTime: hour, repeatWeekdays: null })
      await as(dave)('bookings.create', { sessionId: sessionIds[0], playerIds: [kid], method: 'cash', requestId: `req-${kid}` })
    }
    const tree = await page(dave.userId, {})
    const [content] = findDeep(tree, CalendarContent)
    const props = content.props as unknown as { scope: { chips: { key: string; label: string }[]; items: { whose: { key: string } }[]; signature: string } }
    expect(props.scope.chips.map((c) => [c.key, c.label])).toEqual([['all', 'All'], ['kid0', 'Mia'], ['kid1', 'Leo']])
    expect(props.scope.items.map((i) => i.whose.key).sort()).toEqual(['kid0', 'kid1'])
    const text = flatProps(content.props)
    for (const id of [mia, leo]) expect(text).not.toContain(id)
    expect(JSON.stringify(props.scope.signature)).not.toContain(mia)
    expect(JSON.stringify((findDeep(tree, Segments)[0].props as unknown as { options: unknown[] }).options)).not.toContain(mia)
    const withParam = await page(dave.userId, { who: mia })
    expect(flatProps(findDeep(withParam, CalendarContent)[0].props)).not.toContain(mia)
  })

  it('renders a player’s Day, Week and Month from calendar.list for exactly that date range, with tab links that carry only a view and a date', async () => {
    const player = await makeUser('Pat Player')
    const read = async (params: Record<string, string>) => {
      const tree = await page(player.userId, params)
      const props = findDeep(tree, CalendarContent)[0].props as unknown as { mode: string; date: string }
      const options = (findDeep(tree, Segments)[0].props as unknown as { options: { label: string; href: string; active: boolean }[] }).options
      return { props, options }
    }
    const day = await read({ view: 'day', date: D, who: 'kid-secret' })
    expect(day.props).toMatchObject({ mode: 'day', date: D })
    expect(day.options.map((o) => [o.label, o.active])).toEqual([['List', false], ['Day', true], ['Week', false], ['Month', false]])
    expect(day.options.map((o) => o.href).join(' ')).not.toContain('who=')
    expect(day.options.map((o) => o.href).join(' ')).not.toContain('kid-secret')
    expect(day.options[2].href).toBe(`/calendar?view=week&date=${D}`)
    expect(day.options[3].href).toBe(`/calendar?view=month&date=${D}`)
    expect((await read({ view: 'week', date: D })).props).toMatchObject({ mode: 'week', date: D })
    expect((await read({ view: 'month', date: D })).props).toMatchObject({ mode: 'month', date: D })
    expect((await read({ view: 'month', date: D })).options.map((o) => [o.label, o.active])).toEqual([['List', false], ['Day', false], ['Week', false], ['Month', true]])
    expect((await read({})).props.mode).toBe('list')
  })

  it('reads the list type filter from the address so the way back restores it (walk)', async () => {
    const player = await makeUser('Quinn Quiet')
    const tree = await page(player.userId, { view: 'list', type: 'tournament' })
    const props = findDeep(tree, CalendarContent)[0].props as unknown as { initialType: string; laterHref: string | null }
    expect(props.initialType).toBe('tournament')
    const plain = await page(player.userId, { view: 'list' })
    const plainProps = findDeep(plain, CalendarContent)[0].props as unknown as { initialType: string }
    expect(plainProps.initialType).toBe('all')
  })

  it('maps a sole child to an opaque key with no chips and no identifier, and keeps the reset signature per web session and managed scope', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const y = new Date().getUTCFullYear()
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const { sessionIds } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'all', capacity: 4, methods: ['cash'], priceCents: 2500, startDate: daysFromToday(5), startTime: '17:30', repeatWeekdays: null })
    await as(dave)('bookings.create', { sessionId: sessionIds[0], playerIds: [mia], method: 'cash', requestId: 'req-sole' })
    const scopeOf = (tree: unknown) => (findDeep(tree, CalendarContent)[0].props as unknown as { scope: { chips: unknown[]; items: { whose: { key: string } }[]; signature: string } }).scope
    const token = (await createSession(db, dave.userId, 'web')).token
    const first = scopeOf(await page(dave.userId, {}, token))
    expect(first.chips).toEqual([])
    expect(first.items.map((i) => i.whose.key)).toEqual(['kid0'])
    expect(JSON.stringify(first)).not.toContain(mia)
    expect(scopeOf(await page(dave.userId, { view: 'list', date: D }, token)).signature).toBe(first.signature)
    expect(scopeOf(await page(dave.userId, {})).signature).not.toBe(first.signature)
    expect(first.signature).not.toContain(mia)
    expect(first.signature).not.toContain('Mia')
  })

  it('offers a coach List, Day, Week and Month, with List showing the agenda and Month the month grid instead of the grid', async () => {
    const c = await makeProvider('Coach')
    await db.query(`UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1`, [c.providerId])
    const labels = (tree: unknown) => (findDeep(tree, Segments)[0].props as unknown as { options: { label: string; href: string; active: boolean }[] }).options
    const list = await page(c.userId, { view: 'list' })
    expect((findDeep(list, CalendarContent)[0].props as unknown as { mode: string }).mode).toBe('list')
    expect(find(list, CalendarGrid)).toHaveLength(0)
    expect(labels(list).map((o) => [o.label, o.active])).toEqual([['List', true], ['Day', false], ['Week', false], ['Month', false]])
    expect(labels(list)[1].href).toMatch(/^\/calendar\?view=day&date=\d{4}-\d{2}-\d{2}$/)
    const month = await page(c.userId, { view: 'month', date: D })
    const content = findDeep(month, CalendarContent)[0].props as unknown as { mode: string; date: string }
    expect(content.mode).toBe('month')
    expect(content.date).toBe(D)
    expect(find(month, CalendarGrid)).toHaveLength(0)
    expect(labels(month).map((o) => [o.label, o.active])).toEqual([['List', false], ['Day', false], ['Week', false], ['Month', true]])
    const day = await page(c.userId, { view: 'day', date: D })
    expect(findDeep(day, CalendarContent)).toHaveLength(0)
    expect(labels(day).map((o) => [o.label, o.active])).toEqual([['List', false], ['Day', true], ['Week', false], ['Month', false]])
  })
})
