import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', process.env.API_URL ?? 'http://127.0.0.1:1')
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers(), after: vi.fn() }))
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
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_HTTP_ERROR_FALLBACK;${to}` }) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: request.after }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { default: AnnouncePage } = await import('@/app/(app)/messages/[id]/info/announce/page')
const { AnnounceForm } = await import('@/app/(app)/messages/[id]/info/announce/announce-form')
const { send } = await import('@/lib/client/actions')
const { announce } = await import('@/api/sdk.gen')
const { ApiError } = await import('@/lib/api')
const liveFetch = globalThis.fetch


beforeEach(async () => {
  await resetDb()
  request.after.mockClear()
})
afterEach(() => vi.unstubAllGlobals())

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, rae] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Rae Outsider')])
  const series = await makeSeries(coach, {
    title: '3.5 Doubles Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  return { coach, maya, sam, rae, threadId }
}

async function webSession(userId: string) {
  const { token } = await createSession(db, userId, 'web')
  const found = (await sessionForToken(db, token))!
  return { cookie: token, boundary: chatBoundaryOf(found.id) }
}

function browser(cookie: string) {
  request.headers = new Headers({ host: 'localhost:3000', origin: 'http://localhost:3000', cookie: `${webCookieName()}=${cookie}` })
  vi.stubGlobal('fetch', async (input: unknown, init?: { body?: unknown }) => {
    const req = input instanceof Request ? input : new Request(String(input), init as never)
    const url = new URL(req.url, 'http://localhost:3000')
    const sent = new Headers(req.headers)
    sent.set('cookie', `${webCookieName()}=${cookie}`)
    sent.set('host', 'localhost:3000')
    sent.set('sec-fetch-site', 'same-origin')
    return liveFetch(`${process.env.API_URL}${url.pathname}${url.search}`, {
      method: req.method, headers: sent, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text(),
    })
  })
}
function findForm(node: ReactNode): ReactElement<{ threadId: string; chatBoundary: string | null }> | null {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) return node.map(findForm).find(Boolean) ?? null
  const element = node as ReactElement<{ children?: ReactNode }>
  if (element.type === AnnounceForm) return element as unknown as ReactElement<{ threadId: string; chatBoundary: string | null }>
  return findForm(element.props?.children)
}

async function openAnnounce(cookie: string, threadId: string) {
  browser(cookie)
  const page = (await AnnouncePage({ params: Promise.resolve({ id: threadId }) })) as ReactElement
  const form = findForm(page)
  expect(form).not.toBeNull()
  return form!.props
}

const writes = async (threadId: string) => ({
  messages: (await db.query(`SELECT 1 FROM messages WHERE conversation_id = $1`, [threadId])).length,
  announcements: (await db.query(`SELECT 1 FROM chat_group_announcements WHERE conversation_id = $1`, [threadId])).length,
  pins: (await db.query(`SELECT 1 FROM chat_group_pins WHERE conversation_id = $1`, [threadId])).length,
  notices: (await db.query(`SELECT 1 FROM notifications WHERE kind = 'message.broadcast'`)).length,
})

describe('the Web Announce form', () => {
  it('posts once, pins once and notifies per policy for the signed-in coach with the bound Web session', async () => {
    const w = await world()
    await as(w.sam)('messages.mute', { threadId: w.threadId, muted: true })
    const coachSession = await webSession(w.coach.userId)
    const props = await openAnnounce(coachSession.cookie, w.threadId)
    expect(props.chatBoundary).toBe(coachSession.boundary)
    const result = await send(announce, { path: { threadId: props.threadId }, body: { body: 'Bring a water bottle.' }, headers: { 'X-Page-Session': props.chatBoundary } })
    expect(result).toMatchObject({ unchanged: false, pinId: expect.any(String), announcementId: expect.any(String), messageId: expect.any(String) })
    expect(await writes(w.threadId)).toEqual({ messages: 1, announcements: 1, pins: 1, notices: 1 })
    expect(await db.query(`SELECT user_id FROM notifications WHERE kind = 'message.broadcast'`)).toEqual([{ user_id: w.maya.userId }])
  })

  it('refuses a stale or missing binding with the session-changed 401 and writes nothing', async () => {
    const w = await world()
    const first = await webSession(w.coach.userId)
    const second = await webSession(w.coach.userId)
    browser(second.cookie)
    for (const chatBoundary of [first.boundary, null]) {
      const error = await send(announce, { path: { threadId: w.threadId }, body: { body: 'Stale post' }, headers: { 'X-Page-Session': chatBoundary } }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error).toMatchObject({ status: 401, details: { reason: 'session_changed' } })
    }
    expect(await writes(w.threadId)).toEqual({ messages: 0, announcements: 0, pins: 0, notices: 0 })
  })

  it('keeps the coach-only refusal for a bound member and writes nothing', async () => {
    const w = await world()
    const member = await webSession(w.maya.userId)
    browser(member.cookie)
    await expect(send(announce, { path: { threadId: w.threadId }, body: { body: 'Not mine' }, headers: { 'X-Page-Session': member.boundary } })).rejects.toMatchObject({ status: 403 })
    expect(await writes(w.threadId)).toEqual({ messages: 0, announcements: 0, pins: 0, notices: 0 })
  })
})
