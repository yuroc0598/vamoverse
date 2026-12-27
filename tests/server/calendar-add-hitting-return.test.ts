import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { addDays, todayIn } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'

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
const { default: NewOfferingPage } = await import('@/app/(app)/offerings/new/page')
const { AddMenu, CalendarActions } = await import('@/components/calendar-card')

beforeEach(resetDb)

type Node = ReactElement<Record<string, unknown>>
function findDeep(node: unknown, match: (el: Node) => boolean, out: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((n) => findDeep(n, match, out))
  else if (node && typeof node === 'object' && !(node instanceof Date) && !('props' in (node as object))) Object.values(node as object).forEach((v) => findDeep(v, match, out))
  else if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (match(el)) out.push(el)
    Object.values((el.props ?? {}) as Record<string, unknown>).forEach((v) => { if (v && typeof v === 'object') findDeep(v, match, out) })
  }
  return out
}

async function signIn(userId: string) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
}
async function calendar(userId: string, params: Record<string, string>) {
  await signIn(userId)
  const shell = (await CalendarPage({ searchParams: Promise.resolve(params) })) as ReactElement<Record<string, unknown>>
  return (typeof shell.type === 'function' ? await (shell.type as (p: unknown) => Promise<unknown>)(shell.props) : shell) as ReactElement
}
const headerProps = (tree: unknown) => findDeep(tree, (el) => el.type === CalendarActions)[0].props as unknown as { addItems: { key: string; label: string }[]; addOrigin?: string }
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'))
const TODAY = todayIn('America/Los_Angeles')
const ITEMS = [{ key: 'lesson', label: 'Add a lesson' }, { key: 'group', label: 'Add a group lesson' }, { key: 'hitting', label: 'Add paid hitting times' }, { key: 'camp', label: 'New camp' }, { key: 'tournament', label: 'New tournament' }] as const

async function hitter() {
  const h = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1`, [h.providerId])
  return h
}
async function coachBoth() {
  const c = await makeProvider('Alex Rivera')
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1`, [c.providerId])
  return c
}

