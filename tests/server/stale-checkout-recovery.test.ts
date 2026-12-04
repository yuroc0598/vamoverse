import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, tx } from '@/server/db'
import { createCheckoutPayment, openCheckout } from '@/server/modules/payments/core'
import { daysFromToday } from '@/lib/time'
import { getProcessor, type CheckoutLookup } from '@/server/modules/payments/processor'
import { recoverStaleCheckouts } from '@/server/modules/payments/settlement'
import { StripeProcessor } from '@/server/modules/payments/stripe'
import { JOBS } from '@/server/jobs'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const y = new Date().getUTCFullYear()
const refused = { code: 'conflict', details: { reason: 'card_checkout_pending' } }
const PAY_TABLES = ['bookings', 'orders', 'payments', 'payment_refunds', 'refunds_due', 'claim_checks', 'notifications', 'processed_events']
const world = async () => JSON.stringify(await Promise.all(PAY_TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))

async function family() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  return { coach, dave, mia: await kid('Mia Kim'), leo: await kid('Leo Kim') }
}

async function openPage(bookingIds: string[], orderId: string | null) {
  const ids: string[] = []
  for (const bookingId of bookingIds) {
    const [b] = await db.query<{ providerId: string; payer: string }>(`SELECT provider_id AS "providerId", booked_by_user_id AS payer FROM bookings WHERE id = $1`, [bookingId])
    ids.push(await tx((t) => createCheckoutPayment(t, { providerId: b.providerId, payerUserId: b.payer, bookingId, purpose: 'booking', amountCents: 4000, orderId })))
  }
  await openCheckout(db, ids[0], {
    description: 'Lesson', successUrl: 'http://127.0.0.1/ok', cancelUrl: 'http://127.0.0.1/no', expiresAt: new Date(Date.now() + 3_600_000),
    ...(ids.length > 1 ? { items: ids.map((paymentId) => ({ paymentId, name: 'Lesson' })) } : {}),
  })
}

async function cardLesson(method: 'venmo' | 'card' = 'venmo') {
  const f = await family()
  const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Private', audience: 'all', capacity: 1, kind: 'private', methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(4) })
  const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia], method })
  const id = booked.booking.id as string
  if (method === 'venmo') await openPage([id], null)
  return { ...f, id }
}

async function cardOrder(method: 'venmo' | 'card' = 'venmo') {
  const f = await family()
  const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5) })
  const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia, f.leo], method, requestId: 'req-stale-order' })
  const ids = booked.bookings.map((b) => b.id)
  const orderId = booked.order!.id as string
  if (method === 'venmo') await openPage(ids, orderId)
  return { ...f, orderId, ids }
}

const rows = (ids: string[]) => db.query<{ status: string; session: string | null; lead: string | null }>(
  `SELECT status, checkout_session_id AS session, checkout_lead_id AS lead FROM payments WHERE booking_id = ANY($1) AND mode = 'checkout' ORDER BY created_at, id`, [ids])
const bookingOf = (id: string) => db.query<{ payment_status: string; sent_at: Date | null }>(`SELECT payment_status, sent_at FROM bookings WHERE id = $1`, [id]).then((r) => r[0])
const age = (hours = 25) => db.query(`UPDATE payments SET created_at = now() - make_interval(hours => $1) WHERE mode = 'checkout'`, [hours])
const lookup = async (result: CheckoutLookup | Error) => {
  const spy = vi.spyOn(await getProcessor(), 'lookupCheckout')
  if (result instanceof Error) spy.mockRejectedValue(result)
  else spy.mockResolvedValue(result)
  return spy
}
const CARD = { id: 'pm_stale_4242', brand: 'visa', last4: '4242' }

