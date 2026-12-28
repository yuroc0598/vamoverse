import { updatePayMethods, createEvent, publishEvent } from '@/api/sdk.gen'
import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { connectPayouts, makeProvider, verifySafety } from '../helpers/factories'
import { daysFromToday } from '../helpers/days'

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
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;` }) },
}))

const { default: ManageEventPage } = await import('@/app/(app)/events/[id]/page')
const { default: FamilyEventPage } = await import('@/app/(public)/e/[id]/page')

beforeEach(resetDb)

async function makeCamp(bring?: string | null) {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)(updatePayMethods, { body: { venmoHandle: 'alex-tennis', takesCash: true } })
  const made = await as(coach)(createEvent, { body: { locationName: 'Rally Park', title: 'Winter Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14, bring: bring ?? null, locationNote: 'Meet at gate 4.', schedule: { startDate: daysFromToday(2), endDate: daysFromToday(4), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All days', priceCents: 24000 }] } })
  await as(coach)(publishEvent, { path: { eventId: made.event.id } })
  return { coach, eventId: made.event.id as string }
}

async function coachHtml(eventId: string, userId: string): Promise<string> {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  return renderToStaticMarkup((await (ManageEventPage as (props: never) => Promise<ReactElement>)({ params: Promise.resolve({ id: eventId }), searchParams: Promise.resolve({}) } as never)))
}

async function familyHtml(eventId: string): Promise<string> {
  request.headers = new Headers({ host: 'localhost:3000' })
  return renderToStaticMarkup((await FamilyEventPage({ params: Promise.resolve({ id: eventId }), searchParams: Promise.resolve({}) })))
}

it('shows What to bring on the coach and family pages when there is a text', async () => {
  const { coach, eventId } = await makeCamp('Racket, water, sunscreen.')
  const manage = await coachHtml(eventId, coach.userId)
  expect(manage).toContain('What to bring')
  expect(manage).toContain('Racket, water, sunscreen.')
  expect(manage.indexOf('What to bring')).toBeLessThan(manage.indexOf('>Days<'))
  const family = await familyHtml(eventId)
  expect(family).toContain('What to bring')
  expect(family).toContain('Racket, water, sunscreen.')
  expect(family.indexOf('What to bring')).toBeLessThan(family.indexOf('>Days<'))
  expect(manage).toContain('Meet at gate 4.')
  expect(family).toContain('Meet at gate 4.')
})

it('shows no section without a text, and none on a tournament', async () => {
  const { coach, eventId } = await makeCamp(null)
  expect(await coachHtml(eventId, coach.userId)).not.toContain('What to bring')
  expect(await familyHtml(eventId)).not.toContain('What to bring')
  const made = await as(coach)(createEvent, { body: { locationName: 'Rally Park', title: 'Winter Doubles', audience: 'adults', methods: ['venmo'], capacity: 16, kind: 'match', schedule: { startDate: daysFromToday(2), endDate: daysFromToday(2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Open singles', priceCents: 4000, capacity: 8, division: { format: 'singles', gender: 'open' } }] } })
  await as(coach)(publishEvent, { path: { eventId: made.event.id } })
  expect(await coachHtml(made.event.id, coach.userId)).not.toContain('What to bring')
  expect(await familyHtml(made.event.id)).not.toContain('What to bring')
})
