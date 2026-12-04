import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { processingFeeCents } from '@/lib/fees'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function claimed(sentCents: number | null = 2000) {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo', 'card'], cardTiming: 'at_booking' })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
  await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
  if (sentCents !== null) await db.query(`UPDATE bookings SET sent_cents = $2 WHERE id = $1`, [booking.id, sentCents])
  return { coach, maya, sessionId, bookingId: booking.id }
}

const line = async (maya: Parameters<typeof as>[0], bookingId: string) => (await as(maya)('payments.toPay', {}))?.items.find((i) => i.bookingId === bookingId)

describe('one booking is paid one way: no card while an “I’ve sent it” is open', () => {
  it('a part claim: To pay shows the rest with the waiting line, the page offers no card, and checkout refuses', async () => {
    const { maya, bookingId } = await claimed()
    expect(await line(maya, bookingId)).toMatchObject({ amountCents: 4000, howText: 'Pay Alex by Venmo', dueText: 'Waiting for Alex to confirm your $20' })
    const page = await as(maya)('bookings.get', { bookingId })
    expect(page).toMatchObject({ payByCard: null, canPayBalance: false })
    await expect(as(maya)('bookings.payBalance', { bookingId })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
  })

  it('a full claim: the bill stays in To pay as waiting, counts for nothing, has no To do card, and no card is offered', async () => {
    const { maya, bookingId } = await claimed(null)
    expect(await line(maya, bookingId)).toMatchObject({ amountCents: 0, waiting: true, dueText: 'Waiting for Alex to confirm your $60' })
    expect(await as(maya)('payments.toPay', {})).toMatchObject({ title: 'Nothing to pay now', totalCents: 0, count: 0 })
    expect((await as(maya)('todo.list', {})).cards.filter((c) => c.kind === 'pay')).toEqual([])
    const money = (await as(maya)('me.get', {})).groups.find((g) => g.key === 'money')!
    expect(money.rows[0].detail).toBe('Nothing to pay')
    expect((await as(maya)('bookings.get', { bookingId })).payByCard).toBeNull()
    await expect(as(maya)('bookings.payBalance', { bookingId })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
  })

  it('Not yet: the whole amount is owed again and the card pays all of it', async () => {
    const { coach, maya, bookingId } = await claimed()
    await as(coach)('bookings.notReceived', { bookingId })
    expect((await line(maya, bookingId))!.amountCents).toBe(6000)
    expect((await as(maya)('bookings.get', { bookingId })).payByCard).toEqual({ amountCents: 6000, processingFeeCents: processingFeeCents(6000), totalCents: 6000 + processingFeeCents(6000) })
    const { checkoutUrl } = await as(maya)('bookings.payBalance', { bookingId })
    expect(await db.query(`SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = $1 AND status = 'pending'`, [bookingId])).toEqual([{ a: 6000, f: processingFeeCents(6000) }])
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s FROM bookings WHERE id = $1`, [bookingId])).toEqual([{ s: 'paid' }])
    expect(await line(maya, bookingId)).toBeUndefined()
  })

  it('Got it: nothing is owed', async () => {
    const { coach, maya, bookingId } = await claimed()
    await as(coach)('bookings.markPaid', { bookingId, method: 'venmo' })
    expect(await line(maya, bookingId)).toBeUndefined()
    expect(await db.query(`SELECT payment_status AS s FROM bookings WHERE id = $1`, [bookingId])).toEqual([{ s: 'paid_external' }])
  })

  it('a rain-out with a part claim asks the coach to send back what is left of the claim', async () => {
    const { coach, sessionId, bookingId } = await claimed()
    await db.query(`UPDATE bookings SET sent_back_cents = 500 WHERE id = $1`, [bookingId])
    await as(coach)('sessions.cancel', { sessionId, reason: 'Rain' })
    const [check] = await db.query<{ back: number }>(`SELECT back_cents AS back FROM claim_checks WHERE booking_id = $1`, [bookingId])
    expect(check.back).toBe(1500)
  })
})

describe('the same rule for a camp', () => {
  it('no card while a claim is open; after Not yet, the card pays the whole balance', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
    const made = await as(coach)('events.create', {
      title: 'Winter Camp', audience: 'adults', methods: ['venmo', 'card'], capacity: 10,
      schedule: { startDate: day(20), endDate: day(21), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 30000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    const maya = await makeUser('Maya Chen')
    const signed = await as(maya)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', entries: [{ playerId: maya.playerId, optionId }] })
    const registrationId = signed.registrations[0].id
    await as(maya)('events.markSent', { registrationId, method: 'venmo' })
    await db.query(`UPDATE event_registrations SET sent_cents = 10000 WHERE id = $1`, [registrationId])
    expect((await as(maya)('payments.toPay', {}))!.items[0]).toMatchObject({ amountCents: 20000, dueText: 'Waiting for Alex to confirm your $100' })
    await expect(as(maya)('events.payBalance', { registrationId })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
    await as(coach)('events.notReceived', { registrationId })
    const { checkoutUrl } = await as(maya)('events.payBalance', { registrationId })
    expect(await db.query(`SELECT amount_cents AS a FROM payments WHERE registration_id = $1 AND status = 'pending'`, [registrationId])).toEqual([{ a: 30000 }])
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s FROM event_registrations WHERE id = $1`, [registrationId])).toEqual([{ s: 'paid' }])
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
    await expect(as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'card_checkout_pending' } })
    expect(await open()).toHaveLength(1)
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    expect(await open()).toEqual([])
  })

  it('after Not yet a new balance page can open, and Mark paid then closes it', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo', 'card'], cardTiming: 'at_booking' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    const open = () => db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'`, [booking.id])
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    expect(await open()).toEqual([])
    await as(coach)('bookings.notReceived', { bookingId: booking.id })
    await as(maya)('bookings.payBalance', { bookingId: booking.id })
    expect(await open()).toHaveLength(1)
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    expect(await open()).toEqual([])
  })
})

describe('Mark paid takes only the ways the lesson takes', () => {
  it('refuses a way the lesson doesn’t take, and refuses outright on a card-only lesson', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const venmoOnly = await makeSeries(coach, { title: 'Venmo Clinic', capacity: 4, priceCents: 3000, methods: ['venmo'] })
    const cardOnly = await makeSeries(coach, { title: 'Card Clinic', capacity: 4, priceCents: 3000, methods: ['card'], cardTiming: 'after_session', startTime: '08:00' })
    const maya = await makeUser('Maya Chen')
    const a = await as(maya)('bookings.create', { sessionId: venmoOnly.sessionIds[0], method: 'venmo' })
    await expect(as(coach)('bookings.markPaid', { bookingId: a.booking.id, method: 'cash' })).rejects.toMatchObject({ details: { reason: 'method_not_accepted' } })
    await as(coach)('bookings.markPaid', { bookingId: a.booking.id, method: null })
    const b = await as(maya)('bookings.create', { sessionId: cardOnly.sessionIds[0], method: 'card' })
    await db.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'due' WHERE id = $1`, [b.booking.id])
    await expect(as(coach)('bookings.markPaid', { bookingId: b.booking.id, method: null })).rejects.toMatchObject({ details: { reason: 'card_only' } })
  })
})

