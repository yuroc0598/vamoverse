import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createRequire } from 'node:module'
import { db, tx } from '@/server/db'
import { proxy } from '@/proxy'
import { createSession } from '@/server/auth/sessions'
import { flushActivity } from '@/server/activity/sink'
import { GET as legacyGet } from '@/app/api/calendar/[token]/route'
import { GET, HEAD } from '@/app/api/calendar/provider/[token]/route'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers(), after: vi.fn() }))
vi.mock('next/headers', () => ({ headers: async () => request.headers, cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: request.after }))
const { POST } = await import('@/app/api/commands/[name]/route')

beforeEach(async () => {
  await resetDb()
  vi.stubEnv('APP_URL', 'https://calendar.test.invalid')
  request.after.mockClear()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await flushActivity()
  vi.unstubAllEnvs()
})

const status = 'calendar.providerFeedStatus'
const connect = 'calendar.connectProviderFeed'
const disconnect = 'calendar.disconnectProviderFeed'
const google = { provider: 'google' } as const
const outlook = { provider: 'outlook' } as const

function states(google: string, outlook: string) {
  return { feeds: [{ provider: 'google', state: google }, { provider: 'outlook', state: outlook }] }
}

const providerRoute = '/api/calendar/provider/'
const filename = (url: string) => new URL(url).pathname.split('/').pop()!
function fetchFeed(url: string, opts: { head?: boolean; ip?: string; legacy?: boolean } = {}) {
  const req = new NextRequest(url, { method: opts.head ? 'HEAD' : 'GET', headers: { 'x-real-ip': opts.ip ?? '192.0.2.1' } })
  return (opts.legacy ? legacyGet : opts.head ? HEAD : GET)(req, { params: Promise.resolve({ token: filename(url) }) })
}

async function send(name: string, body: unknown, bearer?: string, origin = 'https://calendar.test.invalid') {
  request.headers = new Headers({ host: 'calendar.test.invalid', origin, 'content-type': 'application/json' })
  if (bearer) request.headers.set('authorization', `Bearer ${bearer}`)
  const res = await POST(new NextRequest(`https://calendar.test.invalid/api/commands/${name}`, {
    method: 'POST', headers: request.headers, body: JSON.stringify(body),
  }), { params: Promise.resolve({ name }) })
  expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  expect(res.headers.get('Vary')).toBe('Authorization, Cookie')
  expect(res.headers.get('Referrer-Policy')).toBe('no-referrer')
  return { status: res.status, body: await res.json() }
}

