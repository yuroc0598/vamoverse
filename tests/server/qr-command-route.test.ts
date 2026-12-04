import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { flushActivity } from '@/server/activity/sink'
import { countDevRequests } from '@/server/dev-requests'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

const request = vi.hoisted(() => ({ headers: new Headers(), cookie: undefined as string | undefined, after: vi.fn() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => ({ get: () => request.cookie ? { value: request.cookie } : undefined }),
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: request.after }))
const { POST } = await import('@/app/api/commands/[name]/route')

beforeEach(async () => {
  await flushActivity()
  await resetDb()
  vi.stubEnv('LOG_SINK', 'table')
  request.after.mockClear()
})

afterEach(async () => {
  await flushActivity()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

async function send(name: string, body: unknown, opts: { bearer?: string; cookie?: string; boundary?: string; origin?: string; raw?: string } = {}) {
  const headers = new Headers({ host: 'localhost:3000', 'content-type': 'application/json' })
  if (opts.bearer) headers.set('authorization', `Bearer ${opts.bearer}`)
  if (opts.cookie) {
    headers.set('cookie', `${webCookieName()}=${opts.cookie}`)
    headers.set('origin', 'http://localhost:3000')
  }
  if (opts.origin) headers.set('origin', opts.origin)
  if (opts.boundary) headers.set('x-vamo-qr-session', opts.boundary)
  request.headers = headers
  request.cookie = opts.cookie
  const res = await POST(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers, body: opts.raw ?? JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  expect(res.headers.get('Vary')).toBe('Authorization, Cookie')
  return { status: res.status, body: await res.json() }
}

async function webSession(userId: string) {
  const { token: cookie } = await createSession(db, userId, 'web')
  const session = (await sessionForToken(db, cookie))!
  return { cookie, boundary: chatBoundaryOf(session.id) }
}

describe('adult QR command HTTP boundary', () => {
  it('requires sign-in, resolves the original code without writing, and keeps command activity empty', async () => {
    const owner = await makeUser('Adult Sharer')
    const viewer = await makeUser('Adult Scanner')
    const { token: ownerToken } = await createSession(db, owner.userId, 'app')
    const { token: viewerToken } = await createSession(db, viewer.userId, 'app')
    const mine = await send('qr.mine', {}, { bearer: ownerToken })
    expect(mine).toMatchObject({ status: 200, body: { data: { eligible: true } } })
    const { code } = mine.body.data
    const rejected = await send('qr.resolve', { code })
    expect(rejected).toMatchObject({ status: 401, body: { error: { code: 'unauthorized' } } })
    expect(await send('qr.resolve', { code }, { bearer: viewerToken })).toEqual({ status: 200, body: { data: { available: true, name: owner.displayName, photoUrl: null, state: 'none' } } })
    expect(await send('qr.resolve', { code: 'bad' }, { bearer: viewerToken })).toEqual({ status: 200, body: { data: { available: false } } })
    expect(await send('qr.connect', { code: 'bad' }, { bearer: viewerToken })).toEqual({ status: 200, body: { data: { available: false } } })
    expect(await db.query('SELECT 1 FROM connection_requests')).toEqual([])
    expect(request.after).not.toHaveBeenCalled()
    expect(await send('qr.connect', { code }, { bearer: viewerToken })).toEqual({ status: 200, body: { data: { state: 'sent' } } })
    expect(await db.query('SELECT status FROM connection_requests')).toEqual([{ status: 'pending' }])
    expect(request.after).toHaveBeenCalledTimes(1)
    await flushActivity()
    expect(await db.query("SELECT name FROM activity_log WHERE name LIKE 'qr.%' OR name = 'commands.failed'")).toEqual([])
    expect(countDevRequests(viewer.userId, 60)).toBe(0)
  })

  it('rejects stale and missing cookie-session bindings on all QR commands', async () => {
    const owner = await makeUser('Adult Sharer')
    const other = await makeUser('Adult Scanner')
    const first = await webSession(owner.userId)
    const second = await webSession(other.userId)
    const mine = await send('qr.mine', {}, first)
    const { code } = mine.body.data
    for (const name of ['qr.mine', 'qr.resolve', 'qr.connect']) {
      for (const boundary of [first.boundary, undefined]) {
        expect(await send(name, { code }, { cookie: second.cookie, boundary })).toMatchObject({ status: 401, body: { error: { details: { reason: 'session_changed' } } } })
      }
    }
    expect(await db.query('SELECT 1 FROM connection_requests')).toEqual([])
    expect(await send('qr.resolve', { code }, second)).toMatchObject({ status: 200, body: { data: { available: true } } })
    expect(await send('qr.connect', { code }, second)).toEqual({ status: 200, body: { data: { state: 'sent' } } })
  })

  it('is private for cross-site, JSON, rate-limit, and sanitized internal errors', async () => {
    const viewer = await makeUser('Adult Scanner')
    const { token } = await createSession(db, viewer.userId, 'app')
    const bearer = { bearer: token }
    expect(await send('qr.mine', {}, { ...bearer, origin: 'https://other.example.com' })).toMatchObject({ status: 403 })
    expect(await send('qr.resolve', {}, { ...bearer, raw: '{malformed' })).toMatchObject({ status: 400 })
    await db.query('INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 60)', [`qr.resolve:${viewer.userId}`])
    expect(await send('qr.resolve', { code: 'bad' }, bearer)).toMatchObject({ status: 429 })
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(db, 'query').mockRejectedValueOnce(new Error('sensitive QR and viewer test markers'))
    expect(await send('qr.mine', {}, bearer)).toEqual({ status: 500, body: { error: { code: 'internal', message: 'Something went wrong. Please try again.' } } })
    expect(errorLog).not.toHaveBeenCalled()
  })
})
