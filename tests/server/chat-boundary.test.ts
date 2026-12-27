import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import * as React from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import * as auth from '@/server/modules/users/auth'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import { postSystemMessage } from '@/server/modules/messaging/system'
import { blockUser } from '@/server/modules/clients/blocks'
import { db, tx } from '@/server/db'
import { flushActivity } from '@/server/activity/sink'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import type { Actor } from '@/server/modules/users/accounts'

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

const { POST: command } = await import('@/app/api/commands/[name]/route')
const { default: ThreadPage } = await import('@/app/(app)/messages/[id]/page')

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
type Headers_ = Record<string, string>

async function http(name: string, headers: Headers_, body: unknown = {}, raw?: string) {
  const all = { host: 'localhost:3000', 'content-type': 'application/json', ...headers }
  request.headers = new Headers(all)
  const req = new NextRequest(`${ORIGIN}/api/commands/${name}`, { method: 'POST', headers: all, body: raw ?? JSON.stringify(body) })
  const res = await command(req, { params: Promise.resolve({ name }) })
  return { status: res.status, body: await res.json(), setCookie: res.headers.get('set-cookie') }
}

const webSession = async (userId: string) => (await createSession(db, userId, 'web')).token
const appSession = async (userId: string) => (await createSession(db, userId, 'app')).token
const cookieOf = (token: string): Headers_ => ({ cookie: `${webCookieName()}=${token}`, origin: ORIGIN })
const bearerOf = (token: string): Headers_ => ({ authorization: `Bearer ${token}` })
const keyOf = async (token: string) => (await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [token]))[0].id

const TABLES = ['messages', 'conversations', 'conversation_members', 'notifications'] as const
const rows = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))
const readState = async (userId: string, threadId: string) => (await db.query<{ lastReadAt: Date | null }>(`SELECT last_read_at AS "lastReadAt" FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [threadId, userId]))[0].lastReadAt?.toISOString() ?? null
const messageCount = async (threadId: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1`, [threadId]))[0].n

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const dave = await makeUser('Dave Chen')
  const maya = await makeUser('Maya Lopez')
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Doubles Clinic', audience: 'all', capacity: 8 })
  const booked = [await bookFor(dave, sessionId), await bookFor(maya, sessionId)]
  await tx((t) => postSystemMessage(t, { kind: 'booked', bookingIds: booked.flat() }))
  const thread = (await (await import('../helpers/run')).as(dave)('messages.threads', {})).find((t) => t.kind === 'offering')!
  return { coach, dave, maya, threadId: thread.id }
}

async function bookFor(actor: Actor, sessionId: string): Promise<string[]> {
  const { as } = await import('../helpers/run')
  const made = await as(actor)('bookings.create', { sessionId, playerIds: [actor.playerId] })
  return made.bookings.map((b) => b.id)
}

function find(node: unknown, match: (el: React.ReactElement) => boolean): React.ReactElement | null {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) { for (const child of node) { const hit = find(child, match); if (hit) return hit } return null }
  const el = node as React.ReactElement<{ children?: unknown; header?: unknown }>
  if (el.props && match(el)) return el
  return find(el.props?.children, match) ?? find(el.props?.header, match)
}

async function pageMarker(headers: Headers_, threadId: string): Promise<{ marker: string | null; key: string | null }> {
  request.headers = new Headers({ host: 'localhost:3000', ...headers })
  const tree = await ThreadPage({ params: Promise.resolve({ id: threadId }), searchParams: Promise.resolve({}) })
  const conversation = find(tree, (el) => 'threadId' in (el.props as object) && 'chatBoundary' in (el.props as object))!
  const surface = find(tree, (el) => 'header' in (el.props as object))!
  return { marker: (conversation.props as { chatBoundary: string | null }).chatBoundary, key: surface.key === null ? null : String(surface.key) }
}

