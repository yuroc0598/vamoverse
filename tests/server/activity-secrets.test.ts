import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'crypto'
import { NextRequest } from 'next/server'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import { sessionForToken } from '@/server/auth/sessions'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import { flushActivity } from '@/server/activity/sink'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({ headers: async () => request.headers, cookies: async () => ({ get: () => undefined, getAll: () => [] }) }))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))
const { POST: log } = await import('@/app/api/log/route')

const PREV_LOG_SINK = process.env.LOG_SINK
beforeAll(() => { process.env.LOG_SINK = 'table' })
afterAll(async () => {
  await flushActivity()
  if (PREV_LOG_SINK === undefined) delete process.env.LOG_SINK; else process.env.LOG_SINK = PREV_LOG_SINK
  vi.unstubAllEnvs()
})
beforeEach(async () => {
  vi.stubEnv('VAMO_REPORT_V3', '0')
  await flushActivity()
  await resetDb()
})

const SECRETS = /sentinel|zebulon|2015-07-19|5550199|qx-kid/i

describe('privacy', () => {
  it('no password, code, message, note, report reason, search text, phone, email, name or birth date ever reaches the log', async () => {
    const anon = as(null)
    const started = await anon('auth.start', { phone: '(415) 555-0199' })
    const done = await anon('auth.verifyCode', { phone: started.phone, code: DEV_PHONE_CODE })
    let me = (await loadActor(db, (await sessionForToken(db, done.session!.token))!.userId))!
    await as(me)('account.setPassword', { password: 'Sentinel-Pass-91' })
    await expect(anon('auth.signIn', { phone: started.phone, password: 'Sentinel-Wrong-55' })).rejects.toBeTruthy()
    me = (await loadActor(db, me.userId))!
    const onboarded = await as(me)('onboarding.complete', {
      displayName: 'Zebulon Sentinel', adult: true, playsTennis: true, level: { tier: 'intermediate' }, booksForKids: true,
      kids: [{ displayName: 'Qx-kid Sentinel', birthDate: '2015-07-19', guardianConsent: true, level: { tier: 'green_ball' } }],
    } as never)
    me = onboarded!.actor
    await as(me)('account.update', { email: 'sentinel91@example.com', findVisibility: 'everyone' })

    const coach = await makeProvider('Alex Rivera')
    await makeSeries(coach)
    await as(me)('clients.join', { code: await inviteCode(coach) })
    const { threadId } = await as(me)('messages.start', { providerId: coach.providerId })
    await as(me)('messages.send', { threadId, body: 'SENTINEL-MSG-7 my kid is sick' })
    await as(coach)('messages.report', { threadId, reason: 'SENTINEL-REASON-5' }).catch(() => undefined)

    const dana = await makeUser('Dana Cruz')
    await as(dana)('account.update', { findVisibility: 'everyone' })
    const { requestId } = await as(me)('connections.request', { userId: dana.userId, note: 'SENTINEL-NOTE-3 hit Saturday?' })
    await as(dana)('connections.report', { requestId, reason: 'SENTINEL-REASON-6' })

    await as(me)('players.search', { query: 'Sentinelsearch' })
    await as(me)('messages.search', { q: 'SentinelChat' })
    await as(me)('find.search', { q: 'Sentinel coach' } as never)

    request.headers = new Headers({ host: 'localhost:3000' })
    const res = await log(new NextRequest('http://localhost:3000/api/log', {
      method: 'POST', headers: { host: 'localhost:3000', 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'web', sessionId: randomUUID(), events: [
        { kind: 'tap', name: 'chat.send', props: { text: 'SENTINEL-CLIENT typed', words: 'Sentinel words here', code: 424242, digits: '4155550199' } },
        { kind: 'search', name: 'find.search', props: { query: 'sentinel' } },
        { kind: 'error', name: 'Sentinel Zebulon broke', props: {} },
      ] }),
    }))
    expect(res.status).toBe(200)

    await flushActivity()
    const dump = await db.query<{ line: string }>(
      `SELECT concat_ws(' | ', source, kind, name, user_id, session_id, request_id, screen, code, app_version, props::text) AS line FROM activity_log ORDER BY id`)
    expect(dump.length).toBeGreaterThan(20)
    const leaks = dump.map((d) => d.line).filter((line) => SECRETS.test(line) || line.includes('424242') || line.includes(DEV_PHONE_CODE))
    expect(leaks).toEqual([])
    const names = dump.map((d) => d.line.split(' | ')[2])
    expect(names).toEqual(expect.arrayContaining(['auth.verifyCode', 'account.setPassword', 'signup.completed', 'message.sent', 'connection.reported', 'search.players', 'search.find', 'chat.send']))
  })
})
