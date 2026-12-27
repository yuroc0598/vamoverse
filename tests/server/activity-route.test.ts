import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'crypto'
import { NextRequest } from 'next/server'
import { db } from '@/server/db'
import { createSession } from '@/server/auth/sessions'
import { flushActivity } from '@/server/activity/sink'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({ headers: async () => request.headers, cookies: async () => ({ get: () => undefined, getAll: () => [] }) }))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))
const { POST: log } = await import('@/app/api/log/route')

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

async function send(body: unknown, headers: Record<string, string> = {}) {
  const all = { host: 'localhost:3000', 'content-type': 'application/json', ...headers }
  request.headers = new Headers(all)
  const res = await log(new NextRequest('http://localhost:3000/api/log', { method: 'POST', headers: all, body: typeof body === 'string' ? body : JSON.stringify(body) }))
  return { status: res.status, body: await res.json() }
}

const rows = async () => {
  await flushActivity()
  return db.query<{ source: string; kind: string; name: string; user_id: string | null; session_id: string; request_id: string | null; screen: string | null; duration_ms: number | null; code: string | null; app_version: string | null; props: Record<string, unknown> }>(
    `SELECT source, kind, name, user_id, session_id, request_id, screen, duration_ms, code, app_version, props FROM activity_log WHERE source IN ('ios', 'web') ORDER BY id`)
}

describe('/api/log', () => {
  it('stores screens, taps and errors from the app under the signed-in person and the app’s session', async () => {
    const maya = await makeUser('Maya Chen')
    const { token } = await createSession(db, maya.userId, 'app')
    const sessionId = randomUUID()
    const tap = randomUUID()
    const res = await send({ source: 'ios', sessionId, appVersion: 'ios/1.0 (iOS 26.1)', events: [
      { kind: 'screen', name: 'screen', screen: 'find', durationMs: 1600, props: { id: 'bkg_0123456789abcdef' } },
      { kind: 'tap', name: 'find.coachCard', screen: 'find', requestId: tap, props: { providerId: 'pro_0123456789abcdef' } },
      { kind: 'error', name: 'toast.error', screen: 'booking', code: 'payment_required', props: { reason: 'card_declined' } },
      { kind: 'tap', name: 'Maya Chen tapped' },
    ] }, { authorization: `Bearer ${token}` })
    expect(res).toEqual({ status: 200, body: { data: { kept: 3 } } })
    expect(await rows()).toEqual([
      expect.objectContaining({ source: 'ios', kind: 'screen', screen: 'find', duration_ms: 1600, user_id: maya.userId, session_id: sessionId, app_version: 'ios/1.0 (iOS 26.1)', props: { id: 'bkg_0123456789abcdef' } }),
      expect.objectContaining({ kind: 'tap', name: 'find.coachCard', request_id: tap, props: { providerId: 'pro_0123456789abcdef' } }),
      expect.objectContaining({ kind: 'error', code: 'payment_required', props: {} }),
    ])
  })

  it('keeps anonymous visitors anonymous', async () => {
    await send({ source: 'web', sessionId: randomUUID(), events: [{ kind: 'screen', name: 'screen', screen: 'signIn' }] })
    expect((await rows())[0]).toMatchObject({ user_id: null, screen: 'signIn' })
  })

  it('refuses other sites, bad batches and unknown kinds', async () => {
    const ok = { source: 'web', sessionId: randomUUID(), events: [{ kind: 'tap', name: 'me.editName' }] }
    expect((await send(ok, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await send({ ...ok, events: Array.from({ length: 51 }, () => ok.events[0]) })).status).toBe(400)
    expect((await send({ ...ok, events: [{ kind: 'command', name: 'bookings.create' }] })).status).toBe(400)
    expect((await send({ ...ok, sessionId: 'not-a-session' })).status).toBe(400)
    expect((await send('{nope')).status).toBe(400)
    expect(await rows()).toEqual([])
  })

  it('answers 404 when logging is off, so the apps stop sending', async () => {
    process.env.LOG_SINK = 'off'
    try {
      expect((await send({ source: 'web', sessionId: randomUUID(), events: [{ kind: 'tap', name: 'me.editName' }] })).status).toBe(404)
    } finally {
      process.env.LOG_SINK = 'table'
    }
  })

  it('limits each person to 120 batches a minute', async () => {
    const batch = { source: 'web', sessionId: randomUUID(), events: [{ kind: 'tap', name: 'me.editName' }] }
    for (let i = 0; i < 120; i++) await send(batch, { 'x-real-ip': '10.0.0.9' })
    expect((await send(batch, { 'x-real-ip': '10.0.0.9' })).status).toBe(429)
  })
})