const read = (headers: Headers_, threadId: string, chatBoundary?: unknown) => http('messages.read', headers, chatBoundary === undefined ? { threadId } : { threadId, chatBoundary })
const send = (headers: Headers_, threadId: string, body: string, chatBoundary?: unknown) => http('messages.send', headers, chatBoundary === undefined ? { threadId, body } : { threadId, body, chatBoundary })
const refused = (res: { status: number; body: { error?: { code?: string; message?: string; details?: { reason?: string } } } }) => {
  expect(res.status).toBe(401)
  expect(res.body.error).toMatchObject({ code: 'unauthorized', message: 'You were signed out. Please sign in again.', details: { reason: 'session_changed' } })
}

describe('sign-in classification through the real route (auth.signIn)', () => {
  it('a sign-in WITH an Origin header makes a web-kind session behind the cookie; one WITHOUT makes an app-kind session with the token in the body', async () => {
    const maya = await makeUser('Maya')
    await auth.setPassword(db, maya, 'longenough')
    const web = await http('auth.signIn', { origin: ORIGIN }, { phone: maya.phone, password: 'longenough' })
    expect(web.status).toBe(200)
    expect(web.body.data.session).toBeNull()
    const cookieToken = web.setCookie!.match(/^vamo_session=([\w-]{43});/)![1]
    const app = await http('auth.signIn', {}, { phone: maya.phone, password: 'longenough' })
    expect(app.status).toBe(200)
    expect(app.setCookie).toBeNull()
    const appToken: string = app.body.data.session.token
    expect(appToken).toMatch(/^[\w-]{43}$/)
    const kinds = Object.fromEntries(await Promise.all([['web', cookieToken], ['app', appToken]].map(async ([k, t]) => [k, (await db.query<{ kind: string }>(`SELECT kind FROM auth_sessions WHERE id = $1`, [await keyOf(t)]))[0].kind])))
    expect(kinds).toEqual({ web: 'web', app: 'app' })
  })

  it('the guard applies to the first and not the second', async () => {
    const w = await world()
    await auth.setPassword(db, w.dave, 'longenough')
    const web = await http('auth.signIn', { origin: ORIGIN }, { phone: w.dave.phone, password: 'longenough' })
    const cookieToken = web.setCookie!.match(/^vamo_session=([\w-]{43});/)![1]
    const app = await http('auth.signIn', {}, { phone: w.dave.phone, password: 'longenough' })
    refused(await read(cookieOf(cookieToken), w.threadId))
    const viaApp = await read(bearerOf(app.body.data.session.token), w.threadId)
    expect(viaApp.status).toBe(200)
    expect(viaApp.body.data.chatBoundary).toBeNull()
  })

  it('auth.verifyCode follows the same rule: the persisted kind comes from the Origin header of that request', async () => {
    const maya = await makeUser('Maya')
    const attempt = async (headers: Headers_) => {
      await http('auth.sendCode', headers, { phone: maya.phone, purpose: 'signIn' })
      return http('auth.verifyCode', headers, { phone: maya.phone, code: DEV_PHONE_CODE })
    }
    const web = await attempt({ origin: ORIGIN })
    expect(web.status).toBe(200)
    expect(web.body.data.session).toBeNull()
    const cookieToken = web.setCookie!.match(/^vamo_session=([\w-]{43});/)![1]
    const app = await attempt({})
    expect(app.status).toBe(200)
    expect(app.setCookie).toBeNull()
    const appToken: string = app.body.data.session.token
    expect((await db.query<{ kind: string }>(`SELECT kind FROM auth_sessions WHERE id = $1`, [await keyOf(cookieToken)]))[0].kind).toBe('web')
    expect((await db.query<{ kind: string }>(`SELECT kind FROM auth_sessions WHERE id = $1`, [await keyOf(appToken)]))[0].kind).toBe('app')
  })
})

