import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser, startSession } from '../helpers/factories'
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
vi.mock('next/image', () => ({ default: () => null }))

const { default: StudentsPage } = await import('@/app/(app)/students/page')

beforeEach(resetDb)

async function page(userId: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await StudentsPage()) as ReactElement)
}

const privateLesson = (coach: Awaited<ReturnType<typeof makeProvider>>, days: number) =>
  makeSeries(coach, { kind: 'private', capacity: 1, startDate: inDays(days), methods: [], title: `Lesson ${days}` }).then((s) => s.sessionIds[0])

describe('Students page', () => {
  it('lists one authorized roster: earliest upcoming first, then most recent past, with Next and Last lesson facts', async () => {
    const coach = await makeProvider('Alex Rivera')
    const [zed, amy, cal, bea] = await Promise.all([makeUser('Zed Stone'), makeUser('Amy Park'), makeUser('Cal Ito'), makeUser('Bea Ray')])
    await as(zed)('bookings.create', { sessionId: await privateLesson(coach, 4) })
    await as(amy)('bookings.create', { sessionId: await privateLesson(coach, 1) })
    const calSession = await privateLesson(coach, 3)
    await as(cal)('bookings.create', { sessionId: calSession })
    await startSession(calSession, 48)
    const beaSession = await privateLesson(coach, 3)
    await as(bea)('bookings.create', { sessionId: beaSession })
    await startSession(beaSession, 120)
    await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = ANY($1)`, [[calSession, beaSession]])

    const html = await page(coach.userId)
    const names = ['Amy Park', 'Zed Stone', 'Cal Ito', 'Bea Ray'].map((n) => html.indexOf(n))
    expect(names.every((i) => i > -1)).toBe(true)
    expect([...names].sort((a, b) => a - b)).toEqual(names)
    expect(html.match(/Next: [A-Z][a-z]{2} \d{1,2}:\d{2} [AP]M/g)).toHaveLength(2)
    expect(html.match(/Last lesson: [A-Z][a-z]{2} \d{1,2}/g)).toHaveLength(2)
    expect(html).not.toContain('>Current<')
    expect(html).not.toContain('>Past<')
    expect(html).toContain('placeholder="Search"')
    expect(html).toContain('>Search students<')
  })

  it('keeps the same reads and says No students yet before anyone has booked', async () => {
    const coach = await makeProvider('Alex Rivera')
    expect(await page(coach.userId)).toContain('No students yet.')
  })
})