describe('a pending hosted card checkout whose expiry notice was missed', () => {
  it('stays fencing the I paid claim while the processor still shows the page open', async () => {
    const { dave, id } = await cardLesson()
    await age()
    const spy = await lookup({ state: 'open' })
    const before = await world()
    expect(await recoverStaleCheckouts(db)).toEqual({ checked: 1, expired: 0, completed: 0, kept: 1, failed: 0 })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(await world()).toBe(before)
    await expect(as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })).rejects.toMatchObject(refused)
  })

  it('stays fencing when the lookup is ambiguous or fails, however old the page is', async () => {
    const { dave, id } = await cardLesson()
    await age(24 * 90)
    const before = await world()
    const spy = await lookup({ state: 'unknown' })
    expect(await recoverStaleCheckouts(db)).toMatchObject({ checked: 1, kept: 1, failed: 0 })
    spy.mockRejectedValue(new Error('processor unreachable'))
    expect(await recoverStaleCheckouts(db)).toMatchObject({ checked: 1, kept: 0, failed: 1 })
    expect(await world()).toBe(before)
    await expect(as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })).rejects.toMatchObject(refused)
  })

  it('does not even ask the processor about a page younger than a day, and clears nothing on age alone', async () => {
    const { dave, id } = await cardLesson()
    await age(23)
    const spy = await lookup({ state: 'expired' })
    expect(await recoverStaleCheckouts(db)).toMatchObject({ checked: 0 })
    expect(spy).not.toHaveBeenCalled()
    await expect(as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })).rejects.toMatchObject(refused)
    await age(24 * 365)
    spy.mockResolvedValue({ state: 'open' })
    await recoverStaleCheckouts(db)
    expect((await rows([id])).map((r) => r.status)).toEqual(['pending'])
  })

  it('is cleared when the processor confirms the page expired, so the claim goes through', async () => {
    const { dave, id } = await cardLesson()
    await age()
    const [page] = await rows([id])
    const spy = await lookup({ state: 'expired' })
    expect(await recoverStaleCheckouts(db)).toEqual({ checked: 1, expired: 1, completed: 0, kept: 0, failed: 0 })
    expect(spy).toHaveBeenCalledWith(page.session, expect.any(String))
    expect((await rows([id])).map((r) => r.status)).toEqual(['canceled'])
    expect(await db.query(`SELECT source FROM processed_events WHERE id LIKE 'recover_checkout:%'`)).toHaveLength(1)
    await as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })
    expect((await bookingOf(id)).sent_at).not.toBeNull()
  })

  it('is settled as paid when the processor shows it succeeded, and then nothing is left to claim', async () => {
    const { dave, id } = await cardLesson('card')
    await age()
    expect((await rows([id])).map((r) => r.status)).toEqual(['pending'])
    await lookup({ state: 'completed', paymentIntentId: 'pi_stale_ok', card: CARD })
    expect(await recoverStaleCheckouts(db)).toMatchObject({ completed: 1, expired: 0, kept: 0 })
    expect((await rows([id])).map((r) => r.status)).toEqual(['succeeded'])
    expect((await db.query<{ payment_intent_id: string }>(`SELECT payment_intent_id FROM payments WHERE booking_id = $1`, [id]))[0].payment_intent_id).toBe('pi_stale_ok')
    expect((await bookingOf(id)).payment_status).toBe('paid')
    await expect(as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
  })

  it('a second run, or a late real webhook for the same page, changes nothing more', async () => {
    const { id } = await cardLesson()
    await age()
    await lookup({ state: 'expired' })
    await recoverStaleCheckouts(db)
    const after = await world()
    expect(await recoverStaleCheckouts(db)).toMatchObject({ checked: 0 })
    expect(await world()).toBe(after)
    const { applyProcessorEvent } = await import('@/server/modules/payments/settlement')
    const [{ id: paymentId }] = await db.query<{ id: string }>(`SELECT id FROM payments WHERE booking_id = $1`, [id])
    await applyProcessorEvent(db, 'evt_real_expired', { type: 'checkout.expired', paymentId }, 'stripe')
    expect((await rows([id])).map((r) => r.status)).toEqual(['canceled'])
  })

  it('a combined order page is recovered as one: expired frees every member, succeeded pays every member', async () => {
    const expired = await cardOrder()
    await age()
    expect((await rows(expired.ids)).map((r) => r.status)).toEqual(['pending', 'pending'])
    expect(new Set((await rows(expired.ids)).map((r) => r.lead)).size).toBe(1)
    await expect(as(expired.dave)('orders.markSent', { orderId: expired.orderId, method: 'venmo' })).rejects.toMatchObject(refused)
    await lookup({ state: 'expired' })
    expect(await recoverStaleCheckouts(db)).toMatchObject({ checked: 1, expired: 1 })
    expect((await rows(expired.ids)).map((r) => r.status)).toEqual(['canceled', 'canceled'])
    await as(expired.dave)('orders.markSent', { orderId: expired.orderId, method: 'venmo' })
    expect((await bookingOf(expired.ids[0])).sent_at).not.toBeNull()
    expect((await bookingOf(expired.ids[1])).sent_at).not.toBeNull()

    await resetDb()
    vi.restoreAllMocks()
    const paid = await cardOrder('card')
    await age()
    await lookup({ state: 'completed', paymentIntentId: 'pi_stale_order', card: CARD })
    expect(await recoverStaleCheckouts(db)).toMatchObject({ checked: 1, completed: 1 })
    expect((await rows(paid.ids)).map((r) => r.status)).toEqual(['succeeded', 'succeeded'])
    expect((await bookingOf(paid.ids[0])).payment_status).toBe('paid')
    expect((await bookingOf(paid.ids[1])).payment_status).toBe('paid')
  })

  it('leaves a pending payment that never got a hosted page alone', async () => {
    const { dave, id } = await cardLesson()
    await age()
    await db.query(`UPDATE payments SET checkout_session_id = NULL, checkout_url = NULL WHERE booking_id = $1`, [id])
    const spy = await lookup({ state: 'expired' })
    expect(await recoverStaleCheckouts(db)).toMatchObject({ checked: 0 })
    expect(spy).not.toHaveBeenCalled()
    await expect(as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })).rejects.toMatchObject(refused)
  })

  it('does not touch off-session charges, card setups or already settled rows', async () => {
    const { id } = await cardLesson()
    await age()
    await db.query(`UPDATE payments SET mode = 'off_session' WHERE booking_id = $1`, [id])
    const spy = await lookup({ state: 'expired' })
    expect(await recoverStaleCheckouts(db)).toMatchObject({ checked: 0 })
    await db.query(`UPDATE payments SET mode = 'checkout', purpose = 'card_setup' WHERE booking_id = $1`, [id])
    expect(await recoverStaleCheckouts(db)).toMatchObject({ checked: 0 })
    await db.query(`UPDATE payments SET purpose = 'booking', status = 'succeeded' WHERE booking_id = $1`, [id])
    expect(await recoverStaleCheckouts(db)).toMatchObject({ checked: 0 })
    expect(spy).not.toHaveBeenCalled()
  })

  it('runs in the hourly job and one failing lookup does not stop the others', async () => {
    const a = await cardLesson()
    await age()
    await lookup(new Error('boom'))
    const result = await JOBS.hourly()
    expect(result.staleCheckouts).toMatchObject({ checked: 1, failed: 1 })
    expect(result).toHaveProperty('pruned')
    expect((await rows([a.id])).map((r) => r.status)).toEqual(['pending'])
  })
})

