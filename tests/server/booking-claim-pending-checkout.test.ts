import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, tx } from '@/server/db'
import { getProcessor } from '@/server/modules/payments/processor'
import { createOrder } from '@/server/modules/payments/orders'
import { closeCheckouts, createCheckoutPayment } from '@/server/modules/payments/core'
import { refuseWhileCheckoutPending } from '@/server/modules/bookings/pending-checkout'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const TABLES = ['bookings', 'event_registrations', 'orders', 'payments', 'payment_refunds', 'outside_receipts', 'refunds_due', 'claim_checks', 'notifications', 'package_purchases']

const world = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))

async function family() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [mia, leo] = [await kid('Mia Kim'), await kid('Leo Kim')]
  return { coach, dave, mia, leo }
}

async function lessonOrder(method: 'venmo' | 'card' = 'venmo') {
  const f = await family()
  const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5) })
  const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia, f.leo], method, requestId: `req-claim-${method}` })
  return { ...f, sessionId, orderId: booked.order!.id, ids: booked.bookings.map((b) => b.id), booked }
}

async function campOrder() {
  const f = await family()
  const made = await as(f.coach)('events.create', {
    title: 'Winter Junior Camp', audience: 'juniors', methods: ['card', 'venmo'], capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
  } as never)
  await as(f.coach)('events.publish', { eventId: made.event.id })
  const optionId = (await as(f.coach)('events.get', { eventId: made.event.id })).options[0].id
  const signed = await as(f.dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-camp-claim', entries: [{ playerId: f.mia, optionId }, { playerId: f.leo, optionId }] })
  return { ...f, orderId: signed.order!.id, ids: signed.registrations.map((r) => r.id) }
}



const refused = { code: 'conflict', details: { reason: 'card_checkout_pending' } }

type Purpose = 'booking' | 'late_cancel_fee' | 'no_show_fee' | 'card_setup'
async function seedPending(bookingId: string, opts: { purpose?: Purpose; amountCents?: number; orderId?: string | null; status?: string; mode?: string; session?: string | null; lead?: string | null } = {}) {
  const [b] = await db.query<{ providerId: string; payer: string }>(`SELECT provider_id AS "providerId", booked_by_user_id AS payer FROM bookings WHERE id = $1`, [bookingId])
  const purpose = opts.purpose ?? 'booking'
  const id = await tx((t) => createCheckoutPayment(t, { providerId: b.providerId, payerUserId: b.payer, bookingId, purpose, amountCents: opts.amountCents ?? (purpose === 'card_setup' ? 0 : 4000), orderId: opts.orderId ?? null }))
  await db.query(`UPDATE payments SET status = $2, mode = $3, checkout_session_id = $4, checkout_lead_id = $5 WHERE id = $1`, [id, opts.status ?? 'pending', opts.mode ?? 'checkout', opts.session ?? null, opts.lead ?? null])
  return id
}
const claimOf = async (id: string) => (await db.query<{ sent_at: Date | null; sent_method: string | null }>(`SELECT sent_at, sent_method FROM bookings WHERE id = $1`, [id]))[0]
const payRows = async (ids: string[]) => (await db.query<{ status: string }>(`SELECT status FROM payments WHERE booking_id = ANY($1) ORDER BY created_at, id`, [ids])).map((r) => r.status)

async function standalone() {
  const f = await family()
  const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Private', audience: 'all', capacity: 1, kind: 'private', methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(4) })
  const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia], method: 'venmo' })
  return { ...f, id: booked.booking.id as string }
}

describe('F1: I paid is refused while a known pending charge-capable checkout exists (booking domain only)', () => {
  it('refuses a standalone booking at any amount (a price change cannot hide it) for each of the three charge purposes, writing and expiring nothing', async () => {
    for (const purpose of ['booking', 'late_cancel_fee', 'no_show_fee'] as const) {
      await resetDb()
      const { dave, id } = await standalone()
      const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
      await seedPending(id, { purpose, amountCents: 1234, session: `cs_${purpose}` })
      const before = await world()
      await expect(as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })).rejects.toMatchObject(refused)
      expect(await world()).toBe(before)
      expect(expire).not.toHaveBeenCalled()
      expire.mockRestore()
    }
  })
  it('a card-setup-only pending session does not block I paid', async () => {
    const { dave, id } = await standalone()
    await seedPending(id, { purpose: 'card_setup', session: 'cs_setup' })
    await as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })
    expect((await claimOf(id)).sent_at).not.toBeNull()
  })
  it('an off-session pending payment does not block I paid (scheduled saved-card charges are outside this slice)', async () => {
    const { dave, id } = await standalone()
    await seedPending(id, { mode: 'off_session' })
    await as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })
    expect((await claimOf(id)).sent_at).not.toBeNull()
  })
  it('a standalone locally canceled row with no pending lead or sibling is NOT blocked (not proven unpayable, not covered by this fence)', async () => {
    const { dave, id } = await standalone()
    await seedPending(id, { status: 'canceled', session: 'cs_canceled' })
    await as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })
    expect((await claimOf(id)).sent_at).not.toBeNull()
  })
  it('an existing claim returns unchanged: the early return keeps its place before the new check', async () => {
    const { dave, id } = await standalone()
    await as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })
    const first = await claimOf(id)
    await seedPending(id, { session: 'cs_late' })
    await as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })
    expect(await claimOf(id)).toEqual(first)
  })
  it('nothing_owed keeps its place before the new check', async () => {
    const { coach, dave, id } = await standalone()
    await as(coach)('bookings.markPaid', { bookingId: id, method: 'venmo' })
    await seedPending(id, { session: 'cs_after_paid' })
    await expect(as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
  })
  it('with no pending checkout the claim is written as before', async () => {
    const { dave, id } = await standalone()
    await as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' })
    expect((await claimOf(id)).sent_at).not.toBeNull()
  })
})

