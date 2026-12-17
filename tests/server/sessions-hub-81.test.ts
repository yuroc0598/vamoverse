import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { applyProcessorEvent } from '@/server/modules/payments/settlement'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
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
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
}

const listHtml = (userId: string, filter?: string) =>
  login(userId).then(async () => renderToStaticMarkup((await (SessionsPage as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve(filter ? { filter } : {}) })) as unknown as ReactElement))

const detailHtml = (userId: string, params: Record<string, string>) =>
  login(userId).then(async () => renderToStaticMarkup((await (SessionDetailPage as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve(params) })) as unknown as ReactElement))

async function paidCoach() {
  const coach = await makeProvider('Alex Rivera', { hitting: true })
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  return coach
}

describe('sessions hub on sessions.offered (build 81)', () => {
  it('1:1 rows name the counterpart with that booking’s amount; unbooked rows name the title', async () => {
    const coach = await paidCoach()
    const { sessionIds } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 4, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session', repeatWeekdays: [2, 4] })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sessionIds[0] })
    const page = await listHtml((coach as unknown as { userId: string }).userId)
    expect(page).toContain('Maya Chen')
    expect(page).toContain('>$50<')
    expect(page).toContain('Hitting')
    expect(page).toContain(`/sessions/detail?side=offer&amp;session=${sessionIds[0]}`)
    expect(page).toContain(`/sessions/detail?side=offer&amp;session=${sessionIds[1]}`)
  })

  it('two dates badge income on one date only', async () => {
    const coach = await paidCoach()
    const { sessionIds } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 4, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session', repeatWeekdays: [2, 4] })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sessionIds[0] })
    const page = await listHtml((coach as unknown as { userId: string }).userId)
    expect(page.match(/>\$[\d,]+</g)).toHaveLength(1)
  })

  it('group rows label the ledger session total; partial refunds net out', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['card', 'venmo'], cardTiming: 'at_booking' })
    const maya = await makeUser('Maya Chen')
    const leo = await makeUser('Leo Park')
    const a = await as(maya)('bookings.create', { sessionId: sid, method: 'card' })
    await payCheckout(a.checkoutUrl)
    const b = await as(leo)('bookings.create', { sessionId: sid, method: 'venmo' })
    await db.query(`UPDATE bookings SET price_cents = 4000, balance_due_cents = 4000 WHERE id = $1`, [b.booking.id])
    const [pay] = await db.query<{ id: string; intent: string }>(`SELECT id, payment_intent_id AS intent FROM payments WHERE booking_id = $1`, [a.booking.id])
    await applyProcessorEvent(db, 'evt_refund_1', { type: 'payment.refunded', paymentIntentId: pay.intent, refundedCents: 2000 }, 'dev')
    const page = await listHtml((coach as unknown as { userId: string }).userId)
    expect(page).toContain('>$80 total<')
    expect(page).not.toContain('Maya Chen')
    const offer = await detailHtml((coach as unknown as { userId: string }).userId, { side: 'offer', session: sid, filter: 'all' })
    expect(offer).toContain('Clinic · ')
    expect(offer).toContain('$80')
  })

  it('one-member groups stay group rows (no single-person misattribution)', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sid })
    const page = await listHtml((coach as unknown as { userId: string }).userId)
    expect(page).toContain('>$60 total<')
    const offer = await detailHtml((coach as unknown as { userId: string }).userId, { side: 'offer', session: sid, filter: 'all' })
    expect(offer).toContain('Clinic · ')
    expect(offer).toContain('$60')
  })

  it('player list shows one row per booking with no trail', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: sid }) as unknown as { booking: { id: string } }
    const page = await listHtml((maya as unknown as { userId: string }).userId)
    expect(page).toContain('I play')
    expect(page).toContain('Alex Rivera')
    expect(page).not.toContain('>$')
    expect(page).toContain(`booking=${booking.id}`)
  })

  it('empty filtered scopes show Nothing yet instead of blank', async () => {
    const coach = await paidCoach()
    const uid = (coach as unknown as { userId: string }).userId
    const offer = await listHtml(uid, 'offer')
    expect(offer).toContain('Nothing yet.')
    const play = await listHtml(uid, 'play')
    expect(play).toContain('Nothing yet.')
    const all = await listHtml(uid)
    expect(all).toContain('Nothing yet.')
  })

  it('a populated scope never shows Nothing yet', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sid })
    const offer = await listHtml((coach as unknown as { userId: string }).userId, 'offer')
    expect(offer).not.toContain('Nothing yet.')
  })

  it('filter narrows sections and detail back restores the filter', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sid })
    const uid = (coach as unknown as { userId: string }).userId
    const offer = await listHtml(uid, 'offer')
    expect(offer).toContain('aria-label="CURRENT"')
    expect(offer).not.toContain('aria-label="I PLAY"')
    const detail = await detailHtml(uid, { side: 'offer', session: sid, filter: 'offer' })
    expect(detail).toContain('/sessions?filter=offer')
  })

  it('offer detail shows Date, Time, Location and You earn/earned; play detail shows You pay/paid', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: sid }) as unknown as { booking: { id: string } }
    const offer = await detailHtml((coach as unknown as { userId: string }).userId, { side: 'offer', session: sid, filter: 'all' })
    expect(offer).toContain('Session details')
    expect(offer).toContain('Maya Chen')
    expect(offer).not.toContain('Hitting · ')
    expect(offer).toContain('You earn')
    expect(offer).toContain('$50')
    const play = await detailHtml((maya as unknown as { userId: string }).userId, { side: 'play', session: sid, booking: booking.id, filter: 'all' })
    expect(play).toContain('You pay')
    expect(play).toContain('$50')
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1`, [sid])
    const pastOffer = await detailHtml((coach as unknown as { userId: string }).userId, { side: 'offer', session: sid, filter: 'all' })
    expect(pastOffer).toContain('You earned')
    const pastPlay = await detailHtml((maya as unknown as { userId: string }).userId, { side: 'play', session: sid, booking: booking.id, filter: 'all' })
    expect(pastPlay).toContain('You paid')
  })
})