describe('a card payment counts only if it is what is owed now', () => {
  async function venmoLesson() {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    await db.query(`UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1`, [coach.providerId])
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo', 'card'], cardTiming: 'at_booking' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    return { coach, maya, sessionId, bookingId: booking.id }
  }
  const pending = (bookingId: string) => db.query<{ status: string }>(`SELECT status FROM payments WHERE booking_id = $1 AND mode = 'checkout' ORDER BY created_at`, [bookingId])

  it('(a) a $30 no-show page finished after the coach changed it to Attended is refunded, and $60 is still owed', async () => {
    const { coach, maya, sessionId, bookingId } = await venmoLesson()
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    await as(coach)('bookings.attendance', { bookingId, outcome: 'no_show' })
    const { checkoutUrl } = await as(maya)('bookings.payBalance', { bookingId })
    await as(coach)('bookings.attendance', { bookingId, outcome: 'attended' })
    expect(await pending(bookingId)).toEqual([{ status: 'canceled' }])
    await db.query(`UPDATE payments SET status = 'pending' WHERE booking_id = $1 AND mode = 'checkout'`, [bookingId])
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s, COALESCE(balance_due_cents, price_cents) AS owed FROM bookings WHERE id = $1`, [bookingId])).toEqual([{ s: 'due', owed: 6000 }])
    expect(await db.query(`SELECT amount_cents AS a, refund_requested_cents AS r FROM payments WHERE booking_id = $1 AND mode = 'checkout'`, [bookingId])).toEqual([{ a: 3000, r: 3000 }])
  })

  it('(b) a $60 page open before the lesson is closed when the coach marks a no-show, and a late $60 payment is refunded', async () => {
    const { coach, maya, sessionId, bookingId } = await venmoLesson()
    const { checkoutUrl } = await as(maya)('bookings.payBalance', { bookingId })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    await as(coach)('bookings.attendance', { bookingId, outcome: 'no_show' })
    expect(await pending(bookingId)).toEqual([{ status: 'canceled' }])
    await db.query(`UPDATE payments SET status = 'pending' WHERE booking_id = $1 AND mode = 'checkout'`, [bookingId])
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s, balance_due_cents AS owed FROM bookings WHERE id = $1`, [bookingId])).toEqual([{ s: 'due', owed: 3000 }])
    expect(await db.query(`SELECT refund_requested_cents AS r FROM payments WHERE booking_id = $1 AND mode = 'checkout'`, [bookingId])).toEqual([{ r: 6000 }])
  })
})

