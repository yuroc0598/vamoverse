import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db } from '../helpers/db'
import { addDays } from '@/lib/time'
import { daysFromToday } from '../helpers/days'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, verifySafety } from '../helpers/factories'
import { updatePayMethods, createEvent, publishEvent } from '@/api/sdk.gen'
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
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: LessonsPage } = await import('@/app/(app)/lessons/page')
const { default: HittingPage } = await import('@/app/(app)/hitting/page')
const { default: OfferingPage } = await import('@/app/(app)/offerings/[id]/page')
const { default: ManageEventPage } = await import('@/app/(app)/events/[id]/page')
const { BackLink } = await import('@/components/back-to-me')

beforeEach(resetDb)

async function sign(userId: string) {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
}
async function elementOf(page: (props: never) => Promise<unknown>, userId: string, search: Record<string, string> = {}): Promise<ReactElement<Record<string, unknown>>> {
  await sign(userId)
  const element = (await page({ searchParams: Promise.resolve(search) } as never)) as ReactElement<Record<string, unknown>>
  return (typeof element.type === 'function' ? await (element.type as (props: unknown) => Promise<ReactElement<Record<string, unknown>>>)(element.props) : element)
}
async function render(page: (props: never) => Promise<unknown>, userId: string, search: Record<string, string> = {}): Promise<string> {
  await sign(userId)
  const element = (await page({ searchParams: Promise.resolve(search) } as never)) as ReactElement<Record<string, unknown>>
  return renderToStaticMarkup(await (element.type as (props: unknown) => Promise<ReactElement>)(element.props))
}
function deep(node: unknown, type: unknown, out: Record<string, unknown>[] = [], seen = new Set<unknown>()): Record<string, unknown>[] {
  if (!node || typeof node !== 'object' || seen.has(node)) return out
  seen.add(node)
  if ((node as { type?: unknown }).type === type) out.push(((node as { props?: Record<string, unknown> }).props) ?? {})
  for (const v of Object.values(node as object)) deep(v, type, out, seen)
  return out
}
function withOrigin(node: unknown, out: string[] = [], seen = new Set<unknown>()): string[] {
  if (!node || typeof node !== 'object' || seen.has(node)) return out
  seen.add(node)
  const origin = (node as { props?: { origin?: unknown } }).props?.origin
  if (typeof origin === 'string') out.push(origin)
  for (const v of Object.values(node as object)) withOrigin(v, out, seen)
  return out
}
async function detailBack(page: (props: never) => Promise<unknown>, userId: string, id: string, search: Record<string, string>) {
  await sign(userId)
  const element = (await page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(search) } as never)) as ReactElement
  const { href, label } = deep(element, BackLink)[0] as unknown as { href: string; label: string }
  return { href, label }
}

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)(updatePayMethods, { body: { venmoHandle: 'alex-tennis' } })
  const priv = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
  const group = await makeSeries(coach, { kind: 'group', title: 'Saturday Clinic', capacity: 4, priceCents: 3000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(4) })
  const camp = (title: string, kind: 'camp' | 'match', offset: number) => {
    const startDate = daysFromToday(offset)
    return kind === 'camp'
      ? { kind, title, audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14, schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 24000 }] }
      : { kind, title, audience: 'all', methods: ['venmo'], capacity: 8, schedule: { startDate, endDate: startDate, startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Open singles', priceCents: 3000, capacity: 8, division: { format: 'singles', gender: 'open' } }] }
  }
  for (const [title, kind, offset] of [['Winter Camp', 'camp', 10], ['Club Open', 'match', 12]] as const) {
    const made = await as(coach)(createEvent, { body: { locationName: 'Rally Park', ...camp(title, kind, offset) } as never })
    await as(coach)(publishEvent, { path: { eventId: made.event.id } })
  }
  const oldA = await makeSeries(coach, { kind: 'group', title: 'Old Clinic 2025', capacity: 4, priceCents: 3000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(5) })
  const oldB = await makeSeries(coach, { kind: 'private', title: 'Old Private 2026', capacity: 1, priceCents: 5000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(6) })
  await db.query(`UPDATE offerings SET start_date = '2025-12-31', start_time = '23:30', status = 'archived' WHERE id = $1`, [oldA.offering.id])
  await db.query(`UPDATE offerings SET start_date = '2026-01-01', start_time = '00:15', status = 'archived' WHERE id = $1`, [oldB.offering.id])
  return { coach, priv, group }
}

