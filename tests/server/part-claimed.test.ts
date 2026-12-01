import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { processingFeeCents } from '@/lib/fees'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function partlyClaimed() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo', 'card'], cardTiming: 'at_booking' })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
  await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
  await db.query(`UPDATE bookings SET sent_cents = 2000 WHERE id = $1`, [booking.id])
  return { coach, maya, bookingId: booking.id }
}

const line = async (maya: Parameters<typeof as>[0], bookingId: string) => (await as(maya)('payments.toPay', {}))?.items.find((i) => i.bookingId === bookingId)

describe('owed = total − paid − claimed but not yet confirmed', () => {
  it('To pay, the page and the card all use what is left after the claim; the card leaves the claim waiting', async () => {
    const { maya, bookingId } = await partlyClaimed()
    expect((await line(maya, bookingId))!.amountCents).toBe(4000)
    const page = await as(maya)('bookings.get', { bookingId })
    expect(page.balanceDueCents).toBe(4000)
    expect(page.payByCard).toEqual({ amountCents: 4000, processingFeeCents: processingFeeCents(4000), totalCents: 4000 + processingFeeCents(4000) })
    const { checkoutUrl } = await as(maya)('bookings.payBalance', { bookingId })
    expect(await db.query(`SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = $1 AND status = 'pending'`, [bookingId])).toEqual([{ a: 4000, f: processingFeeCents(4000) }])
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s, balance_due_cents AS b, sent_cents AS c FROM bookings WHERE id = $1`, [bookingId])).toEqual([{ s: 'due', b: 2000, c: 2000 }])
    expect(await line(maya, bookingId)).toBeUndefined()
    await expect(as(maya)('bookings.payBalance', { bookingId })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
  })

  it('if the coach says Not yet, the claimed part is owed again', async () => {
    const { coach, maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await as(coach)('bookings.notReceived', { bookingId })
    expect((await line(maya, bookingId))!.amountCents).toBe(2000)
    expect((await as(maya)('bookings.get', { bookingId })).payByCard?.amountCents).toBe(2000)
  })

  it('if the coach says Got it, nothing is owed', async () => {
    const { coach, maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await as(coach)('bookings.markPaid', { bookingId, method: 'venmo' })
    expect(await line(maya, bookingId)).toBeUndefined()
  })
})

describe('the same rule for a camp', () => {
  it('a camp balance charges what is left after the claim and keeps the claim waiting', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const made = await as(coach)('events.create', {
      title: 'Winter Camp', audience: 'adults', methods: ['venmo', 'card'], capacity: 10,
      schedule: { startDate: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10), endDate: new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 30000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    const maya = await makeUser('Maya Chen')
    const signed = await as(maya)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', entries: [{ playerId: maya.playerId, optionId }] })
    const registrationId = signed.registrations[0].id
    await as(maya)('events.markSent', { registrationId, method: 'venmo' })
    await db.query(`UPDATE event_registrations SET sent_cents = 10000 WHERE id = $1`, [registrationId])
    const { checkoutUrl } = await as(maya)('events.payBalance', { registrationId })
    expect(await db.query(`SELECT amount_cents AS a FROM payments WHERE registration_id = $1 AND status = 'pending'`, [registrationId])).toEqual([{ a: 20000 }])
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s, balance_due_cents AS b, sent_cents AS c FROM event_registrations WHERE id = $1`, [registrationId])).toEqual([{ s: 'due', b: 10000, c: 10000 }])
    await as(coach)('events.notReceived', { registrationId })
    expect((await as(maya)('payments.toPay', {}))!.items[0].amountCents).toBe(10000)
  })
})

const cardRefunds = (bookingId: string) => db.query<{ a: number; r: number; f: number }>(
  `SELECT amount_cents AS a, refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE booking_id = $1 AND status IN ('succeeded','partially_refunded','refunded') ORDER BY created_at`, [bookingId])
