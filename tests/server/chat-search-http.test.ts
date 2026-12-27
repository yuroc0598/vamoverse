import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { db } from '@/server/db'
import { flushActivity } from '@/server/activity/sink'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { groupOf } from '../helpers/chat-group'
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
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { POST } = await import('@/app/api/commands/[name]/route')

const PREV_LOG_SINK = process.env.LOG_SINK
beforeAll(() => { process.env.LOG_SINK = 'table' })
afterAll(async () => {
  await flushActivity()
  if (PREV_LOG_SINK === undefined) delete process.env.LOG_SINK; else process.env.LOG_SINK = PREV_LOG_SINK
})
beforeEach(async () => {
  await flushActivity()
  await resetDb()
})

const ORIGIN = 'http://localhost:3000'

async function web(userId: string) {
  const token = (await createSession(db, userId, 'web')).token
  const key = (await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [token]))[0].id
  return { token, boundary: chatBoundaryOf(key) }
}

async function http(name: string, token: string, body: unknown) {
  const headers = { host: 'localhost:3000', origin: ORIGIN, 'content-type': 'application/json', cookie: `${webCookieName()}=${token}` }
  request.headers = new Headers(headers)
  const res = await POST(new NextRequest(`${ORIGIN}/api/commands/${name}`, { method: 'POST', headers, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  return { status: res.status, cache: res.headers.get('cache-control') ?? '', body: await res.json() as { data?: { items?: unknown[] }; error?: { code?: string; details?: { reason?: string } } } }
}

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const sam = await makeUser('Sam Okafor')
  const threadId = await groupOf(coach, 'Clinic', [sam])
  await as(coach)('messages.send', { threadId, body: 'zebra crossing plan' })
  return { coach, sam, threadId }
}

describe('messages.searchThread over HTTP', () => {
  it('answers private and no-store, and never writes the query into the activity log', async () => {
    const w = await world()
    const s = await web(w.sam.userId)
    const ok = await http('messages.searchThread', s.token, { threadId: w.threadId, q: 'zebra', chatBoundary: s.boundary })
    expect(ok.status).toBe(200)
    expect(ok.body.data?.items).toHaveLength(1)
    expect(ok.cache).toContain('private')
    expect(ok.cache).toContain('no-store')
    const miss = await http('messages.searchThread', s.token, { threadId: w.threadId, q: 'qqqq-nothing', chatBoundary: s.boundary })
    expect(miss.body.data?.items).toEqual([])
    const hit = (ok.body.data!.items as { messageId: string }[])[0]
    const open = await http('messages.openSearchHit', s.token, { threadId: w.threadId, messageId: hit.messageId, chatBoundary: s.boundary })
    expect(open.status).toBe(200)
    expect(open.cache).toContain('no-store')
    await flushActivity()
    const logged = JSON.stringify(await db.query(`SELECT * FROM activity_log`))
    for (const secret of ['zebra', 'qqqq-nothing', 'crossing']) expect(logged).not.toContain(secret)
  })

  it('refuses a stale chat boundary and a missing one instead of answering no matches', async () => {
    const w = await world()
    const s = await web(w.sam.userId)
    const other = await web(w.sam.userId)
    for (const chatBoundary of [other.boundary, undefined, 'x']) {
      const r = await http('messages.searchThread', s.token, { threadId: w.threadId, q: 'zebra', chatBoundary })
      expect(r.status).toBe(401)
      expect(r.body.error?.details?.reason).toBe('session_changed')
      const j = await http('messages.openSearchHit', s.token, { threadId: w.threadId, messageId: 'msg_x', chatBoundary })
      expect(j.status).toBe(401)
    }
  })

  it('answers a denied read with an error, not an empty list', async () => {
    const w = await world()
    const stranger = await makeUser('Rae Outsider')
    const s = await web(stranger.userId)
    const r = await http('messages.searchThread', s.token, { threadId: w.threadId, q: 'zebra', chatBoundary: s.boundary })
    expect(r.status).toBe(404)
    expect(r.body.data).toBeUndefined()
  })
})
