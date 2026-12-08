import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { daysFromToday, zonedToUtc } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { openAvailability } from '@/server/modules/availability/open'

type Read = Awaited<ReturnType<typeof openAvailability>>

const request = vi.hoisted(() => ({ headers: new Headers(), tasks: [] as (() => unknown)[] }))
vi.mock('next/headers', () => ({ headers: async () => request.headers, cookies: async () => ({ get: () => undefined, getAll: () => [] }) }))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: (fn: () => unknown) => { request.tasks.push(fn) } }))
const { POST: command } = await import('@/app/api/commands/[name]/route')

beforeEach(async () => { request.tasks = []; await resetDb() })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const LA = 'America/Los_Angeles'
const D = daysFromToday(3)
const at = (time: string) => zonedToUtc(D, time, LA).toISOString()

async function post(name: string, token: string | null, body: object = {}) {
  const all: Record<string, string> = { host: 'localhost:3000', 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }
  request.headers = new Headers(all)
  const res = await command(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers: all, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  return { status: res.status, body: (await res.json()) as { data?: Read & Record<string, unknown>; error?: { code: string; message: string; details?: Record<string, unknown> } } }
}

async function world() {
  const c = await makeProvider('Coach Alex', { coaching: true, hitting: false })
  await connectPayouts(c)
  await verifySafety(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-tennis' })
  await db.query(`UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, timezone = $2, gap_minutes = 0 WHERE id = $1`, [c.providerId, LA])
  await as(c)('courts.save', { name: 'Acorn Park' })
  const r = await as(c)('availability.days', { from: D, to: D })
  await as(c)('availability.add', { date: D, startsAt: at('09:00'), endsAt: at('13:00'), recurrence: 'once', court: { mode: 'default' }, revision: r.revision } as never)
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [c.providerId]))[0].slug
  const session = async (name: string) => { const u = await makeUser(name); return { user: u, token: (await createSession(db, u.userId, 'app')).token } }
  return { c, slug, session, coachToken: (await createSession(db, c.userId, 'app')).token }
}

describe('Book through the real command route', () => {
  it('a guest can read open times, a bearer session books one, the route pumps delivery after Verify-style mutations, and the booking is manageable', async () => {
    const { slug, session } = await world()
    const guest = await post('availability.open', null, { slug, from: D, days: 1 })
    expect(guest.status).toBe(200)
    const maya = await session('Maya')
    const token = guest.body.data!.days[0].slots.find((s) => s.startsAt === at('10:00'))!.slotToken
    const booked = await post('bookings.bookTime', maya.token, { slotToken: token, method: 'venmo' })
    expect(booked.status).toBe(200)
    expect(booked.body.data).toMatchObject({ booking: { status: 'confirmed' }, manageUrl: expect.stringContaining('/b/') })
    expect(request.tasks.length).toBeGreaterThan(0)
    expect((await post('bookings.bookTime', null, { slotToken: token })).status).toBe(401)
    const lost = await post('bookings.bookTime', (await session('Sam')).token, { slotToken: token, method: 'venmo' })
    expect(lost.status).toBe(409)
    expect(lost.body.error?.details).toMatchObject({ reason: 'time_unavailable' })
  })
})

describe('the route rate limit covers the Book commands', () => {
  it('availability.open and bookings.bookTime answer 429 once the per-client command bucket is full', async () => {
    const { slug, session } = await world()
    const maya = await session('Maya')
    const guestKey = 'cmd:203.0.113.9'
    const post2 = async (name: string, token: string | null, body: object) => {
      const all: Record<string, string> = { host: 'localhost:3000', 'content-type': 'application/json', 'x-real-ip': '203.0.113.9', ...(token ? { authorization: `Bearer ${token}` } : {}) }
      request.headers = new Headers(all)
      const res = await command(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers: all, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
      return res.status
    }
    expect(await post2('availability.open', null, { slug, from: D, days: 1 })).toBe(200)
    await db.query(`UPDATE rate_limits SET count = 240 WHERE key = $1`, [guestKey])
    expect(await post2('availability.open', null, { slug, from: D, days: 1 })).toBe(429)
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 240) ON CONFLICT (key) DO UPDATE SET count = 240`, [`cmd:${maya.user.userId}`])
    expect(await post2('bookings.bookTime', maya.token, { slotToken: 'x'.repeat(40), method: 'venmo' })).toBe(429)
  })
})

const dir = process.env.RECORD_DIR
describe.runIf(Boolean(dir))('record availability.open and bookings.bookTime fixtures from the real route', () => {
  it('writes the envelopes', async () => {
    mkdirSync(dir!, { recursive: true })
    const write = (name: string, who: string, suffix: string, r: { body: unknown }) => writeFileSync(join(dir!, `${name}.${who}${suffix}.json`), `${JSON.stringify(r.body, null, 2)}\n`)
    const fire = async (name: string, who: string, suffix: string, token: string | null, body: object) => { const r = await post(name, token, body); write(name, who, suffix, r); return r }
    const { c, slug, session, coachToken } = await world()
    const maya = await session('Maya')
    const sam = await session('Sam')
    const dave = await session('Dave Kim')
    const kid = await as(dave.user)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 9}-03-01`, guardianConsent: true, level: { tier: 'red_ball' } } as never) as { id: string }
    const open = await fire('availability.open', 'guest', '', null, { slug, from: D, days: 3 })
    await fire('availability.open', 'player', '', maya.token, { slug, from: D, days: 3 })
    await fire('availability.open', 'parent', '.child', dave.token, { slug, from: D, days: 3, forPlayerId: kid.id })
    await fire('availability.open', 'coach', '.own-profile', coachToken, { slug, from: D, days: 3 })
    await fire('availability.open', 'guest', '.error-not-found', null, { slug: 'no-such-coach', from: D, days: 3 })
    await fire('availability.open', 'player', '.error-forbidden', maya.token, { slug, from: D, days: 3, forPlayerId: kid.id })
    await db.query(`UPDATE providers SET rate_private_cents = NULL WHERE id = $1`, [c.providerId])
    await fire('availability.open', 'player', '.unavailable', maya.token, { slug, from: D, days: 3 })
    await db.query(`UPDATE providers SET rate_private_cents = 9000 WHERE id = $1`, [c.providerId])
    const slots = open.body.data!.days[0].slots
    const tokenAt = (time: string) => slots.find((s) => s.startsAt === at(time))!.slotToken
    await fire('bookings.bookTime', 'guest', '.error-unauthorized', null, { slotToken: tokenAt('09:00') })
    await fire('bookings.bookTime', 'player', '', maya.token, { slotToken: tokenAt('10:00'), method: 'venmo' })
    await fire('bookings.bookTime', 'player', '.card', maya.token, { slotToken: tokenAt('11:00'), method: 'card' })
    await fire('bookings.bookTime', 'parent', '.child', dave.token, { slotToken: tokenAt('12:00'), method: 'venmo', playerId: kid.id })
    await fire('bookings.bookTime', 'player', '.error-time-unavailable', sam.token, { slotToken: tokenAt('10:00'), method: 'venmo' })
    await fire('bookings.bookTime', 'player', '.error-invalid-token', sam.token, { slotToken: 'not-a-real-token-but-long-enough', method: 'venmo' })
  })
})