describe('the Calendar header Add menu carries its Calendar state to Add paid hitting only', () => {
  it('passes the sanitized view, date and who of the shown Calendar to the coach header', async () => {
    const h = await hitter()
    const date = addDays(TODAY, 3)
    for (const view of ['list', 'day', 'week', 'month']) {
      const props = headerProps(await calendar(h.userId, { view, date }))
      expect(props.addOrigin, view).toBe(view === 'list' ? `/calendar?view=list&date=${date}` : `/calendar?view=${view}&date=${date}`)
    }
  })

  it('rebuilds the origin from validated state, so a hostile view, date or who never reaches the link', async () => {
    const h = await hitter()
    const hostile = headerProps(await calendar(h.userId, { view: 'evil', date: 'not-a-date', who: 'x'.repeat(10) }))
    expect(hostile.addOrigin).toMatch(/^\/calendar\?view=[a-z]+&date=\d{4}-\d{2}-\d{2}&who=x{10}$/)
    expect(hostile.addOrigin).not.toContain('evil')
    const plain = headerProps(await calendar(h.userId, {}))
    expect(plain.addOrigin).toMatch(/^\/calendar\?view=[a-z]+&date=\d{4}-\d{2}-\d{2}$/)
  })

  it('renders the origin on every item', () => {
    const origin = `/calendar?view=week&date=${TODAY}`
    const html = renderToStaticMarkup(createElement(AddMenu, { items: [...ITEMS], origin, tone: 'light' }))
    const enc = encodeURIComponent(origin)
    expect(hrefs(html)).toEqual([`/offerings/new?kind=private&from=${enc}`, `/offerings/new?kind=group&from=${enc}`, `/offerings/new?kind=hitting&from=${enc}`, `/events/new?from=${enc}`, `/events/new?kind=match&from=${enc}`])
    const without = renderToStaticMarkup(createElement(AddMenu, { items: [...ITEMS], tone: 'light' }))
    expect(hrefs(without)).toEqual(['/offerings/new?kind=private', '/offerings/new?kind=group', '/offerings/new?kind=hitting', '/events/new', '/events/new?kind=match'])
  })

  it('keeps the grid empty-slot Add exactly as before: its start time and no origin', () => {
    const start = { date: addDays(TODAY, 1), time: '09:00' }
    const html = renderToStaticMarkup(createElement(AddMenu, { items: [...ITEMS], start, small: true }))
    expect(hrefs(html)).toEqual([`/offerings/new?kind=private&date=${start.date}&time=${start.time}`, `/offerings/new?kind=group&date=${start.date}&time=${start.time}`, `/offerings/new?kind=hitting&date=${start.date}&time=${start.time}`, `/events/new?date=${start.date}`, `/events/new?kind=match&date=${start.date}`])
    expect(html).not.toContain('from=')
  })

  it('only the coach header Add carries the origin: the page passes it once and the grid slot Add passes none', () => {
    const source = readFileSync('src/app/(app)/calendar/page.tsx', 'utf8')
    expect(source.match(/addOrigin=/g)).toHaveLength(1)
    expect(source).toContain('addOrigin={calendarOrigin(state)}')
    expect(source.match(/<AddMenu /g)).toHaveLength(1)
    expect(source).toContain('<AddMenu items={nav.add} start={d.addStart} small />')
    expect(source.match(/<AddMenu\b[^>]*\borigin=\{/g)).toBeNull()
    expect(source.match(/<CalendarActions /g)).toHaveLength(1)
  })

  it('CalendarActions hands the origin to its Add menu and is unchanged without it', () => {
    const origin = `/calendar?view=day&date=${TODAY}`
    const enc = encodeURIComponent(origin)
    const withOrigin = renderToStaticMarkup(createElement(CalendarActions, { today: null, addItems: [...ITEMS], addOrigin: origin, moreItems: [] }))
    expect(hrefs(withOrigin).filter((h) => h.includes('from='))).toEqual([`/offerings/new?kind=private&from=${enc}`, `/offerings/new?kind=group&from=${enc}`, `/offerings/new?kind=hitting&from=${enc}`, `/events/new?from=${enc}`, `/events/new?kind=match&from=${enc}`])
    const without = renderToStaticMarkup(createElement(CalendarActions, { today: null, addItems: [...ITEMS], moreItems: [] }))
    expect(without).not.toContain('from=')
  })

  it('the coach header for a hitting provider really offers Add paid hitting with the origin', async () => {
    const h = await hitter()
    const tree = await calendar(h.userId, { view: 'week', date: addDays(TODAY, 2) })
    const props = headerProps(tree)
    expect(props.addItems.map((i) => i.key)).toContain('hitting')
    const html = renderToStaticMarkup(createElement(CalendarActions, { today: null, addItems: props.addItems as never, addOrigin: props.addOrigin, moreItems: [] }))
    expect(hrefs(html).filter((x) => x.startsWith('/offerings/new?kind=hitting'))).toEqual([`/offerings/new?kind=hitting&from=${encodeURIComponent(`/calendar?view=week&date=${addDays(TODAY, 2)}`)}`])
  })
})

describe('the Add paid hitting form returns to the Calendar it came from', () => {
  const form = async (userId: string, params: Record<string, string>) => {
    await signIn(userId)
    return renderToStaticMarkup((await NewOfferingPage({ searchParams: Promise.resolve(params) })) as ReactElement)
  }
  const backs = (html: string) => [...html.matchAll(/<a [^>]*>(?:(?!<\/a>).)*lucide-chevron-left(?:(?!<\/a>).)*<\/a>/gs)].map((m) => m[0])

  it('shows one round Calendar Back with the same view, date and who, and it is a plain link, not a form action', async () => {
    const h = await hitter()
    const origin = `/calendar?view=week&date=${addDays(TODAY, 2)}`
    const html = await form(h.userId, { kind: 'hitting', from: origin })
    const all = backs(html)
    expect(all).toHaveLength(1)
    expect(all[0]).toContain(`href="${origin.replace(/&/g, '&amp;')}"`)
    expect(all[0]).toContain('aria-label="Calendar"')
    expect(all[0]).not.toContain('<button')
    expect(html.indexOf('lucide-chevron-left')).toBeLessThan(html.indexOf('<h1'))
    const who = `/calendar?view=day&date=${TODAY}&who=${encodeURIComponent('Sam O')}`
    expect(backs(await form(h.userId, { kind: 'hitting', from: who }))[0]).toContain(`href="${who.replace(/&/g, '&amp;')}"`)
  })

  it('always shows a Back: safe origins navigate back, anything else falls back to Calendar', async () => {
    const h = await hitter()
    const plain = await form(h.userId, { kind: 'hitting' })
    expect(backs(plain)).toHaveLength(1)
    expect(backs(plain)[0]).toContain('href="/calendar"')
    for (const from of ['/hitting', '/lessons', '/me', '/students', '/money', '/calendar/courts', '/calendar?view=week&date=' + TODAY]) {
      const html = await form(h.userId, { kind: 'hitting', from })
      expect(backs(html), from).toHaveLength(1)
      expect(backs(html)[0], from).toContain(`href="${from.replace(/&/g, '&amp;')}"`)
    }
    for (const from of ['//evil.example', 'https://evil.example/calendar', 'calendar', '']) {
      const html = await form(h.userId, { kind: 'hitting', from })
      expect(backs(html), from).toHaveLength(1)
      expect(backs(html)[0], from).toContain('href="/calendar"')
    }
    expect(backs(await form(h.userId, { kind: 'hitting', from: '/calendar'.repeat(60) }))).toHaveLength(1)
  })

  it('passes the origin through untouched and drops only unsafe ones', async () => {
    const h = await hitter()
    const html = await form(h.userId, { kind: 'hitting', from: `/calendar?view=week&date=${TODAY}&evil=1&view=list#frag` })
    expect(backs(html)).toHaveLength(1)
    expect(backs(html)[0]).toContain('/calendar?view=week')
    const junk = await form(h.userId, { kind: 'hitting', from: '/calendar?view=bogus&date=2030-13-45&who=' })
    expect(backs(junk)).toHaveLength(1)
    expect(backs(junk)[0]).toContain('href="/calendar?view=bogus')
  })

  it('shows a Back on every new form', async () => {
    const c = await coachBoth()
    const origin = `/calendar?view=week&date=${TODAY}`
    const lesson = await form(c.userId, { from: origin })
    expect(backs(lesson)).toHaveLength(1)
    expect(backs(lesson)[0]).toContain(`href="${origin.replace(/&/g, '&amp;')}"`)
    expect(backs(await form(c.userId, { kind: 'hitting', from: origin }))).toHaveLength(1)
    expect(backs(await form(c.userId, { kind: 'group', from: origin }))).toHaveLength(1)
  })

  it('does not change the form behind the Back: same header, same fields, same start from a date and time', async () => {
    const h = await hitter()
    const origin = `/calendar?view=day&date=${addDays(TODAY, 4)}`
    const query = { kind: 'hitting', date: addDays(TODAY, 4), time: '23:30' }
    const withBack = await form(h.userId, { ...query, from: origin })
    const without = await form(h.userId, query)
    expect(backs(withBack)).toHaveLength(1)
    expect(backs(without)).toHaveLength(1)
    expect(withBack.replace(backs(withBack)[0], backs(without)[0])).toBe(without)
  })
})
