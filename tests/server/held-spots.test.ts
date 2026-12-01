import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function coachWithCard(overrides: Record<string, unknown>) {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: ['card'], priceCents: 9000, ...overrides })
  return { coach, sessionId }
}

describe('a held spot says what keeps it', () => {
  it('a card-now booking says how much to pay and until when', async () => {
    const { sessionId } = await coachWithCard({ cardTiming: 'at_booking' })
    const maya = await makeUser('Maya Chen')
    const booked = await as(maya)('bookings.create', { sessionId })
    const hold = (await as(maya)('bookings.get', { bookingId: booked.booking.id })).hold!
    expect(hold.text).toMatch(/^Pay \$93(\.\d\d)? by card to keep your spot \(until \d{1,2}:\d\d [AP]M\)\.$/)
    expect(hold.payLabel).toBe('Pay')
  })

  it('a pay-after booking that only saves a card says Save card, and nothing is charged', async () => {
    const { sessionId } = await coachWithCard({ cardTiming: 'after_session' })
    const dave = await makeUser('Dave Kim')
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 9}-03-01`, guardianConsent: true, level: { tier: 'orange_ball' } }))!
    await db.query(`UPDATE offerings SET audience = 'all'`)
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia.id] })
    expect(await db.query(`SELECT purpose FROM payments WHERE booking_id = $1 AND status = 'pending'`, [booked.booking.id])).toEqual([{ purpose: 'card_setup' }])
    const hold = (await as(dave)('bookings.get', { bookingId: booked.booking.id })).hold!
    expect(hold.text).toMatch(/^Save a card to keep Mia’s spot \(until \d{1,2}:\d\d [AP]M\)\. Nothing is charged now\.$/)
    expect(hold.payLabel).toBe('Save card')
  })

  it('cancelling a pay-after booking before anything was charged says so', async () => {
    const { sessionId } = await coachWithCard({ cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    const booked = await as(maya)('bookings.create', { sessionId })
    await payCheckout(booked.checkoutUrl)
    const done = await as(maya)('bookings.cancel', { bookingId: booked.booking.id })
    expect(done.message).toBe('Cancelled. Nothing was charged.')
  })
})
