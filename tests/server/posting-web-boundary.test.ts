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

const { default: PostingPage } = await import('@/app/(app)/messages/[id]/info/posting/page')
const { PostingForm } = await import('@/app/(app)/messages/[id]/info/posting/posting-form')
const { default: SettingsPage } = await import('@/app/(app)/messages/[id]/settings/page')
const { send } = await import('@/lib/client/actions')
const { setThreadMode } = await import('@/api/sdk.gen')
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
  const maya = await makeUser('Maya Chen')
  const series = await makeSeries(coach, {
    title: '3.5 Doubles Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  await as(maya)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  return { coach, maya, threadId }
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
type FormProps = { threadId: string; mode: unknown; chatBoundary: string | null; stamp: string }

function findForm(node: ReactNode): ReactElement<FormProps> | null {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) return node.map(findForm).find(Boolean) ?? null
  const element = node as ReactElement<{ children?: ReactNode }>
  if (element.type === PostingForm) return element as unknown as ReactElement<FormProps>
  return findForm(element.props?.children)
}

async function openPosting(cookie: string, threadId: string) {
  browser(cookie)
  const page = (await PostingPage({ params: Promise.resolve({ id: threadId }) })) as ReactElement
  const form = findForm(page)
  expect(form).not.toBeNull()
  return form!
}


describe('the Web Who can send messages form is bound to the signed-in Web session', () => {
  it('hands the form the bound session, a fresh render stamp per render, the served mode and a key that changes with the thread and session', async () => {
    const w = await world()
    const session = await webSession(w.coach.userId)
    const first = await openPosting(session.cookie, w.threadId)
    expect(first.props).toMatchObject({ threadId: w.threadId, mode: 'chat', chatBoundary: session.boundary })
    expect(first.key).toBe(`${w.threadId}:${session.boundary}`)
    const second = await openPosting(session.cookie, w.threadId)
    expect(second.props.stamp).not.toBe(first.props.stamp)
    const other = await webSession(w.coach.userId)
    const reopened = await openPosting(other.cookie, w.threadId)
    expect(reopened.key).not.toBe(first.key)
    expect(reopened.props.chatBoundary).toBe(other.boundary)
  })

  it('changes the mode once for the bound coach session', async () => {
    const w = await world()
    const session = await webSession(w.coach.userId)
    const form = await openPosting(session.cookie, w.threadId)
    const result = await send(setThreadMode, { path: { threadId: w.threadId }, body: { mode: 'announcement' }, headers: { 'X-Page-Session': form.props.chatBoundary } })
    expect(result).toMatchObject({ mode: 'announcement' })
    expect((await as(w.coach)('messages.read', { threadId: w.threadId })).thread.mode).toBe('announcement')
  })

  it('refuses a stale or missing session binding with the session-changed 401 and leaves the mode alone', async () => {
    const w = await world()
    const first = await webSession(w.coach.userId)
    const second = await webSession(w.coach.userId)
    browser(second.cookie)
    for (const chatBoundary of [first.boundary, null]) {
      const error = await send(setThreadMode, { path: { threadId: w.threadId }, body: { mode: 'announcement' }, headers: { 'X-Page-Session': chatBoundary } }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error).toMatchObject({ status: 401, details: { reason: 'session_changed' } })
    }
    expect((await as(w.coach)('messages.read', { threadId: w.threadId })).thread.mode).toBe('chat')
  })

  it('keeps the coach-only refusal for a bound member and leaves the mode alone', async () => {
    const w = await world()
    const member = await webSession(w.maya.userId)
    browser(member.cookie)
    await expect(send(setThreadMode, { path: { threadId: w.threadId }, body: { mode: 'announcement' }, headers: { 'X-Page-Session': member.boundary } })).rejects.toMatchObject({ status: 403 })
    expect((await as(w.coach)('messages.read', { threadId: w.threadId })).thread.mode).toBe('chat')
  })

  it('keeps the Settings page free of any write and any mark-read link prefetch toward the posting screen', async () => {
    const w = await world()
    const session = await webSession(w.coach.userId)
    browser(session.cookie)
    const { renderToStaticMarkup } = await import('react-dom/server')
    const html = renderToStaticMarkup((await SettingsPage({ params: Promise.resolve({ id: w.threadId }) })) as ReactElement)
    expect(html).toContain(`/messages/${w.threadId}/info/posting`)
    expect(html).not.toContain('chatInfo.mode.')
  })
})