const owedBack = async (bookingId: string) => {
  const checks = await db.query<{ back: number }>(`SELECT back_cents AS back FROM claim_checks WHERE booking_id = $1`, [bookingId])
  const due = await db.query<{ cents: number }>(`SELECT amount_cents AS cents FROM refunds_due WHERE booking_id = $1`, [bookingId])
  return checks.reduce((n, c) => n + c.back, 0) + due.reduce((n, d) => n + d.cents, 0)
}
const lateSoon = async (coach: { providerId: string }, bookingId: string) => {
  await db.query(`UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1`, [coach.providerId])
  await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = (SELECT session_id FROM bookings WHERE id = $1)`, [bookingId])
}

describe('cancelling a lesson paid partly by card and partly outside', () => {
  it('a) $40 card + $20 claimed: a free cancel gives the $40 back to the card (fee too) and the $20 back from the coach', async () => {
    const { maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    const terms = (await as(maya)('bookings.get', { bookingId })).cancelTerms!
    expect(terms).toMatchObject({ refundCents: 4000, claimBackCents: 2000, summary: `${dollars(4000 + processingFeeCents(4000))} back to your card. Alex sends you $20 back.` })
    await as(maya)('bookings.cancel', { bookingId })
    expect(await cardRefunds(bookingId)).toEqual([{ a: 4000, r: 4000, f: processingFeeCents(4000) }])
    expect(await owedBack(bookingId)).toBe(2000)
  })

  it('a) the coach removing them, or a rain-out, gives everything back the same way', async () => {
    const first = await partlyClaimed()
    await payCheckout((await as(first.maya)('bookings.payBalance', { bookingId: first.bookingId })).checkoutUrl)
    await as(first.coach)('bookings.cancel', { bookingId: first.bookingId })
    expect(await cardRefunds(first.bookingId)).toEqual([{ a: 4000, r: 4000, f: processingFeeCents(4000) }])
    expect(await owedBack(first.bookingId)).toBe(2000)
    await resetDb()
    const rain = await partlyClaimed()
    await payCheckout((await as(rain.maya)('bookings.payBalance', { bookingId: rain.bookingId })).checkoutUrl)
    const [{ id: sessionId }] = await db.query<{ id: string }>(`SELECT session_id AS id FROM bookings WHERE id = $1`, [rain.bookingId])
    await as(rain.coach)('sessions.cancel', { sessionId, reason: 'Rain' })
    expect(await cardRefunds(rain.bookingId)).toEqual([{ a: 4000, r: 4000, f: processingFeeCents(4000) }])
    expect(await owedBack(rain.bookingId)).toBe(2000)
  })

  it('a) late: the $30 fee comes out of the $20 sent first, then $10 from the card', async () => {
    const { coach, maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await lateSoon(coach, bookingId)
    expect((await as(maya)('bookings.get', { bookingId })).cancelTerms).toMatchObject({ refundCents: 3000, claimBackCents: 0, summary: '$30 back to your card. Alex keeps what you sent.' })
    await as(maya)('bookings.cancel', { bookingId })
    expect(await cardRefunds(bookingId)).toEqual([{ a: 4000, r: 3000, f: 0 }])
    expect(await owedBack(bookingId)).toBe(0)
  })

  it('b) after Not yet and a second card payment, a free cancel refunds both card payments', async () => {
    const { coach, maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await as(coach)('bookings.notReceived', { bookingId })
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s FROM bookings WHERE id = $1`, [bookingId])).toEqual([{ s: 'paid' }])
    await as(maya)('bookings.cancel', { bookingId })
    expect((await cardRefunds(bookingId)).map((p) => [p.a, p.r])).toEqual([[4000, 4000], [2000, 2000]])
  })

  it('b) late: the fee is kept across both card payments', async () => {
    const { coach, maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await as(coach)('bookings.notReceived', { bookingId })
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await lateSoon(coach, bookingId)
    await as(maya)('bookings.cancel', { bookingId })
    expect((await cardRefunds(bookingId)).reduce((n, p) => n + p.r, 0)).toBe(3000)
  })

  it('c) after Got it, the coach sends back only the $20 that came outside; the card part goes back to the card', async () => {
    const { coach, maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await as(coach)('bookings.markPaid', { bookingId, method: 'venmo' })
    expect((await as(maya)('bookings.get', { bookingId })).cancelTerms).toMatchObject({ refundCents: 4000, outsideBackCents: 2000 })
    await as(maya)('bookings.cancel', { bookingId })
    expect(await cardRefunds(bookingId)).toEqual([{ a: 4000, r: 4000, f: processingFeeCents(4000) }])
    expect(await owedBack(bookingId)).toBe(2000)
  })

  it('c) late: the fee comes out of the $20 first, then the card', async () => {
    const { coach, maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await as(coach)('bookings.markPaid', { bookingId, method: 'venmo' })
    await lateSoon(coach, bookingId)
    await as(maya)('bookings.cancel', { bookingId })
    expect(await cardRefunds(bookingId)).toEqual([{ a: 4000, r: 3000, f: 0 }])
    expect(await owedBack(bookingId)).toBe(0)
  })
})

describe('telling the coach about money closes any card page still open', () => {
  it('I’ve sent it, Not yet and Mark paid each close an open balance checkout', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo', 'card'], cardTiming: 'at_booking' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    const open = () => db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'`, [booking.id])
    await as(maya)('bookings.payBalance', { bookingId: booking.id })
    expect(await open()).toHaveLength(1)
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    expect(await open()).toEqual([])
    await as(coach)('bookings.notReceived', { bookingId: booking.id })
    await as(maya)('bookings.payBalance', { bookingId: booking.id })
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    expect(await open()).toEqual([])
  })
})

const gotIt = async () => {
  const r = await partlyClaimed()
  await payCheckout((await as(r.maya)('bookings.payBalance', { bookingId: r.bookingId })).checkoutUrl)
  await as(r.coach)('bookings.markPaid', { bookingId: r.bookingId, method: 'venmo' })
  const [{ id: sessionId }] = await db.query<{ id: string }>(`SELECT session_id AS id FROM bookings WHERE id = $1`, [r.bookingId])
  return { ...r, sessionId }
}
const fee4000 = processingFeeCents(4000)
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`

describe('case c ($40 card + $20 Venmo, Got it) in every path', () => {
  it('the coach removing them: $40 + fee back to the card, the coach sends $20', async () => {
    const r = await gotIt()
    await as(r.coach)('bookings.cancel', { bookingId: r.bookingId })
    expect(await cardRefunds(r.bookingId)).toEqual([{ a: 4000, r: 4000, f: fee4000 }])
    expect(await owedBack(r.bookingId)).toBe(2000)
  })

  it('a rain-out (day.cancel): $40 + fee to the card, $20 from the coach, and the family is told both', async () => {
    const r = await gotIt()
    const [{ date }] = await db.query<{ date: string }>(`SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS date FROM sessions WHERE id = $1`, [r.sessionId])
    await as(r.coach)('day.cancel', { date, reason: 'Rain' })
    expect(await cardRefunds(r.bookingId)).toEqual([{ a: 4000, r: 4000, f: fee4000 }])
    expect(await owedBack(r.bookingId)).toBe(2000)
    const [note] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'session.cancelled'`, [r.maya.userId])
    expect(note.body).toContain(`${dollars(4000 + fee4000)} back to your card.`)
    expect(note.body).toContain('$20')
    expect(note.body).not.toContain('$60')
  })

  it('a no-show with no fee: $40 + fee back to the card, $20 from the coach', async () => {
    const r = await gotIt()
    await db.query(`UPDATE providers SET no_show_fee_pct = 0 WHERE id = $1`, [r.coach.providerId])
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [r.sessionId])
    await as(r.coach)('bookings.attendance', { bookingId: r.bookingId, outcome: 'no_show' })
    expect(await cardRefunds(r.bookingId)).toEqual([{ a: 4000, r: 4000, f: fee4000 }])
    expect(await owedBack(r.bookingId)).toBe(2000)
  })

  it('a no-show with a 50% fee: the coach keeps $30 ($20 sent + $10 of the card)', async () => {
    const r = await gotIt()
    await db.query(`UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1`, [r.coach.providerId])
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [r.sessionId])
    await as(r.coach)('bookings.attendance', { bookingId: r.bookingId, outcome: 'no_show' })
    expect(await cardRefunds(r.bookingId)).toEqual([{ a: 4000, r: 3000, f: 0 }])
    expect(await owedBack(r.bookingId)).toBe(0)
  })
})

describe('the words match the money', () => {
  it('a late part-card cancel where the money sent covers the fee gives the card back with its fee, and says so', async () => {
    const { coach, maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 25 WHERE id = $1`, [coach.providerId])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = (SELECT session_id FROM bookings WHERE id = $1)`, [bookingId])
    const terms = (await as(maya)('bookings.get', { bookingId })).cancelTerms!
    expect(terms.summary).toBe(`${dollars(4000 + fee4000)} back to your card. Alex sends you $5 back.`)
    await as(maya)('bookings.cancel', { bookingId })
    expect(await cardRefunds(bookingId)).toEqual([{ a: 4000, r: 4000, f: fee4000 }])
  })

  it('two card payments: the full-refund text uses the fees actually paid', async () => {
    const { coach, maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await as(coach)('bookings.notReceived', { bookingId })
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    const total = 6000 + fee4000 + processingFeeCents(2000)
    expect((await as(maya)('bookings.get', { bookingId })).cancelTerms!.summary).toBe(`Full refund: ${dollars(total)} back to your card.`)
  })
})