describe('a day-before card is not charged once the family says they sent it another way', () => {
  it('skips the charge when I’ve sent it is open', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo', 'card'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    const booked = await as(maya)('bookings.create', { sessionId, method: 'card' })
    await payCheckout(booked.checkoutUrl)
    await db.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'due', card_timing = 'day_before', sent_method = 'venmo', sent_at = now(), sent_cents = price_cents WHERE id = $1`, [booked.booking.id])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '5 hours', ends_at = now() + interval '6 hours' WHERE id = $1`, [sessionId])
    const { chargeDayBefore } = await import('@/server/modules/bookings/engine')
    const effects = await chargeDayBefore(db, [booked.booking.id])
    expect(effects.charges).toEqual([])
    expect(await db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'booking' AND mode = 'off_session'`, [booked.booking.id])).toEqual([])
  })
})

describe('a card that didn’t go through, then a part I’ve sent it', () => {
  it('To pay, To do and the booking page name the claimed way, not card', async () => {
    const { maya, bookingId } = await claimed()
    await db.query(`UPDATE bookings SET pay_method = 'card', card_timing = 'after_session', payment_status = 'failed' WHERE id = $1`, [bookingId])
    expect(await line(maya, bookingId)).toMatchObject({ amountCents: 4000, howText: 'Pay Alex by Venmo', method: 'venmo', dueText: 'Waiting for Alex to confirm your $20' })
    const card = (await as(maya)('todo.list', {})).cards.find((c) => c.kind === 'pay' && c.path.includes(bookingId))!
    expect(card.detail).toBe('Venmo')
    expect(card.actions.map((a) => a.label)).toEqual(['Pay'])
    const page = await as(maya)('bookings.get', { bookingId })
    expect(page).toMatchObject({ payByCard: null, canPayBalance: false, headline: { title: 'Waiting for Alex to confirm' } })
  })
})

describe('To do pay cards say what the money is for', () => {
  it('a no-show fee says so, and the notice is sent once even if attendance is changed back and forth', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    await db.query(`UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1`, [coach.providerId])
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'] })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    await as(coach)('bookings.attendance', { bookingId: booking.id, outcome: 'no_show' })
    await as(coach)('bookings.attendance', { bookingId: booking.id, outcome: 'attended' })
    await as(coach)('bookings.attendance', { bookingId: booking.id, outcome: 'no_show' })
    expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'booking.no_show'`, [maya.userId])).toHaveLength(1)
    const card = (await as(maya)('todo.list', {})).cards.find((c) => c.kind === 'pay')!
    expect(card.text).toMatch(/^Pay \$30 no-show fee for Clinic · /)
    expect(card.text).not.toContain('Maya')
    expect(card.detail).toBe('Venmo')
  })
})