const pressed = (m: string) => [...m.matchAll(/aria-pressed="true"[^>]*>([^<]*)</g)].map((x) => x[1])
const titles = (m: string) => [...m.matchAll(/<span class="block text-sm font-bold[^"]*">([^<]*)<\/span>/g)].map((x) => x[1])

describe('Me → Lessons: Current type chips and Past year chips', () => {
  it('shows All, Private, Group and Camps & events with All on and every current row, then the tools block, then Past years newest first, and keeps the old order and destinations', async () => {
    const { coach } = await world()
    const m = await render(LessonsPage, coach.userId)
    expect(m).toContain('aria-label="Current lesson type"')
    expect(m).toContain('aria-label="Past lesson year"')
    const currentGroup = m.slice(m.indexOf('aria-label="Current lesson type"'), m.indexOf('aria-label="Past lesson year"'))
    expect(pressed(currentGroup)).toEqual(['All'])
    expect([...currentGroup.matchAll(/type="button"[^>]*>([^<]*)<\/button>/g)].map((x) => x[1])).toEqual(['All', 'Private', 'Group', 'Camps &amp; events'])
    for (const t of ['Private', 'Saturday Clinic', 'Winter Camp', 'Club Open']) expect(titles(m)).toContain(t)
    expect(m.indexOf('Current lesson type')).toBeLessThan(m.indexOf('>Packages<'))
    expect(m.indexOf('>Packages<')).toBeLessThan(m.indexOf('Past lesson year'))
    expect(m.indexOf('Past lesson year')).toBeLessThan(m.indexOf('Add a lesson'))
    const pastGroup = m.slice(m.indexOf('aria-label="Past lesson year"'))
    expect([...pastGroup.slice(0, pastGroup.indexOf('</div>')).matchAll(/type="button"[^>]*>([^<]*)<\/button>/g)].map((x) => x[1])).toEqual(['All', '2026', '2025'])
    expect(pressed(pastGroup.slice(0, pastGroup.indexOf('</div>')))).toEqual(['All'])
    expect(titles(m)).toContain('Old Clinic 2025')
    expect(titles(m)).toContain('Old Private 2026')
    expect(m).toContain('href="/events/')
    expect(m).toContain('href="/offerings/')
  })

  it('gives every lesson row the round kind chip in front of its title', async () => {
    const { coach } = await world()
    const m = await render(LessonsPage, coach.userId)
    const chips = [...m.matchAll(/rounded-full[^"]*h-7 w-7/g)]
    expect(chips.length).toBeGreaterThanOrEqual(4)
    for (const t of ['Private', 'Saturday Clinic', 'Winter Camp', 'Club Open']) {
      const at = m.indexOf(`>${t}</span>`)
      expect(at, t).toBeGreaterThan(-1)
      expect(m.slice(Math.max(0, at - 4000), at)).toContain('h-7 w-7')
    }
  })

  it('puts the Current type chips on the green controls band and the Past year chips on the white sheet, with the page title and Back in the green header', async () => {
    const { coach } = await world()
    const m = await render(LessonsPage, coach.userId)
    const controlsAt = m.indexOf('data-ep-controls')
    const sheetAt = m.indexOf('data-ep-sheet')
    expect(m.indexOf('>Lessons</h1>')).toBeLessThan(controlsAt)
    expect(controlsAt).toBeLessThan(sheetAt)
    const typeAt = m.indexOf('aria-label="Current lesson type"')
    const yearAt = m.indexOf('aria-label="Past lesson year"')
    expect(typeAt).toBeGreaterThan(controlsAt)
    expect(typeAt).toBeLessThan(sheetAt)
    expect(yearAt).toBeGreaterThan(sheetAt)
    const typeChips = m.slice(typeAt, sheetAt)
    expect(typeChips).toMatch(/aria-pressed="true"[^>]*bg-emerald-pearl-emerald-green text-white[^>]*>All</)
    expect(typeChips).toMatch(/aria-pressed="false"[^>]*border-emerald-pearl-line bg-white[^>]*>Private</)
    const yearChips = m.slice(yearAt)
    expect(yearChips).toMatch(/aria-pressed="true"[^>]*bg-emerald-pearl-emerald-green text-white[^>]*>All</)
    expect(yearChips).toMatch(/aria-pressed="false"[^>]*bg-emerald-pearl-pearl-white[^>]*>2026</)
    expect(yearChips.slice(0, yearChips.indexOf('</div>')).match(/min-h-11/g)).toHaveLength(3)
    expect(m).toMatch(/<a aria-label="[^"]*" data-log="me\.subBack"[^>]*href="\/me"/)
    expect(m.match(/aria-label="Current lesson type"/g)).toHaveLength(1)
  })

  it('keeps Paid hitting titled Paid hitting on the same green and white shell with no filter band', async () => {
    const { coach } = await world()
    await db.query(`UPDATE providers SET offers_hitting = true, hitting_minutes = 45 WHERE id = $1`, [coach.providerId])
    await makeSeries(coach, { kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
    const m = await render(HittingPage, coach.userId)
    expect(m).toContain('data-ep-page="true"')
    expect(m).toMatch(/<h1 [^>]*>Paid hitting<\/h1>/)
    expect(m).not.toContain('>Lessons</h1>')
    expect(m).not.toContain('data-ep-controls')
    expect(m).toMatch(/href="\/me"/)
  })

  it('does not filter Paid hitting', async () => {
    const { coach } = await world()
    await db.query(`UPDATE providers SET offers_hitting = true, hitting_minutes = 45 WHERE id = $1`, [coach.providerId])
    await makeSeries(coach, { kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
    const m = await render(HittingPage, coach.userId)
    expect(m).not.toContain('Current lesson type')
    expect(m).not.toContain('Past lesson year')
    expect(m).not.toContain('aria-pressed')
    expect(m).toContain('Paid hitting')
  })

  it('keeps the plain Nothing yet. state when there is no current row, and no Past section when nothing is past', async () => {
    const coach = await makeProvider('Pat Coach')
    const m = await render(LessonsPage, coach.userId)
    expect(m).toContain('Nothing yet.')
    expect(m).not.toContain('Current lesson type')
    expect(m).not.toContain('Past lesson year')
  })
})

describe('the selected facets survive the dedicated Back from a linked offering or event', () => {
  const ORIGIN = '/lessons?type=group&year=2025'
  const ENCODED = encodeURIComponent(ORIGIN)

  it('shows the route selection, and puts it on every linked row and the price sheet details link', async () => {
    const { coach } = await world()
    const m = await render(LessonsPage, coach.userId, { type: 'group', year: '2025' })
    const current = m.slice(m.indexOf('aria-label="Current lesson type"'), m.indexOf('aria-label="Past lesson year"'))
    expect(pressed(current)).toEqual(['Group'])
    expect(titles(m)).toContain('Saturday Clinic')
    expect(titles(m)).not.toContain('Winter Camp')
    expect(titles(m)).not.toContain('Old Private 2026')
    expect(titles(m)).toContain('Old Clinic 2025')
    const hrefs = [...m.matchAll(/href="(\/(?:offerings|events)\/[^"]+)"/g)].map((x) => x[1]).filter((h) => !h.startsWith('/offerings/new'))
    expect(hrefs.length).toBeGreaterThan(0)
    expect(hrefs.every((h) => h.includes(`from=${ENCODED}`))).toBe(true)
    const tree = await elementOf(LessonsPage, coach.userId, { type: 'group', year: '2025' })
    const origins = withOrigin(tree)
    expect(origins.length).toBeGreaterThan(0)
    expect(origins.every((o) => o === ORIGIN)).toBe(true)
    const source = readFileSync('src/app/(app)/lessons/price-sheet-row.tsx', 'utf8')
    expect(source).toContain('href={origin ? withFrom(`/offerings/${offeringId}`, origin) : `/offerings/${offeringId}`}')
    expect(source).toContain('origin?: string')
  })

  it('goes Back to Lessons with both selections from an offering and from an event, and ignores anything else', async () => {
    const { coach, priv } = await world()
    const [event] = await db.query<{ id: string }>(`SELECT id FROM events WHERE title = 'Winter Camp'`)
    const offeringId = priv.offering.id
    for (const [page, id] of [[OfferingPage, offeringId], [ManageEventPage, event.id]] as const) {
      expect(await detailBack(page, coach.userId, id, { from: ORIGIN })).toEqual({ href: ORIGIN, label: 'Lessons' })
      expect(await detailBack(page, coach.userId, id, { from: `${ORIGIN}&evil=1&next=https%3A%2F%2Fx.example` })).toEqual({ href: ORIGIN, label: 'Lessons' })
      expect(await detailBack(page, coach.userId, id, { from: '/lessons?type=hitting&year=abcd' })).toEqual({ href: '/lessons', label: 'Lessons' })
      expect(await detailBack(page, coach.userId, id, {})).toEqual({ href: '/lessons', label: 'Lessons' })
      expect(await detailBack(page, coach.userId, id, { from: 'https://evil.example/lessons' })).toEqual({ href: '/lessons', label: 'Lessons' })
      expect(await detailBack(page, coach.userId, id, { from: '//evil.example' })).toEqual({ href: '/lessons', label: 'Lessons' })
      expect(await detailBack(page, coach.userId, id, { from: '/money' })).toEqual(page === ManageEventPage ? { href: '/money', label: 'Money' } : { href: '/lessons', label: 'Lessons' })
      expect(await detailBack(page, coach.userId, id, { from: '/moneyx' })).toEqual({ href: '/lessons', label: 'Lessons' })
    }
  })

  it('treats an invalid or ineligible selection as All and keeps Paid hitting untouched', async () => {
    const { coach } = await world()
    const m = await render(LessonsPage, coach.userId, { type: 'bogus', year: '2019' })
    const current = m.slice(m.indexOf('aria-label="Current lesson type"'), m.indexOf('aria-label="Past lesson year"'))
    expect(pressed(current)).toEqual(['All'])
    expect(pressed(m.slice(m.indexOf('aria-label="Past lesson year"')).split('</div>')[0])).toEqual(['All'])
    await db.query(`UPDATE providers SET offers_hitting = true, hitting_minutes = 45 WHERE id = $1`, [coach.providerId])
    const hit = await makeSeries(coach, { kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
    const h = await render(HittingPage, coach.userId, { type: 'group', year: '2025' })
    expect(h).not.toContain('from=%2Flessons')
    expect(h).not.toContain('aria-pressed')
    expect(await detailBack(OfferingPage, coach.userId, hit.offering.id, { from: ORIGIN })).toEqual({ href: '/hitting', label: 'Paid hitting' })
  })
})
