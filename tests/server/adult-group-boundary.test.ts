import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, moveSessionSoon } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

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

const connect = async (a: Actor, b: Actor) => {
  const [lo, hi] = a.userId < b.userId ? [a.userId, b.userId] : [b.userId, a.userId]
  await db.query(`INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING`, [lo, hi])
}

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

async function world() {
  const admin = await makeUser('Alex Rivera')
  const people: Actor[] = []
  for (let i = 0; i < 4; i++) {
    const p = await makeUser(`Friend ${i + 1}`)
    await connect(admin, p)
    people.push(p)
  }
  const made = await as(admin)('messages.newGroup', { requestId: 'seed-1', name: 'Boundary group', userIds: [people[0].userId, people[1].userId, people[2].userId] })
  return { admin, people, threadId: made.threadId }
}

const snapshot = async (threadId: string) => ({
  ...(await db.query<{ c: number; m: number; r: number; l: number }>(
    `SELECT (SELECT count(*)::int FROM conversations WHERE kind = 'adult_group') AS c, (SELECT count(*)::int FROM conversation_members WHERE left_at IS NULL) AS m,
       (SELECT count(*)::int FROM chat_group_requests) AS r, (SELECT count(*)::int FROM rate_limits WHERE key LIKE 'add-group-members:%') AS l`))[0],
  conversation: (await db.query<{ title: string; mode: string; owner: string | null }>(`SELECT title, mode, owner_user_id AS owner FROM conversations WHERE id = $1`, [threadId]))[0],
})

describe('the five new group commands, setMode and adult-group Leave are bound to the Web cookie session', () => {
  it('refuses a missing or another session’s boundary with 401 session_changed and writes nothing, for every guarded command', async () => {
    const w = await world()
    const mine = await webSession(w.admin.userId)
    const other = await webSession(w.admin.userId)
    expect(other.boundary).not.toBe(mine.boundary)
    const ref = (await as(w.admin)('messages.members', { threadId: w.threadId })).members.find((m) => !m.me)!.ref!
    const calls: [string, Record<string, unknown>][] = [
      ['messages.newGroupPeople', {}],
      ['messages.newGroup', { requestId: 'stale-1', name: 'Never made', userIds: [w.people[3].userId] }],
      ['messages.addGroupMembers', { threadId: w.threadId, userIds: [w.people[3].userId] }],
      ['messages.removeGroupMember', { threadId: w.threadId, memberRef: ref }],
      ['messages.renameGroup', { threadId: w.threadId, name: 'Hijacked' }],
      ['messages.setMode', { threadId: w.threadId, mode: 'announcement' }],
      ['messages.leave', { threadId: w.threadId }],
    ]
    const before = await snapshot(w.threadId)
    for (const [name, body] of calls) {
      for (const sent of [{}, { chatBoundary: other.boundary }, { chatBoundary: 12345 }]) {
        const out = await post(name, { cookie: mine.cookie }, { ...body, ...sent })
        expect([name, out.status, out.reason]).toEqual([name, 401, 'session_changed'])
      }
    }
    expect(await snapshot(w.threadId)).toEqual(before)
  })

  it('accepts the current session’s boundary on every guarded command and keeps the response shapes', async () => {
    const w = await world()
    const s = await webSession(w.admin.userId)
    const b = { chatBoundary: s.boundary }
    const people = await post('messages.newGroupPeople', { cookie: s.cookie }, b)
    expect(people.status).toBe(200)
    expect(Object.keys(people.json)).toEqual(['people'])
    const made = await post('messages.newGroup', { cookie: s.cookie }, { requestId: 'web-1', name: 'From the web', userIds: [w.people[3].userId], ...b })
    expect([made.status, Object.keys(made.json).sort()]).toEqual([200, ['created', 'threadId']])
    const replay = await post('messages.newGroup', { cookie: s.cookie }, { requestId: 'web-1', name: 'From the web', userIds: [w.people[3].userId], ...b })
    expect(replay.json).toMatchObject({ created: false, threadId: made.json.threadId })
    const added = await post('messages.addGroupMembers', { cookie: s.cookie }, { threadId: w.threadId, userIds: [w.people[3].userId], ...b })
    expect([added.status, added.json]).toEqual([200, { memberCount: 5 }])
    const renamed = await post('messages.renameGroup', { cookie: s.cookie }, { threadId: w.threadId, name: 'Renamed on web', ...b })
    expect([renamed.status, renamed.json]).toEqual([200, { title: 'Renamed on web' }])
    const mode = await post('messages.setMode', { cookie: s.cookie }, { threadId: w.threadId, mode: 'announcement', ...b })
    expect([mode.status, mode.json]).toEqual([200, { mode: 'announcement' }])
    const ref = (await as(w.admin)('messages.members', { threadId: w.threadId })).members.find((m) => !m.me)!.ref!
    const removed = await post('messages.removeGroupMember', { cookie: s.cookie }, { threadId: w.threadId, memberRef: ref, ...b })
    expect([removed.status, removed.json]).toEqual([200, { removed: true }])
    const left = await post('messages.leave', { cookie: s.cookie }, { threadId: w.threadId, ...b })
    expect([left.status, left.json]).toEqual([200, { left: true }])
  })

  it('does not change native or bearer callers: no chatBoundary is needed and the same commands work', async () => {
    const w = await world()
    const { token } = await createSession(db, w.admin.userId, 'app')
    expect((await post('messages.newGroupPeople', { bearer: token }, {})).status).toBe(200)
    expect((await post('messages.newGroup', { bearer: token }, { requestId: 'native-1', name: 'Native group', userIds: [w.people[3].userId] })).status).toBe(200)
    expect((await post('messages.addGroupMembers', { bearer: token }, { threadId: w.threadId, userIds: [w.people[3].userId] })).json).toEqual({ memberCount: 5 })
    expect((await post('messages.renameGroup', { bearer: token }, { threadId: w.threadId, name: 'Native rename' })).status).toBe(200)
    expect((await post('messages.leave', { bearer: token }, { threadId: w.threadId })).json).toEqual({ left: true })
    expect((await as(w.people[0])('messages.leave', { threadId: w.threadId }))).toEqual({ left: true })
  })

  it('keeps legacy messages.leave compatible: a Web cookie leave of a coach group works without a boundary, and a boundary that is sent must match', async () => {
    const coach = await makeProvider('Coach Dana')
    const series = await makeSeries(coach, { capacity: 4 })
    const parent = await makeUser('Parent Pat')
    await as(parent)('bookings.create', { sessionId: series.sessionIds[0] })
    const thread = (await as(coach)('messages.start', { offeringId: series.offering.id })).threadId
    await as(parent)('messages.threads', {})
    await moveSessionSoon(series.sessionIds[0], -5)
    const s = await webSession(parent.userId)
    const other = await webSession(parent.userId)
    const stale = await post('messages.leave', { cookie: s.cookie }, { threadId: thread, chatBoundary: other.boundary })
    expect([stale.status, stale.reason]).toEqual([401, 'session_changed'])
    const ok = await post('messages.leave', { cookie: s.cookie }, { threadId: thread })
    expect([ok.status, ok.json]).toEqual([200, { left: true }])
    expect((await db.query<{ left: boolean }>(`SELECT left_at IS NOT NULL AS "left" FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [thread, parent.userId]))[0].left).toBe(true)
  })
})
