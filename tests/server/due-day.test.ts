import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { formatDateTime } from '@/lib/time'
import { completeSessions } from '@/server/modules/bookings/engine'
import { runEffects } from '@/server/modules/payments/settlement'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, startSession } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const dayIn = (at: Date | string, timeZone: string) => formatDateTime(at, timeZone, { hour: undefined, minute: undefined })

const failedDaysAgo = async (bookingId: string, days: number) => {
  await db.query(`UPDATE bookings SET charge_failed_at = now() - make_interval(days => $2) WHERE id = $1`, [bookingId, days])
  await db.query(`UPDATE payments SET updated_at = now() - make_interval(days => $2) WHERE booking_id = $1`, [bookingId, days])
  return (await db.query<{ at: Date }>(`SELECT charge_failed_at AS at FROM bookings WHERE id = $1`, [bookingId]))[0].at
}

const billFor = async (who: Parameters<typeof as>[0], bookingId: string) => (await as(who)('payments.toPay', {}))!.items.find((i) => i.bookingId === bookingId)!

async function declinedAfterTheLesson({ methods = ['card'], card = 'declined' }: { methods?: string[]; card?: 'declined' | 'removed' } = {}) {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await db.query(`UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1`, [coach.providerId])
  const { sessionIds } = await makeSeries(coach, { methods, cardTiming: 'after_session', priceCents: 9000, kind: 'private', capacity: 1, repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
  const maya = await makeUser('Maya Chen')
  const first = await as(maya)('bookings.create', { sessionId: sessionIds[0], method: 'card' })
  await payCheckout(first.checkoutUrl)
  if (card === 'declined') await db.query(`UPDATE payment_methods SET id = id || '0002' WHERE user_id = $1`, [maya.userId])
  else await db.query(`DELETE FROM payment_methods WHERE user_id = $1`, [maya.userId])
  await startSession(sessionIds[0], 72)
  await runEffects(db, await completeSessions(db))
  const [row] = await db.query<{ status: string; paymentStatus: string; startsAt: Date; deadline: Date; timezone: string }>(
    `SELECT b.status, b.payment_status AS "paymentStatus", s.starts_at AS "startsAt", s.ends_at + interval '2 hours' AS deadline, o.timezone
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1`, [first.booking.id])
  expect(row).toMatchObject({ status: 'attended', paymentStatus: 'failed' })
  return { coach, maya, bookingId: first.booking.id, startsAt: row.startsAt, deadline: row.deadline, timeZone: row.timezone }
}

describe('a declined card’s due day', () => {
  it('is the day the charge was tried when that came after the pay-by deadline, on the bill and on the booking', async () => {
    const { maya, bookingId, deadline, timeZone } = await declinedAfterTheLesson()
    const today = dayIn(new Date(), timeZone)
    expect(dayIn(deadline, timeZone)).not.toBe(today)
    const bill = (await as(maya)('payments.toPay', {}))!.items.find((i) => i.bookingId === bookingId)!
    expect(bill.dueText).toBe(`Was due ${today}`)
    expect((await as(maya)('bookings.get', { bookingId })).headline.body).toContain(`Was due ${today}.`)
  })

  it('stays the charge time, 2 hours after the lesson, when the charge was tried before it', async () => {
    const { maya, bookingId, deadline, timeZone } = await declinedAfterTheLesson()
    await db.query(`UPDATE bookings SET charge_failed_at = $2::timestamptz - interval '2 days' WHERE id = $1`, [bookingId, deadline])
    const day = dayIn(deadline, timeZone)
    expect((await as(maya)('payments.toPay', {}))!.items.find((i) => i.bookingId === bookingId)!.dueText).toBe(`Was due ${day}`)
    expect((await as(maya)('bookings.get', { bookingId })).headline.body).toContain(`Was due ${day}.`)
  })

  it('falls back to the charge time, 2 hours after the lesson, not the day before, when no failed charge is on record, and the coach can collect it', async () => {
    const { coach, maya, bookingId, startsAt, deadline, timeZone } = await declinedAfterTheLesson()
    await db.query(`UPDATE bookings SET charge_failed_at = NULL WHERE id = $1`, [bookingId])
    const lessonDay = dayIn(deadline, timeZone)
    expect(lessonDay).not.toBe(dayIn(new Date(new Date(startsAt).getTime() - 24 * 3_600_000), timeZone))
    expect((await billFor(maya, bookingId)).dueText).toBe(`Was due ${lessonDay}`)
    expect((await as(maya)('bookings.get', { bookingId })).headline.body).toContain(`Was due ${lessonDay}.`)
    expect((await as(coach)('money.summary', {})).owed.map((o) => o.bookingId)).toContain(bookingId)
    await as(coach)('money.remind', { bookingId })
  })

  it('a card charged at booking that failed keeps the pay-by deadline before the lesson', async () => {
    const { maya, bookingId, startsAt, timeZone } = await declinedAfterTheLesson()
    await db.query(`UPDATE bookings SET card_timing = 'at_booking', charge_failed_at = NULL WHERE id = $1`, [bookingId])
    const [{ hours }] = await db.query<{ hours: number }>(`SELECT pr.cancel_window_hours AS hours FROM bookings b JOIN providers pr ON pr.id = b.provider_id WHERE b.id = $1`, [bookingId])
    const day = dayIn(new Date(new Date(startsAt).getTime() - hours * 3_600_000), timeZone)
    expect((await billFor(maya, bookingId)).dueText).toBe(`Was due ${day}`)
    expect((await as(maya)('bookings.get', { bookingId })).headline.body).toContain(`Was due ${day}.`)
  })

  it('is the day the charge was blocked when there was no card to charge', async () => {
    const { maya, bookingId, timeZone } = await declinedAfterTheLesson({ card: 'removed' })
    expect(await db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'failed'`, [bookingId])).toEqual([])
    const today = dayIn(new Date(), timeZone)
    expect((await billFor(maya, bookingId)).dueText).toBe(`Was due ${today}`)
    expect((await as(maya)('bookings.get', { bookingId })).headline.body).toContain(`Was due ${today}.`)
  })

  it('stays the day of the charge after the coach marks it paid by mistake and undoes it', async () => {
    const { coach, maya, bookingId, timeZone } = await declinedAfterTheLesson()
    const failedAt = await failedDaysAgo(bookingId, 2)
    await as(coach)('bookings.markPaid', { bookingId, method: 'cash' })
    await as(coach)('bookings.unmarkPaid', { bookingId })
    expect((await billFor(maya, bookingId)).dueText).toBe(`Was due ${dayIn(failedAt, timeZone)}`)
  })

  it('stays the day of the charge after switching to Venmo', async () => {
    const { maya, bookingId, timeZone } = await declinedAfterTheLesson({ methods: ['card', 'venmo'] })
    const failedAt = await failedDaysAgo(bookingId, 2)
    await as(maya)('bookings.changeMethod', { bookingId, method: 'venmo' })
    const bill = await billFor(maya, bookingId)
    expect(bill.method).toBe('venmo')
    expect(bill.dueText).toBe(`Was due ${dayIn(failedAt, timeZone)}`)
  })
})

describe('a card charged after the lesson is not owed before the charge is tried', () => {
  it('stays out of the owed list, the roster’s owed amount and Students from the start until 2 hours after the end; a failed charge puts it in', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['card'], cardTiming: 'after_session', priceCents: 9000, kind: 'private', capacity: 1 })
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { slug: (await as(coach)('provider.settings', {})).slug })
    const { booking, checkoutUrl } = await as(maya)('bookings.create', { sessionId, method: 'card' })
    await payCheckout(checkoutUrl)
    await db.query(`UPDATE payment_methods SET id = id || '0002' WHERE user_id = $1`, [maya.userId])
    const at = (startHoursAgo: number) =>
      db.query(`UPDATE sessions SET starts_at = now() - make_interval(mins => $2), ends_at = now() - make_interval(mins => $2) + interval '1 hour' WHERE id = $1`, [sessionId, Math.round(startHoursAgo * 60)])
    const seen = async () => {
      const money = await as(coach)('money.summary', {})
      const row = (await as(coach)('sessions.roster', { sessionId })).find((r) => r.bookingId === booking.id)!
      const student = (await as(coach)('clients.list', {})).find((c) => c.playerId === maya.playerId)!
      return { owed: money.owed.some((o) => o.bookingId === booking.id), rosterOwed: row.owedCents, remind: row.canRemind, students: student.owedCents }
    }
    const nothing = { owed: false, rosterOwed: 0, remind: false, students: 0 }
    await at(0.5)
    expect(await seen()).toEqual(nothing)
    await at(2.5)
    expect(await seen()).toEqual(nothing)
    await at(3.5)
    await runEffects(db, await completeSessions(db))
    expect((await db.query<{ p: string }>(`SELECT payment_status AS p FROM bookings WHERE id = $1`, [booking.id]))[0].p).toBe('failed')
    expect(await seen()).toEqual({ owed: true, rosterOwed: 9000, remind: true, students: 9000 })
  })
})
