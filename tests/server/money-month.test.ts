import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { recordRefund } from '@/server/modules/payments/core'
import { applyProcessorEvent } from '@/server/modules/payments/settlement'
import { tx } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makePaidSeries, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const TZ = 'America/Los_Angeles'

async function paidBooking() {
  const { coach, sessionIds } = await makePaidSeries()
  const maya = await makeUser('Maya')
  const booked = await as(maya)('bookings.create', { sessionId: sessionIds[0] })
  await payCheckout(booked.checkoutUrl)
  const [payment] = await db.query<{ id: string; fee: number }>(`SELECT id, platform_fee_cents AS fee FROM payments WHERE booking_id = $1 AND status = 'succeeded'`, [booked.booking.id])
  return { coach, maya, bookingId: booked.booking.id, sessionId: sessionIds[0], paymentId: payment.id, fee: payment.fee }
}

const setPaidAt = (paymentId: string, iso: string) => db.query(`UPDATE payments SET paid_at = $2 WHERE id = $1`, [paymentId, iso])

describe('money by month', () => {
  it('counts a payment in the month it was paid, in the coach’s time zone', async () => {
    const { coach, paymentId, fee } = await paidBooking()
    expect(fee).toBe(80)
    await setPaidAt(paymentId, '2026-12-01T07:30:00.000Z')
    const nov = await as(coach)('money.month', { month: '2026-11' })
    expect(nov).toMatchObject({ timezone: TZ, collectedCents: 4000, refundedCents: 0, platformFeesCents: 80, netCents: 3920 })
    expect(nov.rows).toHaveLength(1)
    expect(nov.rows[0]).toMatchObject({ type: 'payment', paymentId, amountCents: 4000, platformFeeCents: 80, netCents: 3920, payerName: 'Maya' })
    expect(nov.rows[0].description).toMatch(/^Clinic · /)
    expect((await as(coach)('money.month', { month: '2026-12' })).collectedCents).toBe(0)
  })

  it('uses when the payment succeeded, not when the checkout started', async () => {
    const { coach, paymentId } = await paidBooking()
    await db.query(`UPDATE payments SET created_at = '2026-10-31T23:50:00-07:00', paid_at = '2026-11-01T00:10:00-07:00' WHERE id = $1`, [paymentId])
    expect((await as(coach)('money.month', { month: '2026-10' })).collectedCents).toBe(0)
    expect((await as(coach)('money.month', { month: '2026-11' })).collectedCents).toBe(4000)
  })

  it('counts a refund in the month it happened, with its share of the platform fee', async () => {
    const { coach, paymentId } = await paidBooking()
    await setPaidAt(paymentId, '2026-10-15T18:00:00.000Z')
    await tx((t) => recordRefund(t, paymentId, 1000, 0, 'app'))
    await db.query(`UPDATE payment_refunds SET refunded_at = '2026-11-03T18:00:00.000Z' WHERE payment_id = $1`, [paymentId])
    const oct = await as(coach)('money.month', { month: '2026-10' })
    expect(oct).toMatchObject({ collectedCents: 4000, refundedCents: 0, platformFeesCents: 80, netCents: 3920 })
    const nov = await as(coach)('money.month', { month: '2026-11' })
    expect(nov).toMatchObject({ collectedCents: 0, refundedCents: 1000, platformFeesCents: -20, netCents: -980 })
    expect(nov.rows).toEqual([expect.objectContaining({ type: 'refund', amountCents: -1000, platformFeeCents: -20, netCents: -980 })])
  })

  it('records refunds once, whether made by the app or reported by the processor', async () => {
    const { coach, bookingId, paymentId } = await paidBooking()
    await as(coach)('bookings.cancel', { bookingId })
    const [p] = await db.query<{ intent: string }>(`SELECT payment_intent_id AS intent FROM payments WHERE id = $1`, [paymentId])
    await applyProcessorEvent(db, 'evt_refund_1', { type: 'payment.refunded', paymentIntentId: p.intent, refundedCents: 4000 }, 'dev')
    const ledger = await db.query<{ amount_cents: number; source: string }>(`SELECT amount_cents, source FROM payment_refunds WHERE payment_id = $1`, [paymentId])
    expect(ledger).toEqual([{ amount_cents: 4000, source: 'app' }])
    const month = (await db.query<{ m: string }>(`SELECT to_char(refunded_at AT TIME ZONE '${TZ}', 'YYYY-MM') AS m FROM payment_refunds`))[0].m
    expect(await as(coach)('money.month', { month })).toMatchObject({ refundedCents: 4000, platformFeesCents: expect.any(Number) })
  })

  it('records a refund made outside the app (processor event) by its difference', async () => {
    const { paymentId } = await paidBooking()
    const [p] = await db.query<{ intent: string }>(`SELECT payment_intent_id AS intent FROM payments WHERE id = $1`, [paymentId])
    await applyProcessorEvent(db, 'evt_a', { type: 'payment.refunded', paymentIntentId: p.intent, refundedCents: 1500 }, 'dev')
    await applyProcessorEvent(db, 'evt_b', { type: 'payment.refunded', paymentIntentId: p.intent, refundedCents: 2500 }, 'dev')
    const ledger = await db.query<{ amount_cents: number; source: string }>(`SELECT amount_cents, source FROM payment_refunds WHERE payment_id = $1 ORDER BY refunded_at, amount_cents DESC`, [paymentId])
    expect(ledger.map((r) => r.amount_cents).sort()).toEqual([1000, 1500])
    expect(ledger.every((r) => r.source === 'processor')).toBe(true)
  })

  it('counts money marked paid outside the app as money in, and disputes as a separate line', async () => {
    const { coach, paymentId } = await paidBooking()
    const [p] = await db.query<{ intent: string }>(`SELECT payment_intent_id AS intent FROM payments WHERE id = $1`, [paymentId])
    await applyProcessorEvent(db, 'evt_dispute', { type: 'payment.disputed', paymentIntentId: p.intent }, 'dev')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['cash'], priceCents: 3500, title: 'Cash clinic', startTime: '08:00' })
    const sam = await makeUser('Sam')
    const { booking } = await as(sam)('bookings.create', { sessionId })
    await as(coach)('bookings.markPaid', { bookingId: booking.id })
    const month = (await db.query<{ m: string }>(`SELECT to_char(now() AT TIME ZONE '${TZ}', 'YYYY-MM') AS m`))[0].m
    const report = await as(coach)('money.month', { month })
    expect(report).toMatchObject({ collectedCents: 7500, disputedCents: 4000, paidOutsideCents: 3500, netCents: 7420 })
    expect(report.rows.map((r) => r.type).sort()).toEqual(['dispute', 'paid_outside', 'payment'])
  })

  it('counts lessons someone was booked into, attended or missed', async () => {
    const coach = await makeProvider()
    const { sessionIds } = await makeSeries(coach, { repeatWeekdays: [0, 1, 2, 3, 4, 5, 6], capacity: 4 })
    const maya = await makeUser('Maya')
    for (const id of sessionIds.slice(0, 3)) await as(maya)('bookings.create', { sessionId: id })
    const month = (await db.query<{ m: string }>(`SELECT to_char((now() AT TIME ZONE '${TZ}') - interval '1 month', 'YYYY-MM') AS m`))[0].m
    for (const [i, id] of sessionIds.slice(0, 3).entries())
      await db.query(`UPDATE sessions SET starts_at = ($2 || '-10 10:00')::timestamp AT TIME ZONE '${TZ}' + make_interval(hours => $3), ends_at = ($2 || '-10 11:00')::timestamp AT TIME ZONE '${TZ}' + make_interval(hours => $3) WHERE id = $1`, [id, month, i * 2])
    const [a, b] = await db.query<{ id: string }>(`SELECT id FROM bookings ORDER BY created_at`)
    await as(coach)('bookings.attendance', { bookingId: a.id, outcome: 'attended' })
    await as(coach)('bookings.attendance', { bookingId: b.id, outcome: 'no_show' })
    expect((await as(coach)('money.month', { month })).sessionsCount).toBe(3)
  })

  it('exports the same rows as CSV, adding up to the totals, with formulas defused', async () => {
    const { coach, paymentId } = await paidBooking()
    await db.query(`UPDATE users SET display_name = '=HYPERLINK("x")' WHERE id = (SELECT payer_user_id FROM payments WHERE id = $1)`, [paymentId])
    await setPaidAt(paymentId, '2026-11-10T18:00:00.000Z')
    await tx((t) => recordRefund(t, paymentId, 4000, 0, 'app'))
    await db.query(`UPDATE payment_refunds SET refunded_at = '2026-11-12T18:00:00.000Z'`)
    const report = await as(coach)('money.month', { month: '2026-11' })
    const { filename, csv } = await as(coach)('money.monthCsv', { month: '2026-11' })
    expect(filename).toBe('vamoverse-2026-11.csv')
    const lines = csv.trim().split('\r\n')
    expect(lines[0]).toBe('Date,Type,Description,Payer,Purpose,Price,Processing fee,Platform fee,Net,Payment ID')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain(`"'=HYPERLINK(""x"")"`)
    expect(lines[1].startsWith('2026-11-10 10:00,Payment,')).toBe(true)
    const amounts = lines.slice(1).map((l) => l.split(',').slice(-5, -1).map(Number))
    expect(amounts).toEqual([[40, 1.51, 0.8, 39.2], [-40, 0, -0.8, -39.2]])
    const total = (i: number) => Math.round(amounts.reduce((n, a) => n + a[i] * 100, 0))
    expect(total(0)).toBe(report.collectedCents - report.refundedCents)
    expect(total(1)).toBe(report.processingFeesCents)
    expect(total(2)).toBe(report.platformFeesCents)
    expect(total(3)).toBe(report.netCents)
  })

  it('shows only the coach’s own money, validates the month, and leaves the 30-day summary as it was', async () => {
    const { coach } = await paidBooking()
    const other = await makeProvider('Coach Bo')
    const month = (await db.query<{ m: string }>(`SELECT to_char(now() AT TIME ZONE '${TZ}', 'YYYY-MM') AS m`))[0].m
    expect((await as(other)('money.month', { month })).rows).toEqual([])
    await expect(as(coach)('money.month', { month: '2026-13' })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(await makeUser())('money.month', { month })).rejects.toMatchObject({ code: 'forbidden' })
    expect(await as(coach)('money.summary', {})).toMatchObject({ collectedCents: 4000, feesCents: 80 })
    expect((await as(coach)('money.month', { month })).firstMonth).toBe(month)
  })
})
