import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { processingFeeCents, processingFeeSql } from '@/lib/fees'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const ZELLE_QR = 'https://enroll.zellepay.com/qr-codes?data=eyJuYW1lIjoiQWxleCJ9'

async function coachWithEverything() {
  const coach = await makeProvider()
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  await db.query(`UPDATE providers SET zelle_qr = $2 WHERE id = $1`, [coach.providerId, ZELLE_QR])
  return coach
}

describe('ways to pay on offerings (P2)', () => {
  it('needs at least one set-up method for a paid offering, and none for a free one', async () => {
    const coach = await makeProvider()
    await expect(makeSeries(coach, { priceCents: 4000, methods: [] })).rejects.toMatchObject({ details: { reason: 'no_payment_method' } })
    await expect(makeSeries(coach, { priceCents: 4000, methods: ['venmo'] })).rejects.toMatchObject({ details: { reason: 'method_not_set_up', method: 'venmo' } })
    await expect(makeSeries(coach, { priceCents: 4000, methods: ['card'] })).rejects.toMatchObject({ details: { reason: 'method_not_set_up', method: 'card' } })
    const cash = await makeSeries(coach, { priceCents: 4000, methods: ['cash'] })
    expect(cash.offering).toMatchObject({ methods: ['cash'], cardTiming: null })
    await expect(makeSeries(coach, { priceCents: 0, methods: ['cash'] })).rejects.toMatchObject({ message: 'Add a price, or make it free.', details: { reason: 'price_required' } })
    const free = await makeSeries(coach, { priceCents: 0, methods: [] })
    expect(free.offering).toMatchObject({ methods: [], cardTiming: null })
    await expect(as(coach)('offerings.update', { offeringId: cash.offering.id, priceCents: 0 })).rejects.toMatchObject({ details: { reason: 'price_required' } })
    const [session] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [cash.offering.id])
    await expect(as(coach)('sessions.update', { sessionId: session.id, priceCents: 0 })).rejects.toMatchObject({ details: { reason: 'price_required' } })
    expect((await as(coach)('offerings.update', { offeringId: cash.offering.id, priceCents: 0, methods: [] })).offering).toMatchObject({ priceCents: 0, methods: [] })
  })

  it('keeps card timing with card, and leaves other fields alone on a partial update', async () => {
    const coach = await coachWithEverything()
    const { offering } = await makeSeries(coach, { priceCents: 9000, methods: ['zelle', 'card'], cardTiming: 'after_session', discipline: 'doubles', visibility: 'clients', acceptsCredits: true })
    expect(offering).toMatchObject({ methods: ['card', 'zelle'], cardTiming: 'after_session' })
    const { offering: renamed } = await as(coach)('offerings.update', { offeringId: offering.id, title: 'Renamed' })
    expect(renamed).toMatchObject({ title: 'Renamed', methods: ['card', 'zelle'], cardTiming: 'after_session', discipline: 'doubles', visibility: 'clients', acceptsCredits: true })
    const { offering: noCard } = await as(coach)('offerings.update', { offeringId: offering.id, methods: ['venmo'] })
    expect(noCard).toMatchObject({ methods: ['venmo'], cardTiming: null })
  })

  it('refuses to remove a way of getting paid that something still takes', async () => {
    const coach = await coachWithEverything()
    await makeSeries(coach, { title: 'Venmo clinic', priceCents: 3000, methods: ['venmo'] })
    await expect(as(coach)('payHow.update', { venmoHandle: null })).rejects.toMatchObject({ details: { reason: 'method_in_use', method: 'venmo', titles: ['Venmo clinic'] } })
    await expect(as(coach)('payHow.removeQr', { kind: 'zelle' })).resolves.toMatchObject({ zelleQr: null })
  })
})