describe('the boundary on messages.read and messages.send (real route, real sessions of both kinds)', () => {
  it('a web cookie with the right marker reads and sends; read returns the same marker', async () => {
    const w = await world()
    const token = await webSession(w.dave.userId)
    const { marker } = await pageMarker(cookieOf(token), w.threadId)
    expect(marker).toBe(chatBoundaryOf(await keyOf(token)))
    expect(marker).toMatch(/^[\w-]{22}$/)
    const ok = await read(cookieOf(token), w.threadId, marker)
    expect(ok.status).toBe(200)
    expect(ok.body.data.chatBoundary).toBe(marker)
    const before = await messageCount(w.threadId)
    expect((await send(cookieOf(token), w.threadId, 'hello', marker)).status).toBe(200)
    expect(await messageCount(w.threadId)).toBe(before + 1)
  })

  it.each([
    ['missing', undefined], ['empty', ''], ['non-string', 42], ['null', null], ['object', { a: 1 }], ['over-long', 'x'.repeat(200)], ['wrong length', 'abc'], ['garbage of the right length', 'A'.repeat(22)],
  ])('a web cookie with a %s marker is refused on read and send before any Chat effect', async (_label, bad) => {
    const w = await world()
    const token = await webSession(w.dave.userId)
    const before = await rows()
    const stateBefore = await readState(w.dave.userId, w.threadId)
    refused(await read(cookieOf(token), w.threadId, bad))
    refused(await send(cookieOf(token), w.threadId, 'should not post', bad))
    expect(await rows()).toBe(before)
    expect(await readState(w.dave.userId, w.threadId)).toBe(stateBefore)
  })

  it('a stale marker (a different viewer, or the same user\'s earlier session) is refused with zero side effects, and a valid read then moves read state', async () => {
    const w = await world()
    const mayaToken = await webSession(w.maya.userId)
    const mayaMarker = (await pageMarker(cookieOf(mayaToken), w.threadId)).marker!
    const oldToken = await webSession(w.dave.userId)
    const oldMarker = (await pageMarker(cookieOf(oldToken), w.threadId)).marker!
    const freshToken = await webSession(w.dave.userId)
    const freshMarker = (await pageMarker(cookieOf(freshToken), w.threadId)).marker!
    expect(new Set([mayaMarker, oldMarker, freshMarker]).size).toBe(3)
    await send(cookieOf(await webSession(w.maya.userId)), w.threadId, 'unread for dave', mayaMarker).catch(() => null)
    const before = await rows()
    const stateBefore = await readState(w.dave.userId, w.threadId)
    for (const stale of [mayaMarker, oldMarker]) {
      refused(await read(cookieOf(freshToken), w.threadId, stale))
      refused(await send(cookieOf(freshToken), w.threadId, 'stale send', stale))
    }
    expect(await rows()).toBe(before)
    expect(await readState(w.dave.userId, w.threadId)).toBe(stateBefore)
    const ok = await read(cookieOf(freshToken), w.threadId, freshMarker)
    expect(ok.status).toBe(200)
    expect(await readState(w.dave.userId, w.threadId)).not.toBe(stateBefore)
  })

  it('a different viewer who is still authorized for the same thread cannot be read or sent as by a page marked for another session', async () => {
    const w = await world()
    const daveToken = await webSession(w.dave.userId)
    const daveMarker = (await pageMarker(cookieOf(daveToken), w.threadId)).marker!
    const coachToken = await webSession(w.coach.userId)
    const before = await rows()
    const coachState = await readState(w.coach.userId, w.threadId)
    refused(await read(cookieOf(coachToken), w.threadId, daveMarker))
    refused(await send(cookieOf(coachToken), w.threadId, 'posted as the coach?', daveMarker))
    expect(await rows()).toBe(before)
    expect(await readState(w.coach.userId, w.threadId)).toBe(coachState)
  })

  it('same-user re-sign-in: the old marker is refused and the new session\'s marker is accepted', async () => {
    const w = await world()
    const first = await webSession(w.dave.userId)
    const firstMarker = (await pageMarker(cookieOf(first), w.threadId)).marker!
    const second = await webSession(w.dave.userId)
    refused(await read(cookieOf(second), w.threadId, firstMarker))
    const secondMarker = (await pageMarker(cookieOf(second), w.threadId)).marker!
    expect(secondMarker).not.toBe(firstMarker)
    expect((await read(cookieOf(second), w.threadId, secondMarker)).status).toBe(200)
  })

  it('a web-kind token presented as Bearer is NOT exempt: it needs the marker too', async () => {
    const w = await world()
    const token = await webSession(w.dave.userId)
    const marker = chatBoundaryOf(await keyOf(token))
    const before = await rows()
    refused(await read(bearerOf(token), w.threadId))
    refused(await send(bearerOf(token), w.threadId, 'no marker', undefined))
    expect(await rows()).toBe(before)
    expect((await read(bearerOf(token), w.threadId, marker)).status).toBe(200)
  })

  it('an app-kind session is unchanged: with no marker, a junk marker, or the marker field of another session, and its read returns chatBoundary null', async () => {
    const w = await world()
    const token = await appSession(w.dave.userId)
    for (const junk of [undefined, 'junk', 12, null, { x: 1 }]) {
      const res = await read(bearerOf(token), w.threadId, junk)
      expect(res.status).toBe(200)
      expect(res.body.data.chatBoundary).toBeNull()
    }
    const before = await messageCount(w.threadId)
    expect((await send(bearerOf(token), w.threadId, 'from the phone', 'junk')).status).toBe(200)
    expect((await send(bearerOf(token), w.threadId, 'from the phone again')).status).toBe(200)
    expect(await messageCount(w.threadId)).toBe(before + 2)
  })

  it('an app-kind token placed in the cookie is exempt, and the thread page mints no marker for it', async () => {
    const w = await world()
    const token = await appSession(w.dave.userId)
    expect((await read(cookieOf(token), w.threadId)).status).toBe(200)
    expect((await pageMarker(cookieOf(token), w.threadId)).marker).toBeNull()
  })

  it('a non-Bearer Authorization scheme alongside a web cookie is cookie-authenticated and enforced', async () => {
    const w = await world()
    const token = await webSession(w.dave.userId)
    const marker = chatBoundaryOf(await keyOf(token))
    refused(await read({ ...cookieOf(token), authorization: 'Basic dXNlcjpwYXNz' }, w.threadId))
    expect((await read({ ...cookieOf(token), authorization: 'Basic dXNlcjpwYXNz' }, w.threadId, marker)).status).toBe(200)
  })

  it('an invalid Bearer with a valid cookie is a plain 401 session_expired (no fallback to the cookie, no session_changed)', async () => {
    const w = await world()
    const token = await webSession(w.dave.userId)
    const marker = chatBoundaryOf(await keyOf(token))
    const res = await read({ ...cookieOf(token), authorization: 'Bearer nope' }, w.threadId, marker)
    expect(res.status).toBe(401)
    expect(res.body.error.details.reason).toBe('session_expired')
  })

  it('a revoked web session is refused even with its own marker, and nothing is written', async () => {
    const w = await world()
    const token = await webSession(w.dave.userId)
    const marker = chatBoundaryOf(await keyOf(token))
    await db.query(`UPDATE auth_sessions SET revoked_at = now() WHERE id = $1`, [await keyOf(token)])
    const before = await rows()
    expect((await read(cookieOf(token), w.threadId, marker)).status).toBe(401)
    expect((await send(cookieOf(token), w.threadId, 'revoked', marker)).status).toBe(401)
    expect(await rows()).toBe(before)
  })

  it('precedence: unauthenticated > session_changed > invalid input > domain errors', async () => {
    const w = await world()
    const token = await webSession(w.dave.userId)
    const marker = chatBoundaryOf(await keyOf(token))
    const anon = await http('messages.send', {}, { threadId: w.threadId, body: 'x' })
    expect(anon.status).toBe(401)
    expect(anon.body.error.details?.reason).not.toBe('session_changed')
    refused(await http('messages.send', cookieOf(token), { threadId: w.threadId, body: '', chatBoundary: 'A'.repeat(22) }))
    refused(await http('messages.send', cookieOf(token), { body: 'no thread' }))
    const invalid = await http('messages.send', cookieOf(token), { threadId: w.threadId, body: '', chatBoundary: marker })
    expect(invalid.status).toBe(400)
    const domain = await http('messages.send', cookieOf(token), { threadId: 'cnv_missing', body: 'x', chatBoundary: marker })
    expect(domain.status).toBe(404)
    const appInvalid = await http('messages.send', bearerOf(await appSession(w.dave.userId)), { threadId: w.threadId, body: '', chatBoundary: 'junk' })
    expect(appInvalid.status).toBe(400)
  })

  it('the refusal never echoes a marker, and the marker is not a credential, not the session id, not the token', async () => {
    const w = await world()
    const token = await webSession(w.dave.userId)
    const key = await keyOf(token)
    const marker = chatBoundaryOf(key)
    expect(marker).not.toContain(key.replace(/^aus_/, ''))
    expect(marker).not.toContain(token.slice(0, 12))
    const stale = chatBoundaryOf(await keyOf(await webSession(w.dave.userId)))
    const res = await read(cookieOf(token), w.threadId, stale)
    expect(JSON.stringify(res.body)).not.toContain(stale)
    expect(JSON.stringify(res.body)).not.toContain(marker)
    const asBearer = await http('account.get', bearerOf(marker))
    expect(asBearer.status).toBe(401)
    const asCookie = await http('account.get', cookieOf(marker))
    expect(asCookie.status).toBe(401)
  })

  it('valid and stale sends racing each other: the valid ones always insert and the stale ones are always refused with no rows', async () => {
    const w = await world()
    const token = await webSession(w.dave.userId)
    const marker = (await pageMarker(cookieOf(token), w.threadId)).marker!
    const other = chatBoundaryOf(await keyOf(await webSession(w.dave.userId)))
    const before = await messageCount(w.threadId)
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => i % 2 === 0
      ? send(cookieOf(token), w.threadId, `valid ${i}`, marker)
      : send(cookieOf(token), w.threadId, `stale ${i}`, other)))
    results.forEach((r, i) => (i % 2 === 0 ? expect(r.status).toBe(200) : refused(r)))
    expect(await messageCount(w.threadId)).toBe(before + 6)
    const bodies = (await db.query<{ body: string }>(`SELECT body FROM messages WHERE conversation_id = $1`, [w.threadId])).map((m) => m.body)
    expect(bodies.filter((b) => b.startsWith('stale'))).toEqual([])
    expect(bodies.filter((b) => b.startsWith('valid')).length).toBe(6)
  })
})

