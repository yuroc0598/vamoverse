import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

const request = vi.hoisted(() => ({ headers: new Headers(), after: vi.fn() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: request.after }))

const { POST } = await import('@/app/api/commands/[name]/route')

beforeEach(async () => {
  await resetDb()
  request.after.mockClear()
})

async function webSession(userId: string) {
  const { token } = await createSession(db, userId, 'web')
  const found = (await sessionForToken(db, token))!
  return { cookie: token, boundary: chatBoundaryOf(found.id) }
}

async function post(name: string, auth: { cookie?: string; bearer?: string }, body: Record<string, unknown>) {
  const headers: Record<string, string> = { host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' }
  if (auth.cookie) headers.cookie = `${webCookieName()}=${auth.cookie}`
  if (auth.bearer) headers.authorization = `Bearer ${auth.bearer}`
  request.headers = new Headers(headers)
  const res = await POST(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  const json = (await res.json()) as { data?: unknown; error?: { details?: { reason?: string } } }
  return { status: res.status, reason: json.error?.details?.reason, json: json.data as Record<string, unknown> }
}

const state = async (userId: string) => ({
  hash: (await db.query<{ h: string | null }>(`SELECT password_hash AS h FROM users WHERE id = $1`, [userId]))[0].h,
  sessions: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [userId]))[0].n,
})

describe('account.setPassword is bound to the Web cookie session when a boundary is sent', () => {
  it('refuses a stale or malformed boundary with 401 session_changed and changes nothing: hash and other sessions untouched', async () => {
    const user = await makeUser('Pat Password')
    const mine = await webSession(user.userId)
    const other = await webSession(user.userId)
    const before = await state(user.userId)
    expect(before.hash).toBeNull()
    for (const sent of [other.boundary, 12345, '', 'x'.repeat(22)]) {
      const out = await post('account.setPassword', { cookie: mine.cookie }, { password: 'first-pass-phrase-9', chatBoundary: sent })
      expect([out.status, out.reason]).toEqual([401, 'session_changed'])
    }
    expect(await state(user.userId)).toEqual(before)
  })

  it('keeps legacy callers and the current-password rules: omitted field works, the current boundary works, a wrong current password still fails, response shape unchanged', async () => {
    const user = await makeUser('Pat Password')
    const mine = await webSession(user.userId)
    const other = await webSession(user.userId)
    const first = await post('account.setPassword', { cookie: mine.cookie }, { password: 'first-pass-phrase-9' })
    expect([first.status, Object.keys(first.json)]).toEqual([200, ['next']])
    const afterFirst = await state(user.userId)
    expect(afterFirst.hash).not.toBeNull()
    expect(afterFirst.sessions).toBe(1)
    const wrong = await post('account.setPassword', { cookie: mine.cookie }, { password: 'second-pass-phrase-9', currentPassword: 'not-the-password', chatBoundary: mine.boundary })
    expect(wrong.status).toBe(400)
    expect(await state(user.userId)).toEqual(afterFirst)
    const needs = await post('account.setPassword', { cookie: mine.cookie }, { password: 'second-pass-phrase-9', chatBoundary: mine.boundary })
    expect([needs.status, needs.reason]).toEqual([400, 'current_password_required'])
    const changed = await post('account.setPassword', { cookie: mine.cookie }, { password: 'second-pass-phrase-9', currentPassword: 'first-pass-phrase-9', chatBoundary: mine.boundary })
    expect([changed.status, Object.keys(changed.json)]).toEqual([200, ['next']])
    expect((await state(user.userId)).hash).not.toBe(afterFirst.hash)
    expect(other.boundary).not.toBe(mine.boundary)
  })

  it('does not change native or bearer callers: no chatBoundary needed', async () => {
    const user = await makeUser('Nina Native')
    const { token } = await createSession(db, user.userId, 'app')
    const out = await post('account.setPassword', { bearer: token }, { password: 'native-pass-phrase-9' })
    expect([out.status, Object.keys(out.json)]).toEqual([200, ['next']])
    expect((await state(user.userId)).hash).not.toBeNull()
  })
})