describe('choosing how to pay (P3)', () => {
  it('shows each option with its fee, and leaves card out while the coach can’t take cards', async () => {
    const coach = await coachWithEverything()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { priceCents: 10_000, methods: ['card', 'venmo', 'zelle', 'cash'] })
    const { session } = await as(null)('sessions.view', { sessionId })
    expect(session.payOptions).toEqual([
      { method: 'card', priceCents: 10_000, processingFeeCents: 330, totalCents: 10_330, cardTiming: 'at_booking' },
      { method: 'venmo', priceCents: 10_000, processingFeeCents: 0, totalCents: 10_000, cardTiming: null },
      { method: 'zelle', priceCents: 10_000, processingFeeCents: 0, totalCents: 10_000, cardTiming: null },
      { method: 'cash', priceCents: 10_000, processingFeeCents: 0, totalCents: 10_000, cardTiming: null },
    ])
    await db.query(`UPDATE providers SET charges_enabled = false WHERE id = $1`, [coach.providerId])
    expect((await as(null)('sessions.view', { sessionId })).session.payOptions.map((o) => o.method)).toEqual(['venmo', 'zelle', 'cash'])
  })

  it('books Venmo right away as owed, needs a choice when there are several, and refuses one not offered', async () => {
    const coach = await coachWithEverything()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { priceCents: 6000, methods: ['card', 'venmo'], capacity: 4 })
    const maya = await makeUser('Maya')
    await expect(as(maya)('bookings.create', { sessionId })).rejects.toMatchObject({ details: { reason: 'method_required' } })
    await expect(as(maya)('bookings.create', { sessionId, method: 'cash' })).rejects.toMatchObject({ details: { reason: 'method_not_accepted' } })
    const booked = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    expect(booked.booking).toMatchObject({ status: 'confirmed', paymentStatus: 'due', payMethod: 'venmo', cardTiming: null, processingFeeCents: 0 })
    expect(booked.checkoutUrl).toBeNull()
    const sam = await makeUser('Sam')
    const card = await as(sam)('bookings.create', { sessionId, method: 'card' })
    expect(card.booking).toMatchObject({ status: 'held', payMethod: 'card', cardTiming: 'at_booking', processingFeeCents: processingFeeCents(6000) })
    await payCheckout(card.checkoutUrl)
    expect((await as(sam)('bookings.get', { bookingId: card.booking.id })).booking).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' })
  })

  it('uses the only option without asking, and card card-after saves a card first', async () => {
    const coach = await coachWithEverything()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, priceCents: 9000, methods: ['card'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId })
    expect(booked.booking).toMatchObject({ status: 'held', payMethod: 'card', cardTiming: 'after_session' })
    expect(booked.message).toBe('Save a card to confirm. You’ll be charged after the session.')
  })

  it('needs no method when a package credit pays (D5)', async () => {
    const coach = await coachWithEverything()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', priceCents: 4000, methods: ['card', 'venmo'], acceptsCredits: true, capacity: 1 })
    const pkg = await as(coach)('packages.save', { name: '5 private lessons', credits: 5, priceCents: 18000, durationMinutes: 60, kinds: ['private'], active: true })
    const maya = await makeUser('Maya')
    const { checkoutUrl } = await as(maya)('packages.buy', { packageId: pkg.id })
    await payCheckout(checkoutUrl)
    const booked = await as(maya)('bookings.create', { sessionId, useCredit: true })
    expect(booked.booking).toMatchObject({ status: 'confirmed', paymentStatus: 'credit', payMethod: null })
  })

  it('a waitlisted player keeps the method chosen when joining', async () => {
    const coach = await coachWithEverything()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { priceCents: 3000, methods: ['venmo', 'cash'], capacity: 1 })
    const [maya, bea] = [await makeUser('Maya'), await makeUser('Bea')]
    const first = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    await expect(as(bea)('bookings.create', { sessionId })).rejects.toMatchObject({ details: { reason: 'method_required' } })
    const waiting = await as(bea)('bookings.create', { sessionId, method: 'venmo' })
    expect(waiting.booking).toMatchObject({ status: 'waitlisted', payMethod: 'venmo' })
    await as(maya)('bookings.cancel', { bookingId: first.booking.id })
    expect((await as(bea)('bookings.get', { bookingId: waiting.booking.id })).booking).toMatchObject({ status: 'confirmed', paymentStatus: 'due', payMethod: 'venmo' })
  })

  it('asks which way to pay when accepting a coach’s invite', async () => {
    const coach = await coachWithEverything()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, priceCents: 8000, methods: ['card', 'zelle'], startDate: inDays(3) })
    const maya = await makeUser('Maya')
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking') ON CONFLICT DO NOTHING`, [coach.providerId, maya.playerId])
    await as(coach)('bookings.addPlayer', { sessionId, playerId: maya.playerId! })
    const [booking] = await db.query<{ id: string; status: string; pay_method: string | null }>(`SELECT id, status, pay_method FROM bookings WHERE session_id = $1`, [sessionId])
    expect(booking).toMatchObject({ status: 'invited', pay_method: null })
    await expect(as(maya)('bookings.acceptInvite', { bookingId: booking.id })).rejects.toMatchObject({ details: { reason: 'method_required' } })
    await as(maya)('bookings.acceptInvite', { bookingId: booking.id, method: 'zelle' })
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).booking).toMatchObject({ status: 'confirmed', payMethod: 'zelle', paymentStatus: 'due' })
  })
})

describe('ways to pay on events', () => {
  it('lists each option’s pay options and signs up by Venmo without a checkout', async () => {
    const coach = await coachWithEverything()
    const start = daysFromToday(14)
    const created = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: ['card', 'venmo'], capacity: 10,
      schedule: { startDate: start, endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 30000 }],
    } as never)
    expect(created.event.methods).toEqual(['card', 'venmo'])
    await as(coach)('events.publish', { eventId: created.event.id })
    const view = await as(null)('events.view', { eventId: created.event.id })
    expect(view.options[0].payOptions.map((o) => [o.method, o.processingFeeCents])).toEqual([['card', processingFeeCents(30000)], ['venmo', 0]])
    const maya = await makeUser('Maya')
    const signed = await as(maya)('events.register', { eventId: created.event.id, optionId: view.options[0].id, playerId: maya.playerId!, photoConsent: true, method: 'venmo' })
    expect(signed.registration).toMatchObject({ status: 'confirmed', paymentStatus: 'due', payMethod: 'venmo' })
    expect(signed.checkoutUrl).toBeNull()
    await expect(as(coach)('events.update', { eventId: created.event.id, methods: [] })).rejects.toMatchObject({ details: { reason: 'no_payment_method' } })
  })
})

describe('the processing fee in SQL', () => {
  it('matches the TypeScript formula', async () => {
    const prices = [0, 1, 99, 100, 4000, 6050, 9000, 10_000, 123_456, 1_000_000]
    const rows = await db.query<{ fee: number }>(`SELECT ${processingFeeSql('p')} AS fee FROM unnest($1::int[]) WITH ORDINALITY AS t(p, i) ORDER BY i`, [prices])
    expect(rows.map((r) => r.fee)).toEqual(prices.map(processingFeeCents))
  })
})