describe('the thread page and the authorized read use the same session', () => {
  it('the marker on the real ThreadPage equals the one the authorized HTTP read returns, differs per viewer and per session, and keys the surface', async () => {
    const w = await world()
    const t1 = await webSession(w.dave.userId)
    const t2 = await webSession(w.dave.userId)
    const tm = await webSession(w.maya.userId)
    const p1 = await pageMarker(cookieOf(t1), w.threadId)
    const p2 = await pageMarker(cookieOf(t2), w.threadId)
    const pm = await pageMarker(cookieOf(tm), w.threadId)
    const viaHttp = await read(cookieOf(t1), w.threadId, p1.marker)
    expect(viaHttp.status).toBe(200)
    expect(viaHttp.body.data.chatBoundary).toBe(p1.marker)
    expect(new Set([p1.marker, p2.marker, pm.marker]).size).toBe(3)
    expect(p1.key).toBe(`${w.threadId}:${p1.marker}`)
    expect(pm.key).not.toBe(p1.key)
  })

  it('a web session presented as Bearer to the page gets the same marker as through the cookie (one resolution)', async () => {
    const w = await world()
    const token = await webSession(w.dave.userId)
    expect((await pageMarker(bearerOf(token), w.threadId)).marker).toBe((await pageMarker(cookieOf(token), w.threadId)).marker)
  })
})

