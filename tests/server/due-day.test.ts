import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { formatDateTime } from '@/lib/time'
import { completeSessions } from '@/server/modules/bookings/engine'
import { runEffects } from '@/server/modules/payments/settlement'
import { resetDb } from '../helpers/db'
import { makePaidSeries, makeUser, payCheckout, startSession } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const dayIn = (at: Date | string, timeZone: string) => formatDateTime(at, timeZone, { hour: undefined, minute: undefined })

async function declinedAfterTheLesson() {
  const { coach, sessionIds } = await makePaidSeries({ methods: ['card'], cardTiming: 'after_session', priceCents: 9000, kind: 'private', capacity: 1, repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
  const maya = await makeUser('Maya Chen')
  const first = await as(maya)('bookings.create', { sessionId: sessionIds[0] })
  await payCheckout(first.checkoutUrl)
  await db.query(`UPDATE payment_methods SET id = id || '0002' WHERE user_id = $1`, [maya.userId])
  await startSession(sessionIds[0], 72)
  await runEffects(db, await completeSessions(db))
  const [row] = await db.query<{ status: string; paymentStatus: string; deadline: Date; timezone: string }>(
    `SELECT b.status, b.payment_status AS "paymentStatus", s.starts_at - make_interval(hours => pr.cancel_window_hours) AS deadline, o.timezone
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id WHERE b.id = $1`, [first.booking.id])
  expect(row).toMatchObject({ status: 'attended', paymentStatus: 'failed' })
  return { coach, maya, bookingId: first.booking.id, deadline: row.deadline, timeZone: row.timezone }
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

  it('stays the pay-by deadline when the charge was tried before it', async () => {
    const { maya, bookingId, deadline, timeZone } = await declinedAfterTheLesson()
    await db.query(`UPDATE payments SET updated_at = $2::timestamptz - interval '2 days' WHERE booking_id = $1 AND status = 'failed'`, [bookingId, deadline])
    const day = dayIn(deadline, timeZone)
    expect((await as(maya)('payments.toPay', {}))!.items.find((i) => i.bookingId === bookingId)!.dueText).toBe(`Was due ${day}`)
    expect((await as(maya)('bookings.get', { bookingId })).headline.body).toContain(`Was due ${day}.`)
  })

  it('falls back to the pay-by deadline when no failed charge is on record', async () => {
    const { maya, bookingId, deadline, timeZone } = await declinedAfterTheLesson()
    await db.query(`DELETE FROM payments WHERE booking_id = $1 AND status = 'failed'`, [bookingId])
    expect((await as(maya)('payments.toPay', {}))!.items.find((i) => i.bookingId === bookingId)!.dueText).toBe(`Was due ${dayIn(deadline, timeZone)}`)
  })
})