describe('reviewer round on waiting bills, hold expiry and the no-show notice', () => {
  it('a waiting bill shows the claimed amount, and a waiting kid is kept apart from a kid who still owes', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await db.query(`UPDATE providers SET safety_status = 'verified' WHERE id = $1`, [coach.providerId])
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const dave = await makeUser('Dave Kim')
    const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const leo = await kid('Leo Kim')
    const mia = await kid('Mia Kim')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, priceCents: 6000, methods: ['venmo'] })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [leo, mia], method: 'venmo' })
    const leoBooking = booked.bookings.find((b) => b.playerName === 'Leo Kim')!
    await db.query(`UPDATE bookings SET sent_method = 'venmo', sent_at = now(), sent_cents = price_cents WHERE id = $1`, [leoBooking.id])
    const items = (await as(dave)('payments.toPay', {}))!.items
    expect(items.map((i) => [i.names, i.amountCents, i.amountText, i.waiting])).toEqual([['Mia', 6000, '$60', false], ['Leo', 0, '$60', true]])
    expect(items[1].dueText).toBe('Waiting for Alex to confirm your $60')
    expect(items[0].dueText).not.toContain('Waiting')
    const cards = (await as(dave)('todo.list', {})).cards.filter((c) => c.kind === 'pay')
    expect(cards.map((c) => c.text)).toEqual([expect.stringMatching(/^Pay \$60 for Junior Clinic \(Mia\)/)])
  })

  it('a hold that fails to expire does not break the pages that release holds', async () => {
    const { releaseExpiredHolds } = await import('@/server/modules/bookings/sweep')
    const broken = { query: async () => { throw new Error('boom') } } as unknown as Parameters<typeof releaseExpiredHolds>[0]
    await expect(releaseExpiredHolds(broken)).resolves.toBeUndefined()
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['card'], cardTiming: 'at_booking' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'card' })
    await db.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [booking.id])
    await as(maya)('todo.list', {})
    expect(await db.query(`SELECT status FROM bookings WHERE id = $1`, [booking.id])).toEqual([{ status: 'expired' }])
  })

  it('a no-show corrected to Attended and marked again with the fee waived sends the new notice', async () => {
    const coach = await makeProvider('Alex Rivera')
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    await db.query(`UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1`, [coach.providerId])
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'] })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    await as(coach)('bookings.attendance', { bookingId: booking.id, outcome: 'no_show' })
    await db.query(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND kind = 'booking.no_show'`, [maya.userId])
    await as(coach)('bookings.attendance', { bookingId: booking.id, outcome: 'attended' })
    await as(coach)('bookings.attendance', { bookingId: booking.id, outcome: 'no_show', waiveFee: true })
    const notes = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.no_show' ORDER BY created_at`, [maya.userId])
    expect(notes).toHaveLength(2)
    expect(notes[1].body).not.toContain('$30')
  })
})

describe('Not yet puts the bill back everywhere', () => {
  it('after Not yet, the bill is back in To pay and To do, with the same amount', async () => {
    const { coach, maya, bookingId } = await claimed(null)
    expect((await as(maya)('todo.list', {})).cards.filter((c) => c.kind === 'pay')).toEqual([])
    const result = await as(coach)('bookings.notReceived', { bookingId })
    expect(result.message).toBe('We told Maya it hasn’t arrived.')
    expect(await line(maya, bookingId)).toMatchObject({ amountCents: 6000, waiting: false, howText: 'Pay Alex by Venmo' })
    const card = (await as(maya)('todo.list', {})).cards.find((c) => c.kind === 'pay' && c.path.includes(bookingId))!
    expect(card.text).toMatch(/^Pay \$60 for Clinic · /)
    expect(card.text).not.toContain('Maya')
    expect((await as(maya)('payments.toPay', {}))!.totalCents).toBe(6000)
  })

  it('a waiting bill has no how line or method, and every row names the coach', async () => {
    const { maya, bookingId } = await claimed(null)
    expect(await line(maya, bookingId)).toMatchObject({ waiting: true, howText: null, method: null, coachName: 'Alex' })
  })

  it('a cash bill says to bring cash once, with no how line', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 2500, methods: ['cash'] })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    expect(await line(maya, booking.id)).toMatchObject({ dueText: expect.stringMatching(/^Bring \$25 cash to the lesson/), howText: null })
  })
})

describe('the same words on every row', () => {
  it('while a claim is open, rows offer Got it / Not yet; after Not yet, both sides say it has not arrived', async () => {
    const { coach, maya, sessionId, bookingId } = await claimed(null)
    const roster = (await as(coach)('sessions.roster', { sessionId })).find((r) => r.bookingId === bookingId)!
    expect(roster).toMatchObject({ markPaidLabel: 'Got it', notReceivedLabel: 'Not yet' })
    await as(coach)('bookings.notReceived', { bookingId })
    const after = (await as(coach)('sessions.roster', { sessionId })).find((r) => r.bookingId === bookingId)!
    expect(after.markPaidLabel).toBe('Mark paid')
    expect(after.paymentText).toMatch(/ · Not arrived yet$/)
    expect((await as(coach)('money.summary', {})).comingUp!.rows.find((o) => o.bookingId === bookingId)).toMatchObject({ markPaidLabel: 'Mark paid' })
    expect(await line(maya, bookingId)).toMatchObject({ note: 'Alex says it hasn’t arrived' })
    const card = (await as(maya)('todo.list', {})).cards.find((c) => c.kind === 'pay' && c.path.includes(bookingId))!
    expect(card.detail).toBe('Venmo · Alex says it hasn’t arrived')
  })

  it('the I’ve sent it button names the way when it is known', async () => {
    const { coach, maya, bookingId } = await claimed(null)
    await as(coach)('bookings.notReceived', { bookingId })
    expect((await as(maya)('bookings.get', { bookingId })).howToPay?.sentLabel).toBe('I’ve sent it by Venmo')
  })
})