describe('F1: order scope follows the existing order-wide sweep', () => {
  it('a pending shared checkout led by A refuses B’s individual claim even though B’s own row is canceled, and the whole-order claim, writing and expiring nothing', async () => {
    const { dave, orderId, ids } = await lessonOrder()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    const lead = await seedPending(ids[0], { orderId, session: 'cs_shared' })
    await db.query(`UPDATE payments SET checkout_lead_id = id WHERE id = $1`, [lead])
    await seedPending(ids[1], { orderId, status: 'canceled', lead })
    const before = await world()
    await expect(as(dave)('bookings.markSent', { bookingId: ids[1], method: 'venmo' })).rejects.toMatchObject(refused)
    await expect(as(dave)('bookings.markSent', { bookingId: ids[0], method: 'venmo' })).rejects.toMatchObject(refused)
    await expect(as(dave)('orders.markSent', { orderId, method: 'venmo' })).rejects.toMatchObject(refused)
    expect(await world()).toBe(before)
    expect(expire).not.toHaveBeenCalled()
    expect(await payRows(ids)).toEqual(['pending', 'canceled'])
    expire.mockRestore()
  })
  it('a pending sibling alone (the target has no payment row) refuses the individual claim, and the sibling stays pending and unexpired', async () => {
    const { dave, orderId, ids } = await lessonOrder()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    await seedPending(ids[1], { orderId, session: 'cs_sibling' })
    const before = await world()
    await expect(as(dave)('bookings.markSent', { bookingId: ids[0], method: 'venmo' })).rejects.toMatchObject(refused)
    expect(await world()).toBe(before)
    expect(expire).not.toHaveBeenCalled()
    expire.mockRestore()
  })
  it('control: a card-setup-only pending sibling does not refuse, and the existing order-wide sweep still cancels it and expires its session', async () => {
    const { dave, orderId, ids } = await lessonOrder()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    await seedPending(ids[1], { orderId, purpose: 'card_setup', session: 'cs_sibling_setup' })
    await as(dave)('bookings.markSent', { bookingId: ids[0], method: 'venmo' })
    expect((await claimOf(ids[0])).sent_at).not.toBeNull()
    expect(await payRows(ids)).toEqual(['canceled'])
    expect(expire).toHaveBeenCalledWith('cs_sibling_setup')
    expire.mockRestore()
  })
  it('control: with no pending checkout both claim commands work as before', async () => {
    const f = await lessonOrder()
    await as(f.dave)('bookings.markSent', { bookingId: f.ids[0], method: 'venmo' })
    expect((await claimOf(f.ids[0])).sent_at).not.toBeNull()
    const g = await (async () => { await resetDb(); return lessonOrder() })()
    await as(g.dave)('orders.markSent', { orderId: g.orderId, method: 'venmo' })
    expect((await claimOf(g.ids[0])).sent_at).not.toBeNull()
    expect((await claimOf(g.ids[1])).sent_at).not.toBeNull()
  })
  it('one pending member refuses the whole order claim and changes no member', async () => {
    const { dave, orderId, ids } = await lessonOrder()
    await seedPending(ids[1], { orderId, session: 'cs_one_member' })
    const before = await world()
    await expect(as(dave)('orders.markSent', { orderId, method: 'venmo' })).rejects.toMatchObject(refused)
    expect(await world()).toBe(before)
    expect((await claimOf(ids[0])).sent_at).toBeNull()
    expect((await claimOf(ids[1])).sent_at).toBeNull()
  })
})

