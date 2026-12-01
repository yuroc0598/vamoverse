import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, formatDateTime, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

async function family(coach: ProviderActor) {
  const dave = await makeUser('Dave Kim')
  const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
  await as(dave)('clients.join', { slug: (await as(coach)('provider.settings', {})).slug, playerId: leo.id })
  return { dave, leo }
}

async function cardSeries() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  const { dave, leo } = await family(coach)
  const created = await as(coach)('offerings.create', {
    kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card'], cardTiming: 'at_booking', startDate: daysFromToday(2), startTime: '19:00', durationMinutes: 60,
    repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', playerId: leo.id,
  } as never)
  const accepted = await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'card' })
  await payCheckout(accepted.checkoutUrl!)
  return { coach, dave, leo, created }
}

describe('a coach series that lands on a camp they host', () => {
  it('says what clashes and offers to skip those dates or pick another time', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    const start = daysFromToday(9)
    const camp = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: start, endDate: start, startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 20000 }],
    } as never)
    await as(coach)('events.publish', { eventId: camp.event.id })
    const { leo } = await family(coach)
    const input = {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(2), startTime: '10:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(start)], holidays: 'keep', endDate: daysFromToday(16), playerId: leo.id,
    }
    const error = await as(coach)('offerings.create', input as never).catch((e) => e)
    expect(error.details).toMatchObject({ reason: 'overlap_event', choices: { cancel: 'Pick another time' } })
    expect(error.message).toMatch(/^You have Junior Camp on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}, 9:00 AM – 12:00 PM\.$/)
    expect(error.details.choices.skip).toMatch(/^Skip [A-Z][a-z]{2} [0-9]{1,2}$/)
    const created = await as(coach)('offerings.create', { ...input, skipEventDays: true } as never)
    const left = await db.query<{ startsAt: Date }>(`SELECT s.starts_at AS "startsAt" FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled'`, [created.offering.id])
    expect(left.length).toBeGreaterThan(0)
    expect(left.some((s) => new Date(s.startsAt).toISOString().slice(0, 10) === start)).toBe(false)
    expect(await db.query(`SELECT 1 FROM bookings WHERE offering_id = $1`, [created.offering.id])).toHaveLength(left.length)
  })
})

describe('coach money lines name the payer, not the kid', () => {
  it('a cancel confirm says Dave gets the money back on their card', async () => {
    const { coach, created } = await cardSeries()
    const [first] = await db.query<{ id: string; sessionId: string }>(
      `SELECT b.id, b.session_id AS "sessionId" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1`, [created.offering.id])
    await db.query(`UPDATE bookings SET payment_status = 'paid' WHERE id = $1`, [first.id])
    const view = await as(coach)('sessions.get', { sessionId: first.sessionId })
    expect(view.cancelConfirm).toContain('Dave Kim gets $90 back on their card.')
    expect(view.cancelConfirm).not.toContain('Leo Kim gets')
  })
})

describe('a lesson whose card charge is going through', () => {
  it('no-show confirm treats it as not paid yet and charges the fee to the saved card', async () => {
    const { coach, created } = await cardSeries()
    await db.query(`UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1`, [coach.providerId])
    const [first] = await db.query<{ id: string; sessionId: string }>(
      `SELECT b.id, b.session_id AS "sessionId" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1`, [created.offering.id])
    await db.query(`UPDATE bookings SET payment_status = 'charging' WHERE id = $1`, [first.id])
    await startSession(first.sessionId)
    const [entry] = await as(coach)('sessions.roster', { sessionId: first.sessionId })
    expect(entry.noShowConfirm).toBe('Mark Leo Kim as a no-show? Dave Kim’s card is charged $46.66: your $45 no-show fee plus the card fee, and Dave will be told.')
  })

  it('account deletion waits until the charge settles, for the family and the coach', async () => {
    const { coach, dave, created } = await cardSeries()
    const [first] = await db.query<{ id: string }>(
      `SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1`, [created.offering.id])
    await db.query(`UPDATE bookings SET payment_status = 'charging' WHERE id = $1`, [first.id])
    await db.query(`UPDATE sessions SET status = 'completed' WHERE offering_id = $1`, [created.offering.id])
    await expect(as(dave)('account.delete', { confirm: 'DELETE' })).rejects.toThrow('A card payment is going through. Try again in a few minutes.')
    await expect(as(coach)('account.delete', { confirm: 'DELETE' })).rejects.toThrow('A card payment is going through. Try again in a few minutes.')
  })
})

describe('families can pay any time; free cancelling ends at the deadline', () => {
  it('Venmo “I sent it” works right after booking, the page names the deadline, and there is no reminder before it', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', priceCents: 4000, methods: ['venmo', 'card'], capacity: 4, startDate: daysFromToday(3), startTime: '17:00' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    const [{ startsAt }] = await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [sessionId])
    const by = formatDateTime(new Date(new Date(startsAt).getTime() - 24 * 3_600_000), 'America/Los_Angeles')
    const detail = await as(maya)('bookings.get', { bookingId: booking.id })
    expect(detail.headline).toMatchObject({ title: `You’re booked · pay Alex Rivera by ${by}`, body: `Please pay by ${by}.` })
    expect(detail.howToPay).toMatchObject({ method: 'venmo' })
    expect(detail.payByCard).not.toBeNull()
    await expect(as(coach)('money.remind', { bookingId: booking.id })).rejects.toMatchObject({ details: { reason: 'not_started' } })
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    expect((await as(coach)('money.summary', {})).claims!.rows.map((r) => r.bookingId)).toContain(booking.id)
  })

  it('a weekly card lesson paid early is skipped by the automatic charge, and a free cancel refunds it in full with the fee', async () => {
    const { dave, created } = await cardSeries()
    const [first] = await db.query<{ id: string }>(
      `SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1`, [created.offering.id])
    const detail = await as(dave)('bookings.get', { bookingId: first.id })
    expect(detail.payByCard).toMatchObject({ totalCents: 9300 })
    const { checkoutUrl } = await as(dave)('bookings.payBalance', { bookingId: first.id } as never) as { checkoutUrl: string }
    await payCheckout(checkoutUrl)
    expect((await db.query<{ p: string }>(`SELECT payment_status AS p FROM bookings WHERE id = $1`, [first.id]))[0].p).toBe('paid')
    const { chargeDayBefore } = await import('@/server/modules/bookings/engine')
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = (SELECT session_id FROM bookings WHERE id = $1)`, [first.id])
    await chargeDayBefore(db, [first.id])
    expect(await db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'booking' AND mode = 'off_session'`, [first.id])).toEqual([])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 days', ends_at = now() + interval '3 days 1 hour' WHERE id = (SELECT session_id FROM bookings WHERE id = $1)`, [first.id])
    await as(dave)('bookings.cancel', { bookingId: first.id })
    expect(await db.query(`SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE booking_id = $1 AND purpose = 'booking'`, [first.id])).toEqual([{ r: 9000, f: 300 }])
  })
})

describe('the student page for weekly card lessons', () => {
  it('Coming up shows when the card is charged, with no “not paid yet” and no Mark paid', async () => {
    const { coach, leo } = await cardSeries()
    const page = await as(coach)('clients.get', { playerId: leo.id })
    const rows = page.comingUp!.rows
    expect(rows.length).toBeGreaterThan(1)
    for (const r of rows) {
      expect(r.paymentText).toMatch(/^Card · charged [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}$|^Charging card$/)
      expect(r).toMatchObject({ amountCents: 0, markPaidConfirm: null })
    }
  })
})
