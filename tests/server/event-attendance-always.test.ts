import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { resetDb } from '../helpers/db'
import { createEvent, updatePayMethods, publishEvent } from '@/api/sdk.gen'
import { as } from '../helpers/run'
import { daysFromToday } from '../helpers/days'
import { connectPayouts, makeProvider, verifySafety } from '../helpers/factories'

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
}))

beforeEach(resetDb)

const { default: ManageEventPage } = await import('@/app/(app)/events/[id]/page')

async function renderEvent(eventId: string, userId: string): Promise<string> {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  const element = (await (ManageEventPage as (props: never) => Promise<unknown>)({ params: Promise.resolve({ id: eventId }), searchParams: Promise.resolve({}) } as never)) as ReactElement<Record<string, unknown>>
  return renderToStaticMarkup(typeof element.type === 'function' ? await ((element.type as (props: unknown) => Promise<ReactElement>)(element.props)) : element)
}

describe('camp day Attendance always visible (item 3)', () => {
  it('started day links Attendance; future day shows greyed Attendance opens label', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)(updatePayMethods, { body: { venmoHandle: 'alex-tennis', takesCash: true } })
    const made = await as(coach)(createEvent, { body: { locationName: 'Rally Park',
      title: 'Winter Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate: daysFromToday(-2), endDate: daysFromToday(2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All days', priceCents: 24000 }],
    } })
    await as(coach)(publishEvent, { path: { eventId: made.event.id } })
    const html = await renderEvent(made.event.id, coach.userId)
    expect(html).toContain('>Attendance</a>')
    expect(html).toContain('Attendance opens ')
    expect(html).not.toMatch(/<a[^>]*>Attendance opens/)
  })
})
