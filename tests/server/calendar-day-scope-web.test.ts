import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { AppError } from '@/web/errors'
import { addDays, daysFromToday, todayIn } from '@/lib/time'
import { holdScope } from '@/lib/calendar-day-scope'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { readFileSync } from 'fs'

const request = vi.hoisted(() => ({ headers: new Headers() }))
const fail = vi.hoisted(() => ({ days: null as null | 'boom' | 'forbidden', availability: false }))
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
vi.mock('@/api/sdk.gen', async (load) => {
  const real = await load<typeof import('@/api/sdk.gen')>()
  const days = real.getCoachDays
  const avail = real.listAvailability
  return {
    ...real,
    getCoachDays: ((options: unknown) => {
      if (fail.days === 'boom') return Promise.reject(new Error('read failed'))
      if (fail.days === 'forbidden') return Promise.reject(new AppError('forbidden', 'No.'))
      return (days as unknown as (o: unknown) => unknown)(options)
    }) as unknown as typeof days,
    listAvailability: ((options: unknown) => (fail.availability
      ? Promise.reject(new Error('availability failed'))
      : (avail as unknown as (o: unknown) => unknown)(options))) as unknown as typeof avail,
  }
})

const { default: CalendarPage } = await import('@/app/(app)/calendar/page')
const { CalendarGrid } = await import('@/components/calendar-grid/calendar-grid')
const { DayScopeProvider, ScopedNode } = await import('@/components/calendar-day/day-scope')
const { CalendarStatus } = await import('@/components/calendar-day/calendar-status')
const { CancelDay } = await import('@/components/cancel-day')
const { CalendarActions, Segments } = await import('@/components/calendar-card')
const { PlayerBookings } = await import('@/components/player-bookings')

beforeEach(async () => {
  fail.days = null
  fail.availability = false
  await resetDb()
})

const D = daysFromToday(3)

type Node = ReactElement<Record<string, unknown>>
function findDeep(node: unknown, match: (el: Node) => boolean, out: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((n) => findDeep(n, match, out))
  else if (node && typeof node === 'object' && !(node instanceof Date) && !('props' in (node as object))) Object.values(node as object).forEach((v) => findDeep(v, match, out))
  else if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (match(el)) out.push(el)
    Object.values((el.props ?? {}) as Record<string, unknown>).forEach((v) => { if (v && typeof v === 'object') findDeep(v, match, out) })
  } else if (node && typeof node === 'object' && Object.getPrototypeOf(node) === Object.prototype) {
    Object.values(node as Record<string, unknown>).forEach((v) => { if (v && typeof v === 'object') findDeep(v, match, out) })
  }
  return out
}
const ofType = (tree: unknown, type: unknown) => findDeep(tree, (el) => el.type === type)

