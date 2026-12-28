import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db, resetDb } from '../helpers/db'
import { seed } from '../helpers/seed'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { createBooking, updatePayMethods } from '@/api/sdk.gen'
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
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/sessions',
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: SessionsPage } = await import('@/app/(app)/sessions/page')
const { default: SessionDetailPage } = await import('@/app/(app)/sessions/detail/page')

beforeEach(resetDb)

async function login(userId: string) {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
}

const listHtml = (userId: string) =>
  login(userId).then(async () => renderToStaticMarkup((await (SessionsPage as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve({}) })) as unknown as ReactElement))

const detailHtml = (userId: string, params: Record<string, string>) =>
  login(userId).then(async () => renderToStaticMarkup((await (SessionDetailPage as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve(params) })) as unknown as ReactElement))

// Past-only page: fixtures must end in the past or neither scope returns them.
const toPast = (ids: string[]) =>
  db.query(`UPDATE sessions SET starts_at = now() - interval '2 days' - (starts_at - min_at), ends_at = now() - interval '2 days' - (starts_at - min_at) + (ends_at - starts_at) FROM (SELECT min(starts_at) AS min_at FROM sessions WHERE id = ANY($1)) m WHERE id = ANY($1)`, [ids])

async function paidCoach() {
  const coach = await makeProvider('Alex Rivera', { hitting: true })
  await connectPayouts(coach)
  await as(coach)(updatePayMethods, { body: { venmoHandle: 'alex-tennis' } })
  return coach
}