describe('telemetry', () => {
  it('the marker (valid or stale) never reaches the activity log, while the commands themselves are still recorded', async () => {
    const w = await world()
    const token = await webSession(w.dave.userId)
    const marker = (await pageMarker(cookieOf(token), w.threadId)).marker!
    const stale = chatBoundaryOf(await keyOf(await webSession(w.dave.userId)))
    expect((await read(cookieOf(token), w.threadId, marker)).status).toBe(200)
    expect((await send(cookieOf(token), w.threadId, 'telemetry check', marker)).status).toBe(200)
    refused(await read(cookieOf(token), w.threadId, stale))
    refused(await send(cookieOf(token), w.threadId, 'refused telemetry check', stale))
    await flushActivity()
    const dump = await db.query<{ line: string }>(`SELECT concat_ws(' | ', source, kind, name, user_id, session_id, request_id, screen, code, app_version, props::text) AS line FROM activity_log ORDER BY id`)
    const lines = dump.map((d) => d.line)
    expect(lines.filter((l) => l.includes(marker) || l.includes(stale))).toEqual([])
    const key = await keyOf(token)
    expect(lines.filter((l) => l.includes(key))).toEqual([])
    const names = lines.map((l) => l.split(' | ')[2])
    expect(names).toEqual(expect.arrayContaining(['messages.read', 'messages.send', 'message.sent', 'chat.read']))
    expect(lines.some((l) => l.includes('session_changed') || l.includes('unauthorized'))).toBe(true)
  })
})