describe('F1: a sibling moved to another session of the same provider (logic coverage only; lock behavior is not provable on the single-connection test database)', () => {
  async function moved() {
    const f = await lessonOrder()
    const { sessionIds: [otherId] } = await makeSeries(f.coach, { title: 'Second Clinic', audience: 'juniors', capacity: 4, methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(6) })
    const other = { id: otherId }
    expect(other.id).toBeDefined()
    await db.query(`UPDATE bookings SET session_id = $2 WHERE id = $1`, [f.ids[1], other.id])
    return { ...f, otherSessionId: other.id }
  }
  it('pending shared checkout led by A refuses B’s individual claim and the whole-order claim without writes or expiry', async () => {
    const { dave, orderId, ids } = await moved()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    const lead = await seedPending(ids[0], { orderId, session: 'cs_moved_shared' })
    await db.query(`UPDATE payments SET checkout_lead_id = id WHERE id = $1`, [lead])
    await seedPending(ids[1], { orderId, lead })
    const before = await world()
    await expect(as(dave)('bookings.markSent', { bookingId: ids[1], method: 'venmo' })).rejects.toMatchObject(refused)
    await expect(as(dave)('orders.markSent', { orderId, method: 'venmo' })).rejects.toMatchObject(refused)
    expect(await world()).toBe(before)
    expect(expire).not.toHaveBeenCalled()
    expire.mockRestore()
  })
  it('with no pending checkout, B’s individual claim and the whole-order claim work as before', async () => {
    const { dave, ids, orderId } = await moved()
    await as(dave)('bookings.markSent', { bookingId: ids[1], method: 'venmo' })
    expect((await claimOf(ids[1])).sent_at).not.toBeNull()
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    expect((await claimOf(ids[0])).sent_at).not.toBeNull()
  })
})

describe('F1: Camp and registrations are not touched', () => {
  it('a camp registration claim ignores a pending event checkout exactly as before', async () => {
    const { dave, ids } = await campOrder()
    const [r] = await db.query<{ providerId: string; payer: string }>(`SELECT provider_id AS "providerId", booked_by_user_id AS payer FROM event_registrations WHERE id = $1`, [ids[0]])
    const pid = await tx((t) => createCheckoutPayment(t, { providerId: r.providerId, payerUserId: r.payer, purpose: 'event', amountCents: 24000, registrationId: ids[0] }))
    expect(pid).toBeTruthy()
    await as(dave)('events.markSent', { registrationId: ids[0], method: 'venmo' })
    expect((await db.query<{ sent_at: Date | null }>(`SELECT sent_at FROM event_registrations WHERE id = $1`, [ids[0]]))[0].sent_at).not.toBeNull()
  })
})

describe('F1: the existing post-commit sweep backstop is unchanged (direct sweep tests; no concurrency is claimed)', () => {
  it('closeCheckouts for a booking cancels its pending checkout row and expires that row’s hosted session', async () => {
    const { id } = await standalone()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    await seedPending(id, { session: 'cs_sweep_booking' })
    await closeCheckouts(db, { bookingId: id })
    expect(await payRows([id])).toEqual(['canceled'])
    expect(expire).toHaveBeenCalledTimes(1)
    expect(expire).toHaveBeenCalledWith('cs_sweep_booking')
    expire.mockRestore()
  })
  it('closeCheckouts for an order member sweeps the whole order, including a pending sibling’s shared session', async () => {
    const { orderId, ids } = await lessonOrder()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    const lead = await seedPending(ids[0], { orderId, session: 'cs_sweep_shared' })
    await db.query(`UPDATE payments SET checkout_lead_id = id WHERE id = $1`, [lead])
    await seedPending(ids[1], { orderId, lead })
    await closeCheckouts(db, { bookingId: ids[1] })
    expect(await payRows(ids)).toEqual(['canceled', 'canceled'])
    expect(expire).toHaveBeenCalledTimes(1)
    expect(expire).toHaveBeenCalledWith('cs_sweep_shared')
    expire.mockRestore()
  })
  it('closeCheckouts with an order id sweeps the same group', async () => {
    const { orderId, ids } = await lessonOrder()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    const lead = await seedPending(ids[0], { orderId, session: 'cs_sweep_order' })
    await db.query(`UPDATE payments SET checkout_lead_id = id WHERE id = $1`, [lead])
    await seedPending(ids[1], { orderId, lead })
    await closeCheckouts(db, { orderId })
    expect(await payRows(ids)).toEqual(['canceled', 'canceled'])
    expect(expire).toHaveBeenCalledWith('cs_sweep_order')
    expire.mockRestore()
  })
  it('a card-setup row is not charge-capable for the refusal but is still swept like any pending checkout row', async () => {
    const { id } = await standalone()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    await seedPending(id, { purpose: 'card_setup', session: 'cs_sweep_setup' })
    await closeCheckouts(db, { bookingId: id })
    expect(await payRows([id])).toEqual(['canceled'])
    expect(expire).toHaveBeenCalledWith('cs_sweep_setup')
    expire.mockRestore()
  })
})

describe('F1: empty scope controls', () => {
  it('the refusal helper with no booking ids and no order id never refuses, even when pending charge-capable rows exist elsewhere', async () => {
    const { id } = await standalone()
    await seedPending(id, { session: 'cs_elsewhere' })
    await tx((t) => refuseWhileCheckoutPending(t, { bookingIds: [], orderId: null }))
  })
  it('a booking order with no bookings answers nothing_owed, writes nothing and expires nothing', async () => {
    const f = await family()
    const orderId = await tx((t) => createOrder(t, { payerUserId: f.dave.userId, providerId: f.coach.providerId, kind: 'booking', requestId: 'req-empty-order', payMethod: null }))
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    const before = await world()
    await expect(as(f.dave)('orders.markSent', { orderId, method: 'venmo' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'nothing_owed' } })
    expect(await world()).toBe(before)
    expect(expire).not.toHaveBeenCalled()
    expire.mockRestore()
  })
})