describe('a declined card on a card-only lesson or camp can be marked paid another way everywhere', () => {
  it('Money offers every outside way for a declined card lesson', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, priceCents: 9000, methods: ['card'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya Chen')
    const first = await as(maya)('bookings.create', { sessionId })
    await payCheckout(first.checkoutUrl)
    await db.query(`UPDATE payment_methods SET id = id || '0002' WHERE user_id = $1`, [maya.userId])
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    await as(coach)('bookings.attendance', { bookingId: first.booking.id, outcome: 'attended' })
    expect(await db.query(`SELECT payment_status AS s FROM bookings WHERE id = $1`, [first.booking.id])).toEqual([{ s: 'failed' }])
    const row = (await as(coach)('money.summary', {})).owed.find((o) => o.bookingId === first.booking.id)!
    expect(row.markPaidMethods).toEqual(['venmo', 'zelle', 'cash'])
  })

  it('the camp sign-ups list and Money offer every outside way for a declined card camp', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
    const made = await as(coach)('events.create', {
      title: 'Winter Camp', audience: 'adults', methods: ['card'], capacity: 10,
      schedule: { startDate: day(20), endDate: day(21), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 30000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    const maya = await makeUser('Maya Chen')
    const signed = await as(maya)('events.register', { eventId: made.event.id, photoConsent: true, method: 'card', entries: [{ playerId: maya.playerId, optionId }] })
    const registrationId = signed.registrations[0].id
    await db.query(`UPDATE event_registrations SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL WHERE id = $1`, [registrationId])
    const row = (await as(coach)('events.registrations', { eventId: made.event.id })).find((r) => r.registrationId === registrationId)!
    expect(row.markPaidMethods).toEqual(['venmo', 'zelle', 'cash'])
    const owed = (await as(coach)('money.summary', {})).owedEvents.find((o) => o.registrationId === registrationId)!
    expect(owed.markPaidMethods).toEqual(['venmo', 'zelle', 'cash'])
  })
})

describe('a waiting payment is not counted as unpaid', () => {
  it('a past lesson sent in full drops out of the Money header and the Money badge', async () => {
    const { coach, sessionId, bookingId } = await claimed(null)
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    const money = await as(coach)('money.summary', {})
    expect(money.owed.find((o) => o.bookingId === bookingId)).toBeUndefined()
    expect(money.notPaidTodo).toBeNull()
    expect((await as(coach)('coach.nav', {})).tabs.find((t) => t.key === 'money')?.badge ?? null).toBeNull()
    await as(coach)('bookings.notReceived', { bookingId })
    expect((await as(coach)('money.summary', {})).notPaidTodo).toBe('1 player hasn’t paid yet · $60')
    expect((await as(coach)('coach.nav', {})).tabs.find((t) => t.key === 'money')?.badge).toBe(1)
  })
})

describe('switching to Venmo closes an open card page', () => {
  it('cancels and expires the card checkout so it can’t be paid after the switch', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo', 'card'], cardTiming: 'at_booking' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await as(maya)('bookings.payBalance', { bookingId: booking.id })
    const { getProcessor } = await import('@/server/modules/payments/processor')
    const processor = await getProcessor()
    const expired: string[] = []
    const original = processor.expireCheckout.bind(processor)
    processor.expireCheckout = async (id: string) => { expired.push(id); return original(id) }
    try {
      await as(maya)('bookings.changeMethod', { bookingId: booking.id, method: 'venmo' })
    } finally {
      processor.expireCheckout = original
    }
    expect(await db.query(`SELECT status FROM payments WHERE booking_id = $1 AND mode = 'checkout'`, [booking.id])).toEqual([{ status: 'canceled' }])
    expect(expired).toHaveLength(1)
  })
})
