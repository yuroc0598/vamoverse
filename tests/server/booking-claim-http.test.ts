import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { createCheckoutPayment } from '@/server/modules/payments/core'
import { db, tx } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { ERROR_REASONS } from '@/lib/format'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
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

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const TABLES = ['bookings', 'event_registrations', 'orders', 'payments', 'payment_refunds', 'outside_receipts', 'refunds_due', 'claim_checks', 'notifications']
const world = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))

async function family() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  return { coach, dave, mia: await kid('Mia Kim'), leo: await kid('Leo Kim') }
}

const http = async (name: string, body: unknown, userId: string) => {
  const s = await createSession(db, userId, 'web')
  const headers = new Headers({ host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json', cookie: `${webCookieName()}=${s.token}` })
  request.headers = headers
  const res = await POST(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  return { status: res.status, json: (await res.json()) as { error?: { code?: string; message?: string; details?: { reason?: string } }; code?: string; message?: string; details?: { reason?: string } } }
}
const errorOf = (r: Awaited<ReturnType<typeof http>>) => r.json.error ?? r.json

describe('the card-checkout-pending refusal over the real command route', () => {
  it('bookings.markSent on a standalone booking with a pending card checkout is HTTP 409 conflict with details.reason card_checkout_pending and changes nothing', async () => {
    const f = await family()
    const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Private', audience: 'all', capacity: 1, kind: 'private', methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(4) })
    const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia], method: 'venmo' })
    await tx((t) => createCheckoutPayment(t, { providerId: (booked.booking as { providerId: string }).providerId, payerUserId: f.dave.userId, bookingId: booked.booking.id, purpose: 'booking', amountCents: 9000 }))
    const before = await world()
    const res = await http('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' }, f.dave.userId)
    expect(res.status).toBe(409)
    expect(errorOf(res)).toMatchObject({ code: 'conflict', details: { reason: 'card_checkout_pending' } })
    expect(errorOf(res).message).toBe(ERROR_REASONS.card_checkout_pending)
    expect(await world()).toBe(before)
  })

  it('orders.markSent on a lesson order where one member has a pending card checkout is HTTP 409 conflict with the same reason and no member is claimed', async () => {
    const f = await family()
    const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(4) })
    const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia, f.leo], method: 'venmo', requestId: 'req-http-order' })
    const orderId = booked.order!.id as string
    const second = booked.bookings[1]
    await tx((t) => createCheckoutPayment(t, { providerId: second.providerId, payerUserId: f.dave.userId, bookingId: second.id, orderId, purpose: 'booking', amountCents: 4000 }))
    const before = await world()
    const res = await http('orders.markSent', { orderId, method: 'venmo' }, f.dave.userId)
    expect(res.status).toBe(409)
    expect(errorOf(res)).toMatchObject({ code: 'conflict', details: { reason: 'card_checkout_pending' } })
    expect(await world()).toBe(before)
    const single = await http('bookings.markSent', { bookingId: booked.bookings[0].id, method: 'venmo' }, f.dave.userId)
    expect(single.status).toBe(409)
    expect(errorOf(single)).toMatchObject({ details: { reason: 'card_checkout_pending' } })
    expect(await world()).toBe(before)
  })

  it('without a pending card checkout the same commands succeed over HTTP (200) and write the claim', async () => {
    const f = await family()
    const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Private', audience: 'all', capacity: 1, kind: 'private', methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(4) })
    const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia], method: 'venmo' })
    const res = await http('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' }, f.dave.userId)
    expect(res.status).toBe(200)
    expect((await db.query<{ sent_at: Date | null }>(`SELECT sent_at FROM bookings WHERE id = $1`, [booked.booking.id]))[0].sent_at).not.toBeNull()
  })
})
