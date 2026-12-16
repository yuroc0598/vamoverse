import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { mentionRef } from '@/server/modules/messaging/mentions'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({ headers: async () => request.headers, cookies: async () => ({ get: () => undefined, getAll: () => [] }) }))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { POST } = await import('@/app/api/commands/[name]/route')

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  return { coach, maya, sam, threadId }
}

async function http(name: string, body: unknown, userId: string) {
  const { token } = await createSession(db, userId, 'app')
  const headers = new Headers({ host: 'localhost:3000', 'content-type': 'application/json', authorization: `Bearer ${token}` })
  request.headers = headers
  const res = await POST(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  return { status: res.status, json: (await res.json()) as { error?: { code?: string; details?: { reason?: string; field?: string } }; data?: { mentionSpans?: unknown[] } } }
}

const counts = async () => JSON.stringify(await Promise.all(['messages', 'chat_message_mentions', 'chat_message_mention_spans', 'notifications'].map((t) => db.query(`SELECT count(*)::int AS n FROM ${t}`))))

describe('messages.send mentionSpans over the real command route', () => {
  it('answers every non-array value with HTTP 400 mention_invalid and writes nothing', async () => {
    const w = await world()
    const ref = mentionRef(w.threadId, w.sam.userId, w.maya.userId)
    const before = await counts()
    for (const bad of [null, {}, 'x', 7, true, { length: 1, 0: { ref, start: 0, end: 7 } }]) {
      const res = await http('messages.send', { threadId: w.threadId, body: '@member', mentions: [ref], mentionSpans: bad }, w.sam.userId)
      expect(res.status, JSON.stringify(bad)).toBe(400)
      expect(res.json.error).toMatchObject({ code: 'bad_request', details: { reason: 'mention_invalid', field: 'mentions' } })
    }
    expect(await counts()).toBe(before)
  })

  it('still accepts a valid span list and an omitted one over the route', async () => {
    const w = await world()
    const ref = mentionRef(w.threadId, w.sam.userId, w.maya.userId)
    const ok = await http('messages.send', { threadId: w.threadId, body: 'Hi @member', mentions: [ref], mentionSpans: [{ ref, start: 3, end: 10 }] }, w.sam.userId)
    expect(ok.status).toBe(200)
    expect(ok.json.data?.mentionSpans).toHaveLength(1)
    const plain = await http('messages.send', { threadId: w.threadId, body: 'Hi @member', mentions: [ref] }, w.sam.userId)
    expect(plain.status).toBe(200)
    expect(plain.json.data).not.toHaveProperty('mentionSpans')
  })
})