describe('the Stripe lookup only reports what the session proves', () => {
  const session = (over: Record<string, unknown> = {}) => ({ id: 'cs_1', status: 'open', mode: 'payment', payment_status: 'unpaid', payment_intent: null, metadata: { payment_id: 'pay_1' }, ...over })
  const goodIntent = { id: 'pi_1', status: 'succeeded', payment_method: 'pm_1', metadata: { payment_id: 'pay_1' } }
  function stripeWith(retrieve: () => Promise<unknown>, intent: Record<string, unknown> = goodIntent) {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake')
    const processor = new StripeProcessor()
    vi.unstubAllEnvs()
    Object.assign(processor, { stripe: {
      checkout: { sessions: { retrieve } },
      paymentIntents: { retrieve: async () => intent },
      paymentMethods: { retrieve: async () => ({ id: 'pm_1', card: { brand: 'visa', last4: '4242' } }) },
    } })
    return processor
  }
  const run = (s: unknown, intent?: Record<string, unknown>, paymentId = 'pay_1') => stripeWith(async () => s, intent).lookupCheckout('cs_1', paymentId)
  const paid = () => session({ status: 'complete', payment_status: 'paid', payment_intent: 'pi_1' })

  it('open stays open; an unpaid completed page (delayed method) stays open', async () => {
    expect(await run(session())).toEqual({ state: 'open' })
    expect(await run(session({ status: 'complete', payment_status: 'unpaid' }))).toEqual({ state: 'open' })
  })
  it('expired counts only when the page explicitly says unpaid', async () => {
    expect(await run(session({ status: 'expired' }))).toEqual({ state: 'expired' })
    for (const payment_status of ['paid', 'no_payment_required', undefined, null, 'weird']) {
      expect(await run(session({ status: 'expired', payment_status }))).toEqual({ state: 'unknown' })
    }
  })
  it('a paid page counts as completed only with a matching succeeded payment intent', async () => {
    expect(await run(paid())).toEqual({ state: 'completed', paymentIntentId: 'pi_1', card: { id: 'pm_1', brand: 'visa', last4: '4242' } })
    expect(await run(paid(), { ...goodIntent, status: 'processing' })).toEqual({ state: 'unknown' })
    expect(await run(paid(), { ...goodIntent, status: 'requires_capture' })).toEqual({ state: 'unknown' })
    expect(await run(paid(), { ...goodIntent, id: 'pi_other' })).toEqual({ state: 'unknown' })
    expect(await run(paid(), { ...goodIntent, metadata: { payment_id: 'pay_other' } })).toEqual({ state: 'unknown' })
    expect(await run(paid(), { ...goodIntent, metadata: {} })).toEqual({ state: 'unknown' })
    expect(await run(session({ status: 'complete', payment_status: 'paid' }))).toEqual({ state: 'unknown' })
    expect(await run(session({ status: 'complete', payment_status: 'no_payment_required', payment_intent: 'pi_1' }))).toEqual({ state: 'unknown' })
    expect(await run({ ...paid(), payment_intent: { id: 'pi_1' } })).toMatchObject({ state: 'completed', paymentIntentId: 'pi_1' })
  })
  it('only a payment-mode page counts: a setup page, or one with no mode, is unknown in every status', async () => {
    for (const mode of ['setup', 'subscription', undefined, null]) {
      for (const status of ['open', 'expired', 'complete']) {
        expect(await run(session({ mode, status, payment_status: status === 'complete' ? 'paid' : 'unpaid', payment_intent: 'pi_1', setup_intent: 'seti_1' }))).toEqual({ state: 'unknown' })
      }
    }
  })
  it('a page that is not the one asked about, an unknown status, or a failed lookup is unknown', async () => {
    expect(await run(session({ status: 'expired', metadata: { payment_id: 'pay_other' } }))).toEqual({ state: 'unknown' })
    expect(await run(session({ status: 'expired', metadata: {} }))).toEqual({ state: 'unknown' })
    expect(await run(session({ status: 'expired', metadata: null }))).toEqual({ state: 'unknown' })
    expect(await run(session({ status: 'expired', id: 'cs_other' }))).toEqual({ state: 'unknown' })
    expect(await run(session({ status: 'weird' }))).toEqual({ state: 'unknown' })
    expect(await run(session({ status: undefined }))).toEqual({ state: 'unknown' })
    expect(await stripeWith(async () => { throw new Error('network') }).lookupCheckout('cs_1', 'pay_1')).toEqual({ state: 'unknown' })
    expect(await stripeWith(async () => paid(), undefined).lookupCheckout('cs_1', 'pay_1')).toMatchObject({ state: 'completed' })
    const failing = stripeWith(async () => paid())
    Object.assign((failing as unknown as { stripe: { paymentIntents: unknown } }).stripe, { paymentIntents: { retrieve: async () => { throw new Error('network') } } })
    expect(await failing.lookupCheckout('cs_1', 'pay_1')).toEqual({ state: 'unknown' })
  })
})