describe('Google and Outlook calendar feeds', () => {
  it('keeps status read-only and token-free, and does not treat HEAD or another feed as subscription evidence', async () => {
    const owner = as(await makeUser('Feed Owner'))
    expect(await owner(status, {})).toEqual(states('disconnected', 'disconnected'))
    expect(await db.query('SELECT 1 FROM calendar_provider_feeds')).toEqual([])
    const { httpsUrl: g, state } = await owner(connect, google)
    const { httpsUrl: o } = await owner(connect, outlook)
    expect(state).toBe('link_ready')
    expect(/^\/api\/calendar\/provider\/[a-f0-9]{64}\.ics$/.test(new URL(g).pathname)).toBe(true)
    expect(g !== o && g === (await owner(connect, google)).httpsUrl).toBe(true)

    const { httpsUrl: legacy } = await owner('calendar.feed', {})
    expect((await fetchFeed(legacy, { legacy: true })).status).toBe(200)
    const head = await fetchFeed(g, { head: true })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
    expect(await owner(status, {})).toEqual(states('link_ready', 'link_ready'))

    const ics = await fetchFeed(o)
    expect(ics.status).toBe(200)
    expect(ics.headers.get('Content-Type')).toBe('text/calendar; charset=utf-8')
    expect(ics.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await ics.text()).toContain('X-WR-CALNAME:Vamoverse · Tennis\r\n')
    expect(await owner(status, {})).toEqual(states('link_ready', 'subscribed'))
    const stamp = () => db.query('SELECT first_served_at::text AS stamp FROM calendar_provider_feeds WHERE provider = \'outlook\'')
    const first = await stamp()
    expect(first[0].stamp).not.toBeNull()
    expect((await fetchFeed(o)).status).toBe(200)
    expect(await stamp()).toEqual(first)
    expect((await owner(connect, outlook)).state).toBe('subscribed')
  })

  it('isolates owner payloads, disconnects one provider only, and leaves legacy reset and unrelated accounts alone', async () => {
    const first = as(await makeProvider('First Coach'))
    const second = as(await makeProvider('Second Coach', { coaching: false, hitting: true }))
    const a = await first(connect, google)
    const b = await first(connect, outlook)
    const other = await second(connect, google)
    await makeSeries(await makeProvider('Unrelated Coach'), { title: 'Unrelated Group' })
    const ca = await makeProvider('Schedule Coach')
    const { sessionIds: [id] } = await makeSeries(ca, { title: 'Owner Group', capacity: 4 })
    const otherFirst = as(await makeUser('Unrelated Player'))
    const aCoach = as(ca)
    const cap = await aCoach(connect, google)
    await otherFirst('bookings.create', { sessionId: id })
    const entitled = await (await fetchFeed(cap.httpsUrl)).text()
    const legacyCoach = await aCoach('calendar.feed', {})
    const legacyBody = await (await fetchFeed(legacyCoach.httpsUrl, { legacy: true })).text()
    const eventBody = (ics: string) => ics.slice(ics.indexOf('BEGIN:VEVENT')).replace(/DTSTAMP:[^\r]+\r\n/g, '')
    expect(entitled).toContain('SUMMARY:Owner Group')
    expect(eventBody(entitled)).toBe(eventBody(legacyBody))
    expect(entitled).not.toContain('Unrelated Group')
    const separate = await (await fetchFeed(other.httpsUrl)).text()
    expect(separate).not.toContain('SUMMARY:Owner Group')
    expect(new Set([a.httpsUrl, b.httpsUrl, other.httpsUrl]).size).toBe(3)

    const legacy = await first('calendar.feed', {})
    expect(await first(disconnect, google)).toEqual({ ...google, state: 'disconnected' })
    expect(await first(disconnect, google)).toEqual({ ...google, state: 'disconnected' })
    expect((await fetchFeed(a.httpsUrl)).status).toBe(404)
    expect((await fetchFeed(b.httpsUrl)).status).toBe(200)
    expect((await fetchFeed(other.httpsUrl)).status).toBe(200)
    expect((await fetchFeed(legacy.httpsUrl, { legacy: true })).status).toBe(200)
    expect(await second(status, {})).toEqual(states('subscribed', 'disconnected'))
    const next = await first(connect, google)
    expect(next.httpsUrl !== a.httpsUrl).toBe(true)
    expect(next.state).toBe('link_ready')
    expect((await fetchFeed(a.httpsUrl)).status).toBe(404)
    expect(await first(status, {})).toEqual(states('link_ready', 'subscribed'))

    const reset = await first('calendar.resetFeed', {})
    expect((await fetchFeed(legacy.httpsUrl, { legacy: true })).status).toBe(404)
    expect((await fetchFeed(reset.httpsUrl, { legacy: true })).status).toBe(200)
    expect((await fetchFeed(next.httpsUrl)).status).toBe(200)
    expect((await fetchFeed(b.httpsUrl)).status).toBe(200)
  })

  it('serves a guardian their booked junior, without widening the existing feed scope', async () => {
    const coach = await makeProvider('Fixture Coach')
    await verifySafety(coach)
    const { sessionIds: [id] } = await makeSeries(coach, { title: 'Fixture Junior Clinic', audience: 'juniors', capacity: 4 })
    const guardian = as(await makeUser('Fixture Guardian'))
    const child = await guardian('family.addJunior', { displayName: 'Fixture Junior', birthDate: '2015-02-02', guardianConsent: true, level: { tier: 'green_ball' } })
    await guardian('bookings.create', { sessionId: id, playerIds: [child.id] })
    const outsider = as(await makeUser('Fixture Outsider'))
    const link = await guardian(connect, outlook)
    const theirFeed = await (await fetchFeed(link.httpsUrl)).text()
    const unrelated = await (await fetchFeed((await outsider(connect, outlook)).httpsUrl)).text()
    expect(theirFeed).toContain('SUMMARY:Fixture Junior Clinic · Fixture Coach')
    expect(theirFeed).toContain('DESCRIPTION:Fixture Junior')
    expect(unrelated).not.toContain('Fixture Junior')
    expect(theirFeed).not.toMatch(/@example\.com|\+1415555/)
  })

  it('shares the legacy owner and miss budgets, and leaves denied, malformed and unrelated fetches pending', async () => {
    const a = await makeUser('Quota Owner')
    const b = as(await makeUser('Other Quota Owner'))
    const owner = as(a)
    const { httpsUrl: g } = await owner(connect, google)
    const { httpsUrl: o } = await owner(connect, outlook)
    const { httpsUrl: l } = await owner('calendar.feed', {})
    const other = await b(connect, google)

    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 119), ($2, now(), 19)`,
      [`calendar:${a.userId}`, 'calendar-miss:192.0.2.1'])
    expect((await fetchFeed(l, { legacy: true })).status).toBe(200)
    const denied = await fetchFeed(g, { ip: '192.0.2.2' })
    expect(denied.status).toBe(429)
    expect(denied.headers.get('Retry-After')).toBe('3600')
    expect((await fetchFeed(o, { ip: '192.0.2.3' })).status).toBe(429)
    expect(await owner(status, {})).toEqual(states('link_ready', 'link_ready'))
    expect((await fetchFeed(other.httpsUrl)).status).toBe(200)
    const base = new URL(providerRoute, g)
    expect((await fetchFeed(new URL('malformed.ics', base).href)).status).toBe(404)
    expect((await fetchFeed(new URL('f'.repeat(64) + '.ics', base).href)).status).toBe(429)
    expect((await fetchFeed(g.replace(/\.ics$/, ''), { ip: '192.0.2.4' })).status).toBe(404)
    // A capability cannot cross either route boundary.
    expect((await fetchFeed(l.replace('/api/calendar/', providerRoute), { ip: '192.0.2.4' })).status).toBe(404)
    expect((await fetchFeed(g.replace(providerRoute, '/api/calendar/'), { ip: '192.0.2.4', legacy: true })).status).toBe(404)
    expect(await owner(status, {})).toEqual(states('link_ready', 'link_ready'))
  })

  it('does not mark a failed render/read, or let an in-flight old fetch mark its replacement', async () => {
    const owner = as(await makeUser('In-flight Owner'))
    const { httpsUrl } = await owner(connect, google)
    const original = db.query.bind(db)
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(db, 'query').mockImplementation((sql, params) => sql.includes('FROM sessions s JOIN offerings o')
      ? Promise.reject(new Error(httpsUrl))
      : original(sql, params))
    const error = await fetchFeed(httpsUrl)
    expect(error.status).toBe(500)
    expect((await error.text()).includes(httpsUrl)).toBe(false)
    expect(log).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(log.mock.calls).includes(httpsUrl)).toBe(false)
    expect(await owner(status, {})).toEqual(states('link_ready', 'disconnected'))

    let reached!: () => void
    let resume!: () => void
    const reachedRender = new Promise<void>((done) => { reached = done })
    const holdRender = new Promise<void>((done) => { resume = done })
    vi.mocked(db.query).mockImplementation(async (sql, params) => {
      if (sql.includes('FROM sessions s JOIN offerings o')) {
        reached()
        await holdRender
      }
      return original(sql, params)
    })
    const inFlight = fetchFeed(httpsUrl)
    await reachedRender
    try {
      await owner(disconnect, google)
      expect((await owner(connect, google)).state).toBe('link_ready')
    } finally {
      resume()
    }
    expect((await inFlight).status).toBe(404)
    expect(await owner(status, {})).toEqual(states('link_ready', 'disconnected'))
  })

  it('uses the authenticated owner, validates provider and role gates, and keeps command results out of activity and URL logs', async () => {
    const owner = await makeUser('Bearer Owner')
    const wrong = await makeUser('Other Bearer')
    const unverified = await makeUser('Unverified', { verified: false, onboard: false })
    const unfinished = await makeUser('Unfinished', { onboard: false })
    const issue = async (actor: typeof owner) => (await createSession(db, actor.userId, 'app')).token
    const [a, b, c, d] = await Promise.all([owner, wrong, unverified, unfinished].map(issue))
    vi.stubEnv('LOG_SINK', 'table')
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const warns = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const [name, body] of [[status, {}], [connect, google], [disconnect, google]] as const) {
      expect((await send(name, body)).status).toBe(401)
      expect((await send(name, body, c)).status).toBe(403)
      expect((await send(name, body, d)).status).toBe(403)
      expect((await send(name, body, a, 'https://unrelated.test.invalid')).status).toBe(403)
    }
    expect((await send(connect, { provider: 'apple' }, a)).status).toBe(400)
    expect((await send(connect, { ...google, userId: wrong.userId }, a)).status).toBe(400)
    expect((await send(disconnect, { ...google, userId: owner.userId }, b)).status).toBe(400)
    const issued = await send(connect, google, a)
    expect(issued.status).toBe(200)
    expect(issued.body.data.state).toBe('link_ready')
    const url: string = issued.body.data.httpsUrl
    expect((await send(disconnect, google, b)).status).toBe(200)
    expect((await send(status, {}, b)).body.data).toEqual(states('disconnected', 'disconnected'))
    expect((await send(status, {}, a)).body.data).toEqual(states('link_ready', 'disconnected'))
    expect(request.after).not.toHaveBeenCalled()
    expect((await fetchFeed(url)).status).toBe(200)

    const p = await proxy(new NextRequest(url))
    expect(p.headers.get('x-middleware-request-x-pathname')).toBe('/api/calendar/provider')
    expect(p.headers.get('Referrer-Policy')).toBe('no-referrer')
    vi.spyOn(db, 'query').mockRejectedValueOnce(new Error(url))
    const failed = await send(status, {}, a)
    expect(failed).toEqual({ status: 500, body: { error: { code: 'internal', message: 'Something went wrong. Please try again.' } } })
    expect(errors).toHaveBeenCalledTimes(1)
    for (const spy of [errors, logs, warns]) expect(JSON.stringify(spy.mock.calls).includes(filename(url))).toBe(false)
    await flushActivity()
    expect(await db.query(`SELECT 1 FROM activity_log WHERE name IN ($1, $2, $3)`, [status, connect, disconnect])).toEqual([])
  })

  it('omits the capability path from the actual Next dev request logger', () => {
    const require = createRequire(import.meta.url)
    const { logRequests } = require('next/dist/server/dev/log-requests.js')
    const { logging } = require('../../next.config.js')
    const spy = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    const rawUrl = providerRoute + '0'.repeat(64) + '.ics'
    for (const statusCode of [200, 404, 429, 500]) logRequests({ method: 'GET', url: rawUrl }, { statusCode }, logging, 0, 1)
    expect(spy).not.toHaveBeenCalled()
    logRequests({ method: 'GET', url: '/health-example' }, { statusCode: 200 }, logging, 0, 1)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('enables RLS with no end-user policy and removes both links on soft deletion', async () => {
    const actor = await makeUser('Deleted Owner')
    const owner = as(actor)
    const { httpsUrl: g } = await owner(connect, google)
    const { httpsUrl: o } = await owner(connect, outlook)
    await tx(async (t) => {
      await t.query(`CREATE ROLE provider_feed_test_client NOLOGIN`)
      await t.query(`GRANT SELECT, DELETE ON calendar_provider_feeds TO provider_feed_test_client`)
      await t.query(`SET LOCAL ROLE provider_feed_test_client`)
      expect(await t.query(`SELECT 1 FROM calendar_provider_feeds`)).toEqual([])
      expect(await t.query(`DELETE FROM calendar_provider_feeds RETURNING 1`)).toEqual([])
      await t.query(`RESET ROLE`)
      await t.query(`REVOKE SELECT, DELETE ON calendar_provider_feeds FROM provider_feed_test_client`)
      await t.query(`DROP ROLE provider_feed_test_client`)
    })
    expect(await db.query(`SELECT provider FROM calendar_provider_feeds ORDER BY provider`)).toEqual([google, outlook])
    await owner('account.delete', { confirm: 'DELETE' })
    expect((await fetchFeed(g)).status).toBe(404)
    expect((await fetchFeed(o)).status).toBe(404)
    expect(await db.query(`SELECT 1 FROM calendar_provider_feeds`)).toEqual([])
    await expect(owner(connect, google)).rejects.toMatchObject({ status: 401 })
  })
})