describe('the Reply privately invariant (pinned, no behavior change)', () => {
  it('replyPrivately is set only for a non-host viewer of an announcement-mode group who can also start the 1:1, and for exactly that viewer cantSend is the announcement text, so the UI offers the Reply in place of the composer', async () => {
    const { as } = await import('../helpers/run')
    const w = await world()
    await as(w.coach)('messages.setMode', { threadId: w.threadId, mode: 'announcement' })
    const parent = await as(w.dave)('messages.read', { threadId: w.threadId })
    expect(parent.thread.replyPrivately).toEqual({ providerId: w.coach.providerId, connected: true, coach: 'Alex Rivera' })
    expect(parent.thread.cantSend).toBe('Only Alex Rivera posts here.')
    const host = await as(w.coach)('messages.read', { threadId: w.threadId })
    expect(host.thread.replyPrivately).toBeNull()
    expect(host.thread.cantSend).toBeNull()
    await as(w.coach)('messages.setMode', { threadId: w.threadId, mode: 'chat' })
    const open = await as(w.dave)('messages.read', { threadId: w.threadId })
    expect(open.thread.replyPrivately).toBeNull()
    expect(open.thread.cantSend).toBeNull()
  })
})

describe('the private Reply to the coach', () => {
  const ANNOUNCEMENT = 'Only Alex Rivera posts here.'
  const LIVE_ANNOUNCEMENT = 'Only Alex Rivera can post here. Your reply goes to them privately.'

  async function announcementWorld() {
    const { as } = await import('../helpers/run')
    const w = await world()
    await as(w.coach)('messages.setMode', { threadId: w.threadId, mode: 'announcement' })
    return { ...w, as }
  }

  async function conversationProps(userId: string, threadId: string) {
    request.headers = new Headers({ host: 'localhost:3000', ...cookieOf(await webSession(userId)) })
    const tree = await ThreadPage({ params: Promise.resolve({ id: threadId }), searchParams: Promise.resolve({}) })
    return find(tree, (el) => 'threadId' in (el.props as object) && 'chatBoundary' in (el.props as object))!.props as { cantSend: string | null; replyPrivately: { providerId: string; coach: string } | null }
  }

  it('is offered to an eligible Parent with the coach name from the server on a thread with no coach message, and messages.start accepts the same Parent', async () => {
    const w = await announcementWorld()
    const read = await w.as(w.dave)('messages.read', { threadId: w.threadId })
    expect(read.messages.every((m) => m.kind !== 'text')).toBe(true)
    expect(read.thread.title).toBe('Doubles Clinic')
    expect(read.thread.cantSend).toBe(ANNOUNCEMENT)
    expect(read.thread.replyPrivately).toEqual({ providerId: w.coach.providerId, connected: true, coach: 'Alex Rivera' })
    const props = await conversationProps(w.dave.userId, w.threadId)
    expect(props.replyPrivately).toEqual({ providerId: w.coach.providerId, coach: 'Alex' })
    expect(props.cantSend).toBe(LIVE_ANNOUNCEMENT)
    await expect(w.as(w.dave)('messages.start', { providerId: w.coach.providerId! })).resolves.toMatchObject({ threadId: expect.any(String) })
  })

  it('is not offered to the host or in a normal chat thread', async () => {
    const w = await announcementWorld()
    const host = await w.as(w.coach)('messages.read', { threadId: w.threadId })
    expect(host.thread).toMatchObject({ cantSend: null, replyPrivately: null })
    expect((await conversationProps(w.coach.userId, w.threadId)).replyPrivately).toBeNull()
    await w.as(w.coach)('messages.setMode', { threadId: w.threadId, mode: 'chat' })
    const open = await w.as(w.dave)('messages.read', { threadId: w.threadId })
    expect(open.thread).toMatchObject({ cantSend: null, replyPrivately: null })
    expect((await conversationProps(w.dave.userId, w.threadId)).replyPrivately).toBeNull()
  })

  it('reply privately is offered without a connection too, and starting a chat works on the live API', async () => {
    const w = await announcementWorld()
    await db.query(`DELETE FROM connections WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)`, [w.coach.userId, w.dave.userId])
    await db.query(`DELETE FROM follows WHERE (follower_user_id = $1 AND followed_user_id = $2) OR (follower_user_id = $2 AND followed_user_id = $1)`, [w.coach.userId, w.dave.userId])
    const props = await conversationProps(w.dave.userId, w.threadId)
    expect(props.replyPrivately).toEqual({ providerId: w.coach.providerId, coach: 'Alex' })
    expect(props.cantSend).toBe(LIVE_ANNOUNCEMENT)
    const { call, connect } = await import('@/lib/api')
    const { startThread } = await import('@/api/sdk.gen')
    const { internalSecret } = await import('@/web/config')
    const api = connect(process.env.API_URL!)
    const started = await call(startThread, { body: { providerId: w.coach.providerId! } }, api, {
      cookie: `${webCookieName()}=${await webSession(w.dave.userId)}`,
      'x-vamo-internal-key': internalSecret(),
      'Idempotency-Key': `boundary-${Date.now()}`,
    })
    expect(started.threadId).toBeTruthy()
  })

  it('is not offered when the Parent blocked the coach, and messages.start refuses', async () => {
    const w = await announcementWorld()
    await tx((t) => blockUser(t, w.dave.userId, w.coach.userId))
    const read = await w.as(w.dave)('messages.read', { threadId: w.threadId })
    expect(read.thread.replyPrivately).toBeNull()
    expect((await conversationProps(w.dave.userId, w.threadId)).replyPrivately).toBeNull()
    await expect(w.as(w.dave)('messages.start', { providerId: w.coach.providerId! })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('is not offered to a removed client, who also loses the thread, and messages.start refuses with the removal text', async () => {
    const w = await announcementWorld()
    const [{ id: bookingId }] = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE booked_by_user_id = $1`, [w.dave.userId])
    await w.as(w.coach)('clients.update', { playerId: w.dave.playerId, status: 'archived' })
    await w.as(w.dave)('bookings.cancel', { bookingId })
    await expect(w.as(w.dave)('messages.read', { threadId: w.threadId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(w.as(w.dave)('messages.start', { providerId: w.coach.providerId! })).rejects.toMatchObject({ code: 'forbidden', message: 'You can message Alex Rivera again once you book with them.' })
  })

  it('is not offered when the coach blocked the Parent, who loses the thread, and messages.start refuses', async () => {
    const w = await announcementWorld()
    const { threadId: direct } = await w.as(w.dave)('messages.start', { providerId: w.coach.providerId! })
    await w.as(w.coach)('messages.block', { threadId: direct })
    await expect(w.as(w.dave)('messages.read', { threadId: w.threadId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(w.as(w.dave)('messages.start', { providerId: w.coach.providerId! })).rejects.toMatchObject({ code: 'forbidden', message: 'This isn’t available right now.', details: { reason: 'blocked_pair' } })
  })
})