describe('past sessions on sessions.offered (build 83 D)', () => {
  it('1:1 rows name the counterpart with an income badge; unbooked rows name the title', async () => {
    const coach = await paidCoach()
    const { sessionIds } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 4, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session', repeatWeekdays: [2, 4] })
    const maya = await makeUser('Maya Chen')
    await as(maya)(createBooking, { body: { sessionId: sessionIds[0] } })
    await toPast(sessionIds)
    const page = await listHtml((coach as unknown as { userId: string }).userId)
    expect(page).toContain('Past Sessions')
    expect(page).toContain('Paid hitting with Maya')
    expect(page).toContain('aria-label="Pending payment · Income"')
    expect(page).not.toMatch(/>\$[\d,]+</)
    expect(page).toContain('Hitting')
    expect(page).toContain(`/sessions/detail?side=offer&amp;session=${sessionIds[0]}`)
    expect(page).toContain(`/sessions/detail?side=offer&amp;session=${sessionIds[1]}`)
  })

  it('two dates badge income on one date only', async () => {
    const coach = await paidCoach()
    const { sessionIds } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 4, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session', repeatWeekdays: [2, 4] })
    const maya = await makeUser('Maya Chen')
    await as(maya)(createBooking, { body: { sessionId: sessionIds[0] } })
    await toPast(sessionIds)
    const page = await listHtml((coach as unknown as { userId: string }).userId)
    expect(page.match(/aria-label="Pending payment · Income"/g)).toHaveLength(1)
  })

  it('group rows name the title; amounts live one tap deeper on detail', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['card', 'venmo'], cardTiming: 'at_booking' })
    const maya = await makeUser('Maya Chen')
    const leo = await makeUser('Leo Park')
    const a = await as(maya)(createBooking, { body: { sessionId: sid, method: 'card' } })
    await payCheckout(a.checkoutUrl)
    const b = await as(leo)(createBooking, { body: { sessionId: sid, method: 'venmo' } })
    await db.query(`UPDATE bookings SET price_cents = 4000, balance_due_cents = 4000 WHERE id = $1`, [b.booking.id])
    const [pay] = await db.query<{ id: string; intent: string }>(`SELECT id, payment_intent_id AS intent FROM payments WHERE booking_id = $1`, [a.booking.id])
    await seed('settle', { id: 'evt_refund_1', event: { type: 'payment.refunded', paymentIntentId: pay.intent, refundedCents: 2000 } })
    await toPast([sid])
    const page = await listHtml((coach as unknown as { userId: string }).userId)
    expect(page).toContain('Clinic')
    expect(page).not.toContain('Maya Chen')
    expect(page).not.toMatch(/>\$[\d,]+</)
    const offer = await detailHtml((coach as unknown as { userId: string }).userId, { side: 'offer', session: sid })
    expect(offer).toContain('Clinic')
    expect(offer).toContain('Received')
    expect(offer).toContain('$40')
    expect(offer).toContain('Per player')
    expect(offer).toContain('$60')
  })

  it('one-member groups stay group rows (no single-person misattribution)', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    await as(maya)(createBooking, { body: { sessionId: sid } })
    await toPast([sid])
    const page = await listHtml((coach as unknown as { userId: string }).userId)
    expect(page).toContain('Clinic')
    expect(page).toContain('aria-label="Pending payment · Income"')
    const offer = await detailHtml((coach as unknown as { userId: string }).userId, { side: 'offer', session: sid })
    expect(offer).toContain('Clinic')
    expect(offer).toContain('$60')
  })

  it('player list shows one row per booking with an expense badge and no amount text', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)(createBooking, { body: { sessionId: sid } }) as unknown as { booking: { id: string } }
    await toPast([sid])
    const page = await listHtml((maya as unknown as { userId: string }).userId)
    expect(page).toContain('Past Sessions')
    expect(page).toContain('Maya · Alex')
    expect(page).toContain('aria-label="Pending payment · Expense"')
    expect(page).not.toMatch(/>\$[\d,]+</)
    expect(page).toContain(`booking=${booking.id}`)
  })

  it('empty history shows Nothing yet instead of blank', async () => {
    const coach = await paidCoach()
    const uid = (coach as unknown as { userId: string }).userId
    const page = await listHtml(uid)
    expect(page).toContain('Your lessons and events will appear here after they end.')
  })

  it('a populated history never shows Nothing yet', async () => {
    const coach = await paidCoach()
    const { sessionIds } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    await as(maya)(createBooking, { body: { sessionId: sessionIds[0] } })
    await toPast(sessionIds)
    const page = await listHtml((coach as unknown as { userId: string }).userId)
    expect(page).not.toContain('Nothing yet.')
  })

  it('rows link to detail without a scope filter; detail back returns to the history', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    await as(maya)(createBooking, { body: { sessionId: sid } })
    await toPast([sid])
    const uid = (coach as unknown as { userId: string }).userId
    const page = await listHtml(uid)
    expect(page).toContain('All types')
    expect(page).not.toContain('aria-label="CURRENT"')
    expect(page).not.toContain('aria-label="I PLAY"')
    const detail = await detailHtml(uid, { side: 'offer', session: sid })
    expect(detail).toContain('/sessions"')
  })

  it('offer detail shows Date, Time, Location and You earn/earned; play detail shows You pay/paid', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)(createBooking, { body: { sessionId: sid } }) as unknown as { booking: { id: string } }
    const offer = await detailHtml((coach as unknown as { userId: string }).userId, { side: 'offer', session: sid })
    expect(offer).toContain('Session details')
    expect(offer).toContain('Maya Chen')
    expect(offer).not.toContain('Hitting · ')
    expect(offer).toContain('You earn')
    expect(offer).toContain('$50')
    const play = await detailHtml((maya as unknown as { userId: string }).userId, { side: 'play', session: sid, booking: booking.id })
    expect(play).toContain('You pay')
    expect(play).toContain('$50')
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1`, [sid])
    const pastOffer = await detailHtml((coach as unknown as { userId: string }).userId, { side: 'offer', session: sid })
    expect(pastOffer).toContain('Payment')
    const pastPlay = await detailHtml((maya as unknown as { userId: string }).userId, { side: 'play', session: sid, booking: booking.id })
    expect(pastPlay).toContain('Price')
  })
})
