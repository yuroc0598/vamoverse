import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { addDays, todayIn } from '@/lib/time'
import { todayOffScreen } from '@/lib/calendar-today'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'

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
const { AddMenu, CalendarActions } = await import('@/components/calendar-card')
const { CalendarContent } = await import('@/components/calendar-list/calendar-content')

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

async function page(userId: string, params: Record<string, string>) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  const shell = (await CalendarPage({ searchParams: Promise.resolve(params) })) as ReactElement<Record<string, unknown>>
  return (typeof shell.type === 'function' ? await (shell.type as (p: unknown) => Promise<unknown>)(shell.props) : shell) as ReactElement
}

async function coach() {
  const c = await makeProvider('Coach')
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1`, [c.providerId])
  return c
}

const TODAY = todayIn('America/Los_Angeles')
const headerProps = (tree: unknown) => findDeep(tree, (el) => el.type === CalendarActions)[0].props as unknown as { today: string | null; addItems: unknown[]; moreItems: { href: string; label: string }[] }

describe('when Today is offered', () => {
  const week = (date: string) => Array.from({ length: 7 }, (_, i) => addDays(date, i - new Date(`${date}T12:00:00Z`).getUTCDay()))

  it('never on the List, only off today on Day, only when the shown week leaves today out, only when the month is not the current one', () => {
    expect(todayOffScreen('list', TODAY, TODAY)).toBe(false)
    expect(todayOffScreen('list', addDays(TODAY, 40), TODAY)).toBe(false)
    expect(todayOffScreen('day', TODAY, TODAY)).toBe(false)
    expect(todayOffScreen('day', addDays(TODAY, 1), TODAY)).toBe(true)
    expect(todayOffScreen('day', addDays(TODAY, -1), TODAY)).toBe(true)
    const days = week(TODAY)
    for (const d of days) expect(todayOffScreen('week', d, TODAY)).toBe(false)
    expect(todayOffScreen('week', addDays(days[0], -1), TODAY)).toBe(true)
    expect(todayOffScreen('week', addDays(days[6], 1), TODAY)).toBe(true)
  })

  it('month: any date in the current month keeps it hidden, the first and last day of the neighbours show it', () => {
    const first = `${TODAY.slice(0, 7)}-01`
    const last = addDays(`${addDays(first, 31).slice(0, 7)}-01`, -1)
    for (const d of [first, TODAY, last]) expect(todayOffScreen('month', d, TODAY)).toBe(false)
    expect(todayOffScreen('month', addDays(first, -1), TODAY)).toBe(true)
    expect(todayOffScreen('month', addDays(last, 1), TODAY)).toBe(true)
  })
})

describe('Today at the edges, with fixed dates', () => {
  it('month: today on the first or last day of the shown month is on screen; the day before or after is not', () => {
    expect(todayOffScreen('month', '2026-12-15', '2026-12-01')).toBe(false)
    expect(todayOffScreen('month', '2026-12-15', '2026-12-31')).toBe(false)
    expect(todayOffScreen('month', '2026-12-15', '2026-11-30')).toBe(true)
    expect(todayOffScreen('month', '2026-12-15', '2027-01-01')).toBe(true)
  })

  it('week: Sunday to Saturday, so today on either end is on screen and the day outside is not', () => {
    expect(todayOffScreen('week', '2026-12-09', '2026-12-06')).toBe(false)
    expect(todayOffScreen('week', '2026-12-09', '2026-12-12')).toBe(false)
    expect(todayOffScreen('week', '2026-12-09', '2026-12-05')).toBe(true)
    expect(todayOffScreen('week', '2026-12-09', '2026-12-13')).toBe(true)
    expect(todayOffScreen('day', '2026-12-09', '2026-12-09')).toBe(false)
    expect(todayOffScreen('day', '2026-12-09', '2026-12-10')).toBe(true)
  })
})

describe('the single-row header', () => {
  const html = (today: string | null) => renderToStaticMarkup(CalendarActions({ today, addItems: [{ key: 'lesson', label: 'Lesson' }], moreItems: [{ href: '/calendar/courts?view=day&date=2026-12-05', label: 'Courts' }] }) as ReactElement)

  it('is the header action cluster: Today then ⋯ then + in the Emerald page header, with no title of its own', () => {
    const m = html('/calendar?view=day&date=2026-12-05')
    expect(m).not.toContain('>Calendar<')
    expect(m).not.toContain('flex-col')
    expect(m).not.toContain('flex-wrap')
    expect(m.indexOf('>Today<')).toBeLessThan(m.indexOf('⋯'))
    expect(m.indexOf('⋯')).toBeLessThan(m.indexOf('>+<'))
    expect(m).toContain('href="/calendar?view=day&amp;date=2026-12-05"')
  })

  it('+ is the 44px white primary square on mint, ⋯ the 44px white pill, and Today the white 44px action; ⋯ opens only Courts', () => {
    const m = html('/calendar?view=week&date=2026-12-05')
    const add = /<summary class="([^"]*)" aria-label="Add">\+<\/summary>/.exec(m)
    expect(add).not.toBeNull()
    const tokens = add![1].split(' ')
    for (const token of ['w-11', 'px-0', 'min-h-11', 'bg-emerald-pearl-pure-white', 'text-emerald-pearl-emerald-green']) expect(tokens, token).toContain(token)
    expect(tokens.some((t) => t === 'bg-clay-500' || t.includes('#'))).toBe(false)
    expect(m).toMatch(/<summary aria-label="More" class="[^"]*border-emerald-pearl-line[^"]*bg-white[^"]*text-emerald-pearl-fir[^"]*w-11[^"]*">⋯<\/summary>/)
    expect(m).toMatch(/<a class="[^"]*min-h-11[^"]*border-emerald-pearl-line[^"]*bg-white[^"]*text-emerald-pearl-fir[^"]*" href="[^"]+">Today<\/a>/)
    expect(m).toContain('href="/calendar/courts?view=day&amp;date=2026-12-05"')
    expect(m.match(/<a [^>]*href="\/calendar\/courts[^"]*"/g)).toHaveLength(1)
    expect(m).not.toContain('/me/public-page')
    for (const word of ['Tools', 'Time between']) expect(m).not.toContain(word)
  })

  it('the header + and ⋯ panels are anchored to the right edge at every width, so neither can run off a phone screen', () => {
    const m = html('/calendar?view=day&date=2026-12-05')
    const panels = [...m.matchAll(/<div class="absolute ([^"]*)">/g)].map((x) => x[1].split(' '))
    expect(panels).toHaveLength(2)
    for (const tokens of panels) {
      expect(tokens).toContain('right-0')
      expect(tokens.some((t) => t === 'left-0' || t.endsWith(':left-0') || t.endsWith(':right-0') || t === 'sm:left-auto')).toBe(false)
      expect(tokens).toContain('max-w-[calc(100vw-2rem)]')
    }
  })

  it('the other Add variants keep their own anchors', () => {
    const plain = renderToStaticMarkup(AddMenu({ items: [{ key: 'lesson', label: 'Lesson' }] }) as ReactElement)
    expect(plain).toContain('left-0 sm:left-auto sm:right-0')
    const small = renderToStaticMarkup(AddMenu({ items: [{ key: 'lesson', label: 'Lesson' }], start: { date: '2026-12-05', time: '09:00' }, small: true }) as ReactElement)
    expect(small).toMatch(/<div class="absolute [^"]*\bright-0\b/)
    expect(small).not.toContain('left-0')
  })

  it('has no Today at all when there is nowhere to go back to', () => {
    expect(html(null)).not.toContain('Today')
  })
})

describe('the coach route', () => {
  it('Day: Today jumps to the now-line when today is open, else to the same view at today', async () => {
    const c = await coach()
    expect(headerProps(await page(c.userId, { view: 'day', date: TODAY })).today).toBe('#now')
    const other = addDays(TODAY, 3)
    expect(headerProps(await page(c.userId, { view: 'day', date: other })).today).toBe(`/calendar?view=day&date=${TODAY}&now=1`)
  })

  it('Week: Today jumps to the now-line in the current week, else stays in the current week', async () => {
    const c = await coach()
    expect(headerProps(await page(c.userId, { view: 'week', date: TODAY })).today).toBe('#now')
    expect(headerProps(await page(c.userId, { view: 'week', date: addDays(TODAY, 8) })).today).toBe(`/calendar?view=week&date=${TODAY}`)
  })

  it('Month: Today is always there and stays in the current month; List scrolls to today', async () => {
    const c = await coach()
    expect(headerProps(await page(c.userId, { view: 'month', date: TODAY })).today).toBe(`/calendar?view=month&date=${TODAY}`)
    expect(headerProps(await page(c.userId, { view: 'month', date: addDays(TODAY, 35) })).today).toBe(`/calendar?view=month&date=${TODAY}`)
    expect(headerProps(await page(c.userId, { view: 'list' })).today).toBe('/calendar?view=list&now=1#today')
  })

  it('Today keeps the chosen scope; ⋯ is retired (Courts and Time between lessons live in Settings → Coaching), Add items still come from coach.nav', async () => {
    const c = await coach()
    const props = headerProps(await page(c.userId, { view: 'day', date: addDays(TODAY, 2), who: 'teach' }))
    expect(props.today).toBe(`/calendar?view=day&date=${TODAY}&who=teach&now=1`)
    expect(props.moreItems).toEqual([])
    expect(props.addItems.length).toBeGreaterThan(0)
  })

  it('the date row keeps ‹ date › and no longer carries Today, so Today appears once', async () => {
    const c = await coach()
    const tree = await page(c.userId, { view: 'day', date: addDays(TODAY, 2) })
    const [nav] = findDeep(tree, (el) => typeof el.type === 'function' && (el.type as { name?: string }).name === 'Nav')
    const m = renderToStaticMarkup((nav.type as (p: unknown) => ReactElement)(nav.props))
    expect(m).toContain('aria-label="Earlier"')
    expect(m).toContain('aria-label="Later"')
    expect(m).not.toContain('Today')
    expect(m.match(/<h2/g)).toHaveLength(1)
  })

  it('the coach Month no longer repeats Today in its own bar, while a player’s Month keeps Today only in the header', async () => {
    const c = await coach()
    const coachTree = await page(c.userId, { view: 'month', date: addDays(TODAY, 35) })
    const [content] = findDeep(coachTree, (el) => el.type === CalendarContent)
    expect(content.props).toMatchObject({ mode: 'month', hideToday: true })
    expect(renderToStaticMarkup(content).match(/>Today</g)).toHaveLength(1)
    const player = await makeUser('Pat Player')
    const playerTree = await page(player.userId, { view: 'month', date: addDays(TODAY, 35) })
    const [pc] = findDeep(playerTree, (el) => el.type === CalendarContent)
    expect(pc.props.hideToday).toBe(true)
    const phtml = renderToStaticMarkup({ ...pc, props: { ...pc.props, after: undefined } } as ReactElement)
    expect(phtml.match(/>Today</g)).toHaveLength(1)
    const actions = (pc.props as unknown as { frame: { actions: ReactElement } }).frame.actions
    expect(renderToStaticMarkup(actions)).toMatch(/href="\/calendar\?view=month&amp;date=\d{4}-\d{2}-\d{2}">Today</)
    expect(findDeep(playerTree, (el) => el.type === CalendarActions)).toHaveLength(0)
  })
})
