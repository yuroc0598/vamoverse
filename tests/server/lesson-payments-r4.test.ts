import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function family() {
  const coach = await makeProvider('Alex', { hitting: true })
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const payer = await makeUser('Dave')
  const birthDate = `${new Date().getUTCFullYear() - 10}-03-01`
  const addKid = (displayName: string) => as(payer)('family.addJunior', { displayName, birthDate, guardianConsent: true, level: { tier: 'green_ball' } })
  const noah = await addKid('Noah')
  const leo = await addKid('Leo')
  const session = async (kind: 'private' | 'hitting' | 'group', startTime: string, overrides = {}) => (await makeSeries(coach, {
    kind, startTime, audience: 'juniors', capacity: kind === 'private' ? 1 : 4, priceCents: 4000, methods: ['card', 'venmo'], cardTiming: 'at_booking',
    acceptsCredits: true, startDate: inDays(4), ...overrides,
  })).sessionIds[0]
  const packInput = { name: '1 private lesson', credits: 1, priceCents: 4000, durationMinutes: 60, kinds: ['private' as const] }
  const buyPack = async () => {
    const pack = await as(coach)('packages.save', packInput)
    await payCheckout((await as(payer)('packages.buy', { packageId: pack.id })).checkoutUrl)
    return pack
  }
  return { coach, payer, noah, leo, session, packInput, buyPack }
}

describe('one matching prepaid lesson', () => {
  it('keeps free and normal bookings working for clients that still send the old default credit preference', async () => {
    const { payer, leo, session } = await family()
    const free = await session('private', '10:00', { priceCents: 0, methods: [], acceptsCredits: false })
    const paid = await session('private', '12:00')
    const input = { playerIds: [leo.id], useCredit: true }
    expect((await as(payer)('bookings.create', { ...input, sessionId: free })).booking.paymentStatus).toBe('none')
    expect((await as(payer)('bookings.create', { ...input, sessionId: paid, method: 'venmo' })).booking).toMatchObject({ payMethod: 'venmo', paymentStatus: 'due' })
  })
  it('uses the length sold and never falls back to another payment method after the last lesson is used', async () => {
    const { coach, payer, noah, leo, session, packInput, buyPack } = await family()
    const pack = await buyPack()
    await as(coach)('packages.save', { ...packInput, id: pack.id, durationMinutes: 45 })
    const match = await session('private', '10:00')
    const mismatch = await session('private', '12:00', { durationMinutes: 45 })
    const next = await session('private', '14:00')
    const group = await session('group', '16:00')
    const input = { sessionId: match, playerIds: [noah.id], useCredit: true, requestId: 'prepaid-noah' }
    expect((await as(payer)('credits.mine', {}))[0]).toMatchObject({ durationMinutes: 60, creditsUsed: 0 })
    expect((await as(payer)('sessions.view', { sessionId: match })).credits).toBe(1)
    expect((await as(payer)('sessions.view', { sessionId: mismatch })).credits).toBe(0)
    expect((await as(payer)('sessions.view', { sessionId: group })).credits).toBe(0)
    await expect(as(payer)('bookings.create', { ...input, method: 'venmo' })).rejects.toMatchObject({ details: { reason: 'prepaid_with_method' } })
    await expect(as(payer)('bookings.create', { ...input, sessionId: mismatch })).rejects.toMatchObject({ details: { reason: 'prepaid_unavailable' } })
    await expect(as(payer)('bookings.create', { ...input, sessionId: group })).rejects.toMatchObject({ details: { reason: 'prepaid_not_eligible' } })
    await expect(as(payer)('bookings.create', { ...input, playerIds: [noah.id, leo.id] })).rejects.toMatchObject({ details: { reason: 'prepaid_not_eligible' } })
    const booked = await as(payer)('bookings.create', input)
    expect(booked).toMatchObject({ booking: { status: 'confirmed', paymentStatus: 'credit', payMethod: null }, checkoutUrl: null })
    expect((await as(payer)('bookings.create', input)).booking.id).toBe(booked.booking.id)
    expect((await as(payer)('bookings.get', { bookingId: booked.booking.id })).priceText).toContain('Prepaid')
    await expect(as(payer)('bookings.create', { ...input, sessionId: next, playerIds: [leo.id] })).rejects.toMatchObject({ details: { reason: 'prepaid_unavailable' } })
    expect(await db.query(`SELECT 1 FROM bookings WHERE session_id = ANY($1::text[])`, [[next, mismatch, group]])).toEqual([])
    expect(await db.query(`SELECT 1 FROM payments WHERE booking_id = $1`, [booked.booking.id])).toEqual([])
    expect((await as(payer)('credits.mine', {}))[0].creditsUsed).toBe(1)
  })

  it('can settle one existing due lesson but does not replace a pending claim or card payment', async () => {
    const { coach, payer, noah, leo, session, buyPack } = await family()
    await buyPack()
    const create = async (time: string, playerId: string) => (await as(payer)('bookings.create', { sessionId: await session('private', time), playerIds: [playerId], method: 'venmo' })).booking.id
    const claimed = await create('10:00', noah.id)
    const card = await create('12:00', leo.id)
    const unpaidSession = await session('private', '14:00')
    const unpaid = (await as(payer)('bookings.create', { sessionId: unpaidSession, playerIds: [leo.id], method: 'venmo' })).booking.id
    await expect(as(payer)('bookings.create', { sessionId: unpaidSession, playerIds: [leo.id], useCredit: true })).rejects.toMatchObject({ details: { reason: 'prepaid_existing_booking' } })
    await as(payer)('bookings.markSent', { bookingId: claimed, method: 'venmo' })
    await as(payer)('bookings.payBalance', { bookingId: card })
    expect((await as(payer)('bookings.get', { bookingId: card })).prepaidLessonsLeft).toBe(0)
    expect((await as(payer)('bookings.get', { bookingId: claimed })).prepaidLessonsLeft).toBe(0)
    expect((await as(coach)('bookings.get', { bookingId: unpaid })).prepaidLessonsLeft).toBe(0)
    await expect(as(null)('bookings.usePrepaid', { bookingId: unpaid })).rejects.toMatchObject({ code: 'unauthorized' })
    await expect(as(coach)('bookings.usePrepaid', { bookingId: unpaid })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(await makeUser('Other parent'))('bookings.usePrepaid', { bookingId: unpaid })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(payer)('bookings.usePrepaid', { bookingId: claimed })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
    await expect(as(payer)('bookings.usePrepaid', { bookingId: card })).rejects.toMatchObject({ details: { reason: 'card_checkout_pending' } })
    expect((await as(payer)('bookings.get', { bookingId: unpaid })).prepaidLessonsLeft).toBe(1)
    const applied = await as(payer)('bookings.usePrepaid', { bookingId: unpaid })
    expect(applied).toMatchObject({ booking: { status: 'confirmed', paymentStatus: 'credit', payMethod: null }, prepaidLessonsLeft: 0, balanceDueCents: 0 })
    await as(payer)('bookings.usePrepaid', { bookingId: unpaid })
    expect((await as(payer)('credits.mine', {}))[0].creditsUsed).toBe(1)
    expect(await db.query(`SELECT 1 FROM payments WHERE booking_id = $1`, [unpaid])).toEqual([])
  })
})
