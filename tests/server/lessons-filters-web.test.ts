import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, verifySafety } from '../helpers/factories'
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

beforeEach(resetDb)

async function render(page: () => Promise<unknown>, userId: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  const element = (await page()) as ReactElement<Record<string, unknown>>
  return renderToStaticMarkup(await (element.type as (props: unknown) => Promise<ReactElement>)(element.props))
}

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const priv = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
  const group = await makeSeries(coach, { kind: 'group', title: 'Saturday Clinic', capacity: 4, priceCents: 3000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(4) })
  const camp = (title: string, kind: 'camp' | 'match', offset: number) => {
    const startDate = daysFromToday(offset)
    return kind === 'camp'
      ? { kind, title, audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14, schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 24000 }] }
      : { kind, title, audience: 'all', methods: ['venmo'], capacity: 8, schedule: { startDate, endDate: startDate, startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Open singles', priceCents: 3000, capacity: 8, division: { format: 'singles', gender: 'open' } }] }
  }
  for (const [title, kind, offset] of [['Winter Camp', 'camp', 10], ['Club Open', 'match', 12]] as const) {
    const made = await as(coach)('events.create', camp(title, kind, offset) as never)
    await as(coach)('events.publish', { eventId: made.event.id })
  }
  const oldA = await makeSeries(coach, { kind: 'group', title: 'Old Clinic 2025', capacity: 4, priceCents: 3000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(5) })
  const oldB = await makeSeries(coach, { kind: 'private', title: 'Old Private 2026', capacity: 1, priceCents: 5000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(6) })
  await db.query(`UPDATE offerings SET start_date = '2025-12-31', start_time = '23:30', status = 'archived' WHERE id = $1`, [oldA.offering.id])
  await db.query(`UPDATE offerings SET start_date = '2026-01-01', start_time = '00:15', status = 'archived' WHERE id = $1`, [oldB.offering.id])
  return { coach, priv, group }
}

const pressed = (m: string) => [...m.matchAll(/aria-pressed="true"[^>]*>([^<]*)</g)].map((x) => x[1])
const titles = (m: string) => [...m.matchAll(/<span class="block text-sm font-bold">([^<]*)<\/span>/g)].map((x) => x[1])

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
