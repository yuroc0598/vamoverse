import { createBooking, startThread, createChatGroup, leaveThread, sendMessage } from '@/api/sdk.gen'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db, resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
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
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { default: ThreadPage } = await import('@/app/(app)/messages/[id]/page')
const { orChatList } = await import('@/web/guards')
const { AppError } = await import('@/web/errors')

beforeEach(resetDb)

async function open(userId: string, id: string) {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  return renderToStaticMarkup((await ThreadPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) } as never)) as ReactElement)
}

describe('a chat that is no longer open goes to the Chat list', () => {
  it('somebody else’s chat, and a bogus id: the list, not a 404', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const dave = await makeUser('Dave Kim')
    const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10 })
    await as(maya)(createBooking, { body: { sessionId: series.sessionIds[0] } })
    const direct = (await as(maya)(startThread, { body: { providerId: coach.providerId } })).threadId
    await expect(open(dave.userId, direct)).rejects.toMatchObject({ digest: 'NEXT_REDIRECT;replace;/messages;307;' })
    await expect(open(dave.userId, 'thr_bogus000000000000000000000')).rejects.toMatchObject({ digest: 'NEXT_REDIRECT;replace;/messages;307;' })
  })

  it('leaving a group chat lands on the list afterwards', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const dave = await makeUser('Dave Kim')
    const [lo, hi] = maya.userId < dave.userId ? [maya.userId, dave.userId] : [dave.userId, maya.userId]
    await db.query(`INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING`, [lo, hi])
    const made = await as(maya)(createChatGroup, { body: { name: 'Gone group', userIds: [dave.userId] } })
    await as(dave)(leaveThread, { path: { threadId: made.threadId } })
    await expect(open(dave.userId, made.threadId)).rejects.toMatchObject({ digest: 'NEXT_REDIRECT;replace;/messages;307;' })
  })

  it('an open chat still renders, nothing redirects', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10 })
    await as(maya)(createBooking, { body: { sessionId: series.sessionIds[0] } })
    const direct = (await as(maya)(startThread, { body: { providerId: coach.providerId } })).threadId
    await as(maya)(sendMessage, { path: { threadId: direct }, body: { body: 'Hello coach' } })
    expect(await open(maya.userId, direct)).toContain('Hello coach')
  })

  it('the guard: 403 and 404 go to the list, a bad address stays a 404, anything else throws', async () => {
    await expect(orChatList(Promise.reject(new AppError('forbidden', 'no')))).rejects.toMatchObject({ digest: 'NEXT_REDIRECT;replace;/messages;307;' })
    await expect(orChatList(Promise.reject(new AppError('not_found', 'gone')))).rejects.toMatchObject({ digest: 'NEXT_REDIRECT;replace;/messages;307;' })
    await expect(orChatList(Promise.reject(new AppError('bad_request', 'bad')))).rejects.toMatchObject({ digest: 'NEXT_HTTP_ERROR_FALLBACK;404' })
    await expect(orChatList(Promise.reject(new AppError('conflict', 'clash')))).rejects.toMatchObject({ code: 'conflict' })
    await expect(orChatList(Promise.resolve('fine'))).resolves.toBe('fine')
  })
})
