import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { db } from '@/server/db'
import { daysFromToday, todayIn } from '@/lib/time'
import { flushActivity } from '@/server/activity/sink'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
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

const { POST: command } = await import('@/app/api/commands/[name]/route')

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
const LA = 'America/Los_Angeles'

async function http(name: string, headers: Record<string, string>, body: unknown = {}) {
  const all = { host: 'localhost:3000', 'content-type': 'application/json', ...headers }
  request.headers = new Headers(all)
  const req = new NextRequest(`${ORIGIN}/api/commands/${name}`, { method: 'POST', headers: all, body: JSON.stringify(body) })
  const res = await command(req, { params: Promise.resolve({ name }) })
  return { status: res.status, body: await res.json() }
}

const cookieOf = (token: string) => ({ cookie: `${webCookieName()}=${token}`, origin: ORIGIN })
const bearerOf = (token: string) => ({ authorization: `Bearer ${token}` })
const keyOf = async (token: string) => (await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [token]))[0].id

async function coach() {
  const c = await makeProvider('Boundary Coach')
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = $2 WHERE id = $1`, [c.providerId, LA])
  await as(c)('hours.set', { hours: [{ weekday: 1, startTime: '09:00', endTime: '12:00' }], gapMinutes: 0 })
  return c
}

const gapState = async (providerId: string) => JSON.stringify(await db.query(`SELECT gap_minutes, availability_revision::text AS revision FROM providers WHERE id = $1`, [providerId]))
const revisionOf = async (c: Awaited<ReturnType<typeof coach>>) => (await as(c)('availability.days', { from: todayIn(LA), to: todayIn(LA) })).revision

describe('availability.setGap and the opening Web session', () => {
  it('saves for the Web session that opened the page, and the change advances the revision', async () => {
    const c = await coach()
    const token = (await createSession(db, c.userId, 'web')).token
    const revision = await revisionOf(c)
    const res = await http('availability.setGap', cookieOf(token), { gapMinutes: 15, revision, chatBoundary: chatBoundaryOf(await keyOf(token)) })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ unchanged: false, gapMinutes: 15, revision: revision + 1 })
    expect(JSON.parse(await gapState(c.providerId))[0]).toMatchObject({ gap_minutes: 15 })
  })

  it('refuses a missing, wrong or other-session boundary with 401 and changes nothing, even when the revision is current and the value is the same', async () => {
    const c = await coach()
    const token = (await createSession(db, c.userId, 'web')).token
    const other = (await createSession(db, c.userId, 'web')).token
    const revision = await revisionOf(c)
    const before = await gapState(c.providerId)
    const attempts: Record<string, unknown>[] = [
      { gapMinutes: 15, revision },
      { gapMinutes: 15, revision, chatBoundary: null },
      { gapMinutes: 15, revision, chatBoundary: '' },
      { gapMinutes: 15, revision, chatBoundary: 'not-a-boundary' },
      { gapMinutes: 15, revision, chatBoundary: chatBoundaryOf(await keyOf(other)) },
      { gapMinutes: 0, revision, chatBoundary: chatBoundaryOf(await keyOf(other)) },
      { gapMinutes: 15, revision: revision + 9, chatBoundary: chatBoundaryOf(await keyOf(other)) },
    ]
    for (const body of attempts) {
      const res = await http('availability.setGap', cookieOf(token), body)
      expect(res.status, JSON.stringify(body)).toBe(401)
      expect(res.body.error.details).toMatchObject({ reason: 'session_changed' })
      expect(res.body.data).toBeUndefined()
      expect(await gapState(c.providerId)).toBe(before)
    }
  })

  it('keeps the native app and every non-Web caller unchanged: the boundary is optional and not enforced', async () => {
    const c = await coach()
    const appToken = (await createSession(db, c.userId, 'app')).token
    const revision = await revisionOf(c)
    const res = await http('availability.setGap', bearerOf(appToken), { gapMinutes: 30, revision })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ unchanged: false, gapMinutes: 30, revision: revision + 1 })
    expect(await as(c)('availability.setGap', { gapMinutes: 15, revision: revision + 1, range: { from: daysFromToday(0), to: daysFromToday(0) } })).toMatchObject({ unchanged: false, gapMinutes: 15 })
  })

  it('still answers a stale revision for the right Web session with the current snapshot, and rejects an unknown field', async () => {
    const c = await coach()
    const token = (await createSession(db, c.userId, 'web')).token
    const boundary = chatBoundaryOf(await keyOf(token))
    const revision = await revisionOf(c)
    await as(c)('availability.setGap', { gapMinutes: 15, revision })
    const stale = await http('availability.setGap', cookieOf(token), { gapMinutes: 30, revision, chatBoundary: boundary })
    expect(stale.status).toBe(409)
    expect(stale.body.error.details).toMatchObject({ reason: 'stale_revision', gapMinutes: 15, revision: revision + 1 })
    const extra = await http('availability.setGap', cookieOf(token), { gapMinutes: 30, revision: revision + 1, chatBoundary: boundary, providerId: c.providerId })
    expect(extra.status).toBe(400)
    expect(JSON.parse(await gapState(c.providerId))[0]).toMatchObject({ gap_minutes: 15 })
  })
})

describe('the recovery read and the opening Web session', () => {
  it('reads for the opening Web session and still serves callers that send no boundary', async () => {
    const c = await coach()
    const token = (await createSession(db, c.userId, 'web')).token
    const boundary = chatBoundaryOf(await keyOf(token))
    const today = todayIn(LA)
    const bound = await http('availability.days', cookieOf(token), { from: today, to: today, chatBoundary: boundary })
    expect(bound.status).toBe(200)
    expect(bound.body.data).toMatchObject({ gapMinutes: 0 })
    const unbound = await http('availability.days', cookieOf(token), { from: today, to: today })
    expect(unbound.status).toBe(200)
    const app = await http('availability.days', bearerOf((await createSession(db, c.userId, 'app')).token), { from: today, to: today })
    expect(app.status).toBe(200)
  })

  it('refuses the read with 401 and no snapshot when the session was replaced, including by another coach', async () => {
    const mine = await coach()
    const mineToken = (await createSession(db, mine.userId, 'web')).token
    const opened = chatBoundaryOf(await keyOf(mineToken))
    const other = await makeProvider('Replacement Coach')
    await db.query(`UPDATE providers SET private_minutes = 60, timezone = $2, gap_minutes = 30 WHERE id = $1`, [other.providerId, LA])
    await as(other)('hours.set', { hours: [{ weekday: 2, startTime: '09:00', endTime: '12:00' }], gapMinutes: 30 })
    const otherToken = (await createSession(db, other.userId, 'web')).token
    const sameUserOtherSession = (await createSession(db, mine.userId, 'web')).token
    const today = todayIn(LA)
    for (const [label, token] of [['another coach', otherToken], ['the same coach in a new session', sameUserOtherSession]] as const) {
      for (const chatBoundary of [opened, null, '', 'nope']) {
        const res = await http('availability.days', cookieOf(token), { from: today, to: today, chatBoundary })
        expect(res.status, `${label} ${String(chatBoundary)}`).toBe(401)
        expect(res.body.error.details).toMatchObject({ reason: 'session_changed' })
        expect(res.body.data).toBeUndefined()
        expect(JSON.stringify(res.body)).not.toContain('gapMinutes')
        expect(JSON.stringify(res.body)).not.toContain('revision')
      }
    }
  })
})