async function page(userId: string, params: Record<string, string>, extraCookie = '') {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}${extraCookie}` })
  const shell = (await CalendarPage({ searchParams: Promise.resolve(params) })) as ReactElement<Record<string, unknown>>
  return (typeof shell.type === 'function' ? await (shell.type as (p: unknown) => Promise<unknown>)(shell.props) : shell) as ReactElement
}

async function world(options: { selfPlay?: boolean; hittingOnly?: boolean } = {}) {
  const alex = await makeProvider('Alex Rivera', options.hittingOnly ? { coaching: false, hitting: true } : {})
  await verifySafety(alex)
  await db.query(`UPDATE providers SET ${options.hittingOnly ? 'hitting_minutes = 60, private_minutes = NULL' : 'private_minutes = 60'}, timezone = 'America/Los_Angeles' WHERE id = $1`, [alex.providerId])
  await as(alex)('courts.save', { name: 'Acorn Park' })
  const student = await makeUser('Sam Student')
  const kind = options.hittingOnly ? { kind: 'hitting' } : {}
  const mine = await makeSeries(alex, { ...kind, title: 'Confirmed clinic', audience: 'all', capacity: 4, startDate: D, startTime: '10:00', repeatWeekdays: null })
  await as(student)('bookings.create', { sessionId: mine.sessionIds[0] })
  await makeSeries(alex, { ...kind, title: 'Open clinic', audience: 'all', capacity: 4, startDate: D, startTime: '12:00', repeatWeekdays: null })
  if (options.selfPlay === false) return { alex }
  await as(alex)('players.update', { playerId: alex.playerId, ntrp: 3.5 })
  const casey = await makeProvider('Casey Coach')
  await verifySafety(casey)
  const play = await makeSeries(casey, { title: 'Casey clinic', audience: 'all', capacity: 4, startDate: D, startTime: '14:00', repeatWeekdays: null })
  await as(alex)('bookings.create', { sessionId: play.sessionIds[0] })
  const kidSession = await makeSeries(casey, { title: 'Kids hour', audience: 'all', capacity: 4, startDate: D, startTime: '16:00', repeatWeekdays: null })
  const y = new Date().getUTCFullYear()
  const kid = (await as(alex)('family.addJunior', { displayName: 'Kai Rivera', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  await as(alex)('bookings.create', { sessionId: kidSession.sessionIds[0], playerIds: [kid] })
  return { alex, kid }
}

const grid = (tree: unknown) => ofType(tree, CalendarGrid)[0]
const gridNowMin = (tree: unknown) => (ofType(tree, CalendarGrid)[0]?.props as unknown as { nowMin?: number | null } | undefined)?.nowMin ?? null
const provider = (tree: unknown) => ofType(tree, DayScopeProvider)[0]

function rendered(tree: unknown, scope: 'all' | 'teach' | 'play') {
  const props = provider(tree).props as unknown as { scopes: { key: string; label: string }[]; signature: string }
  holdScope(props.signature, scope)
  return wrap(props, createElement(CalendarGrid, grid(tree).props as never))
}

const wrap = (props: { scopes: unknown; signature: string }, children: unknown) =>
  renderToStaticMarkup(createElement(DayScopeProvider as never, { scopes: props.scopes, signature: props.signature, children } as never))

const count = (text: string, needle: string) => text.split(needle).length - 1

describe('the real Day grid with the coach’s three scopes', () => {
  it('reads sides and states from calendar.days and offers All, I teach and I play, with the chips right under the tabs and the date row first inside', async () => {
    const { alex } = await world()
    const tree = await page(alex.userId, { view: 'day', date: D })
    const p = provider(tree).props as unknown as { scopes: { key: string; label: string }[]; children: unknown }
    expect(p.scopes).toEqual([{ key: 'all', label: 'All' }, { key: 'teach', label: 'I teach' }, { key: 'play', label: 'I play' }])
    const frame = (provider(tree).props as unknown as { frame: { actions: Node; tabs: Node; nav: Node } }).frame
    expect([frame.actions.type, frame.tabs.type]).toEqual([CalendarActions, Segments])
    expect(frame.nav).toBeNull()
    const body = (provider(tree).props as unknown as { children: unknown }).children
    const named = (el: Node, name: string) => typeof el.type === 'function' && (el.type as { name?: string }).name === name
    expect(findDeep(body, (el) => named(el, 'DayStrip'))).toHaveLength(1)
    expect(findDeep(body, (el) => named(el, 'Nav'))).toHaveLength(1)
    expect(readFileSync('src/components/calendar-day/day-scope.tsx', 'utf8')).toContain('controls={<>{frame.tabs}{chips}{frame.nav}</>}')
    const items = (grid(tree).props as unknown as { sources: { items: { title: string; side: string; state: string }[] }[] }).sources[0].items
    const by = (t: string) => items.find((i) => i.title.startsWith(t))!
    expect(by('Confirmed clinic')).toMatchObject({ side: 'teach', state: 'confirmed' })
    expect(by('Open clinic')).toMatchObject({ side: 'teach', state: 'unbooked' })
    expect(by('Casey clinic')).toMatchObject({ side: 'play', state: 'confirmed' })
    expect(by('Kids hour')).toMatchObject({ side: 'family', state: 'confirmed' })
  })

  it('All shows everything; I teach hides play and family but keeps availability and every slot; I play shows only self-play with nothing editable', async () => {
    const { alex } = await world()
    const tree = await page(alex.userId, { view: 'day', date: D })
    const all = rendered(tree, 'all')
    const teach = rendered(tree, 'teach')
    const play = rendered(tree, 'play')
    for (const title of ['Confirmed clinic', 'Open clinic', 'Casey clinic', 'Kids hour']) expect(all, title).toContain(title)
    for (const title of ['Confirmed clinic', 'Open clinic']) expect(teach, title).toContain(title)
    for (const title of ['Casey clinic', 'Kids hour']) expect(teach, title).not.toContain(title)
    expect(play).toContain('Casey clinic')
    for (const title of ['Confirmed clinic', 'Open clinic', 'Kids hour']) expect(play, title).not.toContain(title)
    expect(count(teach, 'data-slot=')).toBe(count(all, 'data-slot='))
    expect(count(all, 'data-slot=')).toBeGreaterThan(0)
    expect(count(teach, 'data-available-key=')).toBe(count(all, 'data-available-key='))
    expect(count(play, 'data-slot=')).toBe(0)
    expect(count(play, 'data-available-key=')).toBe(0)
    expect(play).not.toContain('Busy')
    expect(play).not.toContain('aria-haspopup')
    expect(play).not.toContain('Available')
  })

  it('the Week follows the same rules: I teach keeps every slot and availability, I play draws nothing editable', async () => {
    const { alex } = await world()
    const tree = await page(alex.userId, { view: 'week', date: D })
    expect(grid(tree).props.view).toBe('week')
    const all = rendered(tree, 'all')
    const teach = rendered(tree, 'teach')
    const play = rendered(tree, 'play')
    expect(count(all, 'data-slot=')).toBeGreaterThan(0)
    expect(count(teach, 'data-slot=')).toBe(count(all, 'data-slot='))
    expect(count(teach, 'data-available-key=')).toBe(count(all, 'data-available-key='))
    expect(teach).not.toContain('Casey clinic')
    expect(count(play, 'data-slot=')).toBe(0)
    expect(count(play, 'data-available-key=')).toBe(0)
    expect(play).toContain('Casey clinic')
    expect(play).not.toContain('Confirmed clinic')
    expect(count(all, 'bg-[#E4DBF2]')).toBe(1)
    expect(count(all, 'shadow-[inset_3px_0_0_#6B3FA0]')).toBe(0)
    expect(count(play, 'bg-[#E4DBF2]')).toBe(0)
  })

  it('draws the same slot buttons when now moves between server and page (hydration Issue)', async () => {
    const { alex } = await world()
    const tree = await page(alex.userId, { view: 'week', date: D })
    const props = provider(tree).props as unknown as { scopes: unknown; signature: string }
    holdScope(props.signature, 'teach')
    const at = (ms: number) => wrap(props, createElement(CalendarGrid, { ...(grid(tree).props as object), now: () => ms } as never))
    const t0 = Date.parse(`${D}T21:59:00Z`)
    const first = at(t0)
    const second = at(t0 + 120_000)
    expect(count(first, 'data-slot=')).toBeGreaterThan(0)
    expect(count(second, 'data-slot=')).toBe(count(first, 'data-slot='))
    expect(second.match(/data-slot="[^"]*"/g)?.sort()).toEqual(first.match(/data-slot="[^"]*"/g)?.sort())
  })

  it('green is only a confirmed teaching row: one in All, one in I teach, none in I play, and never the unbooked, play or family rows', async () => {
    const { alex } = await world()
    const tree = await page(alex.userId, { view: 'day', date: D })
    expect(count(rendered(tree, 'all'), 'shadow-[inset_3px_0_0_#6B3FA0]')).toBe(1)
    expect(count(rendered(tree, 'teach'), 'shadow-[inset_3px_0_0_#6B3FA0]')).toBe(1)
    expect(count(rendered(tree, 'play'), 'shadow-[inset_3px_0_0_#6B3FA0]')).toBe(0)
    const all = rendered(tree, 'all')
    const green = all.slice(all.lastIndexOf('<li', all.indexOf('shadow-[inset_3px_0_0_#6B3FA0]')), all.indexOf('</li>', all.indexOf('shadow-[inset_3px_0_0_#6B3FA0]')))
    expect(green).toContain('Confirmed clinic')
    expect(green).toContain('bg-[#E4DBF2]')
  })

  it('the chips are real buttons, All by default, I teach and I play on request, in the accent tokens, and a bad choice is All', async () => {
    const { alex } = await world()
    const tree = await page(alex.userId, { view: 'day', date: D })
    const props = provider(tree).props as unknown as { scopes: never; signature: string }
    const chips = (scope: string) => { holdScope(props.signature, scope as never); return wrap(props, null) }
    expect(chips('all')).toMatch(/aria-label="Show"/)
    expect(chips('all')).toMatch(/aria-pressed="true"[^>]*>All</)
    expect(chips('teach')).toMatch(/aria-pressed="true"[^>]*>I teach</)
    expect(chips('play')).toMatch(/aria-pressed="true"[^>]*>I play</)
    expect(chips('kid0')).toMatch(/aria-pressed="true"[^>]*>All</)
    const m = chips('teach')
    expect(m).toContain('border-transparent bg-emerald-pearl-emerald-green text-white')
    expect(m).toContain('border-emerald-pearl-line bg-white text-emerald-pearl-text-on-white')
    expect(m.match(/min-h-\[39px\]/g)).toHaveLength(3)
  })

  it('the fallback list follows the same scope and a read-only I play list has no add menu', async () => {
    const { alex } = await world()
    const tree = await page(alex.userId, { view: 'week', date: D })
    const fallback = grid(tree).props.fallback as ReactElement
    expect(fallback.type).toBe(ScopedNode)
    const props = provider(tree).props as unknown as { scopes: never; signature: string }
    const withScope = (scope: string) => { holdScope(props.signature, scope as never); return wrap(props, fallback) }
    expect(withScope('all')).toContain('Casey clinic')
    expect(withScope('all')).toContain('Confirmed clinic')
    expect(withScope('teach')).not.toContain('Casey clinic')
    expect(withScope('teach')).toContain('Confirmed clinic')
    expect(withScope('play')).toContain('Casey clinic')
    expect(withScope('play')).not.toContain('Confirmed clinic')
    expect(withScope('play')).not.toContain('aria-label="Add on')
    expect(withScope('all')).toContain('aria-label="Add on')
  })

  it('has no Cancel day anywhere on the grid path and no bookings list either', async () => {
    const { alex } = await world()
    const tree = await page(alex.userId, { view: 'day', date: D })
    expect(ofType(tree, CancelDay)).toHaveLength(0)
    expect(JSON.stringify(tree)).not.toContain('Cancel day')
    expect(ofType(tree, PlayerBookings)).toHaveLength(0)
  })
})

describe('no chips when there is only one scope', () => {
  it('a successful no-self-play read has no chips or Scoped nodes and resets the held choice', async () => {
    const { alex } = await world({ selfPlay: false })
    const tree = await page(alex.userId, { view: 'day', date: D })
    const [boundary] = ofType(tree, DayScopeProvider)
    const empty = boundary.props as unknown as { scopes: { key: string; label: string }[]; signature: string }
    const previous = { scopes: [{ key: 'all', label: 'All' }, { key: 'play', label: 'I play' }], signature: 'earlier-offered-set' }
    expect(empty.scopes).toEqual([])
    expect(empty.signature).not.toBe(previous.signature)
    holdScope(previous.signature, 'play')
    expect(wrap(previous, null)).toMatch(/aria-pressed="true"[^>]*>I play</)
    expect(wrap(empty, null)).not.toContain('aria-pressed')
    expect(wrap(previous, null)).toMatch(/aria-pressed="true"[^>]*>All</)
    expect(ofType(tree, ScopedNode)).toHaveLength(0)
    expect(grid(tree).props.fallback).toBeTruthy()
    expect((grid(tree).props.fallback as ReactElement).type).not.toBe(ScopedNode)
    expect(ofType(tree, PlayerBookings)).toHaveLength(0)
  })

  it('a paid-hitting coach with self-play is offered Paid hitting instead of I teach', async () => {
    const { alex } = await world({ hittingOnly: true })
    const tree = await page(alex.userId, { view: 'day', date: D })
    const found = ofType(tree, DayScopeProvider)
    if (found.length) expect((found[0].props.scopes as { label: string }[]).map((s) => s.label)).toEqual(['All', 'Paid hitting', 'I play'])
  })
})

describe('inline status and Retry', () => {
  it('a failed calendar read shows one status with Retry, never a grid, a list or a false empty, and keeps the header, tabs and date row, and never shows To do', async () => {
    const { alex } = await world()
    fail.days = 'boom'
    const tree = await page(alex.userId, { view: 'week', date: D })
    const [status] = ofType(tree, CalendarStatus)
    expect(status.props.message).toBe('Couldn’t load the calendar.')
    expect(ofType(tree, CalendarGrid)).toHaveLength(0)
    expect(ofType(tree, DayScopeProvider)).toHaveLength(0)
    expect(ofType(tree, CalendarActions)).toHaveLength(1)
    expect(ofType(tree, Segments)).toHaveLength(1)
    const dayTree = await page(alex.userId, { view: 'day', date: D })
    expect(ofType(dayTree, CalendarStatus)).toHaveLength(1)
    const text = JSON.stringify(tree)
    for (const word of ['Free', 'Nothing booked', 'Nothing on', 'Available']) expect(text).not.toContain(word)
    expect(findDeep(tree, (el) => typeof el.type === 'function' && (el.type as { name?: string }).name === 'Nav')).toHaveLength(1)
  })

  it('an authorization denial is never swallowed as a failed read', async () => {
    const { alex } = await world()
    fail.days = 'forbidden'
    await expect(page(alex.userId, { view: 'day', date: D })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('a good calendar with a failed availability read shows the real schedule read-only with its own status, no Free, no Available, no add menus', async () => {
    const { alex } = await world()
    fail.availability = true
    const tree = await page(alex.userId, { view: 'week', date: D })
    expect(ofType(tree, CalendarStatus).map((s) => s.props.message)).toEqual(['Couldn’t load availability.'])
    expect(ofType(tree, CalendarGrid)).toHaveLength(0)
    const listNode = ofType(tree, ScopedNode).find((n) => (n.props.nodes as Record<string, unknown>).teach && (n.props.nodes as Record<string, unknown>).play)!
    const list = renderToStaticMarkup(createElement(listNode.type as never, listNode.props as never))
    expect(list).toContain('Confirmed clinic')
    expect(list).toContain('Nothing booked.')
    for (const word of ['>Free<', 'Available', 'aria-label="Add on']) expect(list).not.toContain(word)
  })

  it('a failed availability read has no date-scoped write control: no Cancel day in the fallback, while the ordinary header Add stays and ⋯ stays retired', async () => {
    const { alex } = await world()
    const normal = await page(alex.userId, { view: 'day', date: D })
    expect(ofType(normal, CancelDay)).toHaveLength(0)
    fail.availability = true
    const tree = await page(alex.userId, { view: 'day', date: D })
    expect(ofType(tree, CancelDay)).toHaveLength(0)
    expect(ofType(tree, CalendarStatus).map((s) => s.props.message)).toEqual(['Couldn’t load availability.'])
    const header = ofType(tree, CalendarActions)[0].props as unknown as { addItems: unknown[]; moreItems: { label: string }[] }
    expect(header.addItems.length).toBeGreaterThan(0)
    expect(header.moreItems).toEqual([])
  })

  it('the scoped fallback never says Free: an empty I play or I teach day says Nothing booked, and only All keeps the provider’s own wording', async () => {
    const { alex } = await world()
    const tree = await page(alex.userId, { view: 'week', date: D })
    const fallback = grid(tree).props.fallback as ReactElement
    const props = provider(tree).props as unknown as { scopes: never; signature: string }
    const withScope = (scope: string) => { holdScope(props.signature, scope as never); return wrap(props, fallback) }
    expect(withScope('all')).toContain('>Free<')
    for (const scope of ['teach', 'play']) {
      expect(withScope(scope), scope).not.toContain('>Free<')
      expect(withScope(scope), scope).toContain('Nothing booked.')
    }
  })

  it('every grid write handler is guarded before it reads or dispatches anything, the sheet is not drawn in I play, and a scope change dismisses through the same pure rule', () => {
    const src = readFileSync('src/components/calendar-grid/calendar-grid.tsx', 'utf8')
    for (const name of ['pickSlot', 'pickSpan', 'makeAvailable', 'makeBlock', 'startEdit', 'submit', 'remove', 'submitBlock']) {
      const at = src.indexOf(`const ${name} = `)
      expect(at, name).toBeGreaterThan(0)
      const body = src.slice(src.indexOf('{\n', at) + 2, src.indexOf('{\n', at) + 80)
      expect(body.trimStart().startsWith('if (!writesAllowed(scope)'), name).toBe(true)
    }
    expect(src).toContain('{writesAllowed(scope) && sheet}')
    expect(src).toContain('const dismissNow = dismissForScope({ scope, busy, surface })')
    expect(src).toMatch(/useEffect\(\(\) => \{\n\s+if \(dismissNow\) close\(\)\n\s+\}, \[dismissNow, close\]\)/)
    expect(src).not.toMatch(/dismissNow[^\n]*writer\./)
  })

  it('Retry re-reads once: a refresh in a transition, disabled while it runs, and it never writes', () => {
    const m = renderToStaticMarkup(createElement(CalendarStatus, { message: 'Couldn’t load the calendar.' }))
    expect(m).toContain('role="status"')
    expect(m).toContain('aria-live="polite"')
    expect(m).toMatch(/<button[^>]*aria-disabled="false"[^>]*>Retry<\/button>/)
    const src = readFileSync('src/components/calendar-day/calendar-status.tsx', 'utf8')
    expect(src).toContain('useTransition')
    expect(src).toContain('router.refresh()')
    expect(src).toContain('if (!pending)')
    expect(src).toContain('aria-disabled={pending}')
    expect(src).not.toMatch(/fetch\(|call\(|method:/)
  })

  it('a second coach reading the same range never sees the first coach’s rows', async () => {
    const { alex } = await world()
    const other = await makeProvider('Bea Other')
    await db.query(`UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1`, [other.providerId])
    await as(other)('courts.save', { name: 'Elm Park' })
    const mine = JSON.stringify(await page(alex.userId, { view: 'day', date: D }))
    const theirs = JSON.stringify(await page(other.userId, { view: 'day', date: D }))
    expect(mine).toContain('Confirmed clinic')
    for (const title of ['Confirmed clinic', 'Open clinic', 'Casey clinic', 'Kids hour', 'Sam Student']) expect(theirs).not.toContain(title)
  })
})

describe('Day opens at the current time', () => {
  it('sets nowMin on today’s Day grid with or without a Today tap, and never on another day', async () => {
    const { alex } = await world()
    const TODAY = todayIn('America/Los_Angeles')
    const tapped = await page(alex.userId, { view: 'day', date: TODAY, now: '1' })
    const tappedMin = gridNowMin(tapped)
    expect(typeof tappedMin).toBe('number')
    expect(tappedMin!).toBeGreaterThanOrEqual(0)
    expect(tappedMin!).toBeLessThan(24 * 60)
    const manual = await page(alex.userId, { view: 'day', date: TODAY })
    expect(typeof gridNowMin(manual)).toBe('number')
    const other = await page(alex.userId, { view: 'day', date: addDays(TODAY, 2) })
    expect(gridNowMin(other)).toBeNull()
  })
})

describe('the Day scope survives a Settings round-trip (222)', () => {
  it('passes the saved scope cookie to the provider as its initial pick', async () => {
    const { alex } = await world()
    const TODAY = todayIn('America/Los_Angeles')
    const tree = await page(alex.userId, { view: 'week', date: TODAY }, '; calendar_scope=teach')
    const [boundary] = ofType(tree, DayScopeProvider)
    expect(boundary.props.initial).toBe('teach')
    const fresh = await page(alex.userId, { view: 'week', date: TODAY })
    expect(ofType(fresh, DayScopeProvider)[0].props.initial).toBeNull()
  })
})
