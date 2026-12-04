import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: FindPage } = await import('@/app/(public)/find/page')

beforeEach(resetDb)

async function seed() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  await as(coach)('hours.set', { hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startTime: '15:00', endTime: '20:00' })), gapMinutes: 15 } as never)
  await db.query(`UPDATE providers SET listed = true WHERE id = $1`, [coach.providerId])
  await db.query(`UPDATE providers SET headline = 'Fremont coach', offers_coaching = true, home_area = 'Fremont', private_minutes = 60, rate_private_cents = 9000 WHERE id = $1`, [coach.providerId])
  await makeSeries(coach, { title: 'Evening clinic', kind: 'group', capacity: 6, priceCents: 2000, methods: ['venmo'], audience: 'all', startTime: '18:00' })
  return coach
}

async function page(params: Record<string, string> = {}) {
  request.headers = new Headers({ host: 'localhost:3000' })
  return renderToStaticMarkup(await FindPage({ searchParams: Promise.resolve(params) }))
}

describe('Find: r4 light rows and paper inputs', () => {
  it('inputs are 44px paper fields with a 1px neutral border and 8px radius; the filters, labels and search button are unchanged', async () => {
    await seed()
    const m = await page()
    expect(m.match(/h-11 rounded-lg border border-\[#d5d5d9\] bg-\[#fafafa\]/g)).toHaveLength(2)
    expect(m).not.toMatch(/h-11 rounded-xl border px-4/)
    for (const label of ['All', 'Coaches', 'Paid hitting partners', 'Camps and tournaments']) expect(m).toContain(`>${label}<`)
    expect(m).toContain('placeholder="City or courts (e.g. Fremont)"')
    expect(m).toContain('placeholder="Name or keyword"')
    expect(m).toContain('>Search<')
    expect(m).toContain('aria-label="Type"')
  })

  it('results are flat white rows (min 62px, inset hairline, paper hover) with the same links, badge and labels', async () => {
    await seed()
    const m = await page()
    expect(m).toContain('<section class="border-y bg-white">')
    expect(m).toMatch(/<a [^>]*min-h-\[62px\][^>]*href="\/p\/[^"]+"|<a [^>]*href="\/p\/[^"]+"[^>]*min-h-\[62px\]/)
    expect(m).toContain('hover:bg-[#fafafa]')
    expect(m).toContain('after:left-4')
    expect(m).toContain('Alex Rivera')
    expect(m).toContain('aria-label="Safety check completed"')
    expect(m).toContain('Coach')
    expect(m).toMatch(/\$90(\.00)?\/hr/)
    expect(m).toContain('Evening clinic')
    expect(m).toContain('Open group lessons this week and next')
    expect(m).not.toContain('divide-y')
  })

  it('no photo or image is added to any row: Find has no authorized imagery on its rows today', async () => {
    await seed()
    const m = await page()
    expect(m).not.toContain('<img')
    expect(m).not.toContain('border-radius:9px')
    expect(m).not.toContain('aria-hidden="true" class="flex shrink-0 items-center justify-center')
  })

  it('an empty result keeps its existing empty state', async () => {
    const m = await page({ q: 'zzzz-nobody' })
    expect(m).toContain('No one matches yet')
  })
})
