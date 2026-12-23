import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser } from '../helpers/factories'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined) }
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: SeriesPage } = await import('@/app/(public)/series/[id]/page')

beforeEach(resetDb)

const open = async (id: string) => renderToStaticMarkup((await SeriesPage({ params: Promise.resolve({ id }) })) as ReactElement)

async function series(visibility: string) {
  const coach = await makeProvider('Alex Rivera')
  const { offering } = await makeSeries(coach, { title: 'Evening clinic', visibility, startDate: inDays(3), allowOverlap: true })
  const stranger = await makeUser('Pat Lee')
  const session = await createSession(db, stranger.userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${session.token}` })
  return offering.id as string
}

describe('the page of a series', () => {
  it('shows a public series', async () => {
    expect(await open(await series('public'))).toContain('Evening clinic')
  })

  it.each([
    ['invite', 'This series is by invitation from the coach.'],
    ['clients', 'This series is for people the coach already coaches.'],
  ])('tells a stranger why a series for %s is closed instead of failing', async (visibility, reason) => {
    expect(await open(await series(visibility))).toContain(reason)
  })

  it('knows nothing about a series that does not exist', async () => {
    await series('public')
    await expect(open('off_missing')).rejects.toThrow('NEXT_NOT_FOUND')
  })
})
