import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday, formatDateTime } from '@/lib/time'
import { cashWhen } from '@/server/modules/bookings/owed'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, startSession, legacyNotReceived } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const TZ = 'America/Los_Angeles'

async function matchPlay(coach: ProviderActor, overrides: Record<string, unknown> = {}) {
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Match Play', priceCents: 3000, methods: ['cash', 'venmo'], capacity: 4, startDate: daysFromToday(10), startTime: '10:00', ...overrides })
  const [{ startsAt }] = await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [sessionId])
  return { sessionId, startsAt }
}

const dayOnly = (at: Date) => formatDateTime(at, TZ, { hour: undefined, minute: undefined })

describe('a cash booking is paid at the court on the day, everywhere', () => {
  it('the booking banner names the lesson time and says the same as Money', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionId, startsAt } = await matchPlay(coach)
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    const bill = (await as(maya)('payments.toPay', {}))!.items.find((i) => i.bookingId === booking.id)!
    expect(bill.dueText).toBe(`Bring $30 cash to the lesson (${cashWhen(startsAt, TZ)})`)
    const { headline } = await as(maya)('bookings.get', { bookingId: booking.id })
    expect(headline).toEqual({ tone: 'wait', title: `You’re booked · pay Alex Rivera by ${formatDateTime(startsAt, TZ)}`, body: `${bill.dueText}.` })
  })

  it('Venmo keeps the pay-by deadline before the lesson', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionId, startsAt } = await matchPlay(coach)
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    const by = formatDateTime(new Date(startsAt.getTime() - 24 * 3_600_000), TZ)
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).headline).toMatchObject({ title: `You’re booked · pay Alex Rivera by ${by}`, body: `Please pay by ${by}.` })
  })

  it('a cash request and its approval name the lesson day, not the day before', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionId, startsAt } = await matchPlay(coach, { levelSystem: 'ntrp', levelMin: 3.5, levelMax: 4.5 })
    const maya = await makeUser('Maya Chen')
    const request = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    expect(request.booking.status).toBe('requested')
    expect((await as(maya)('bookings.get', { bookingId: request.booking.id })).headline.body).toContain(`If Alex says yes, pay $30 by ${dayOnly(startsAt)}.`)
    await as(coach)('bookings.approve', { bookingId: request.booking.id })
    const [notice] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.approved'`, [maya.userId])
    expect(notice.body).toContain(`Pay $30 by ${dayOnly(startsAt)}.`)
    expect(notice.body).not.toContain(dayOnly(new Date(startsAt.getTime() - 24 * 3_600_000)))
  })
})

describe('the coach sees a cash booking as owed only once the lesson starts', () => {
  const inHours = (sessionId: string, hours: number) =>
    db.query(`UPDATE sessions SET starts_at = now() + make_interval(hours => $2), ends_at = now() + make_interval(hours => $2) + interval '1 hour' WHERE id = $1`, [sessionId, hours])

  it('3 hours before the lesson cash is coming up and can’t be reminded from Money or the roster, while Venmo is owed; once it starts cash is owed too', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionId } = await matchPlay(coach)
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Lee')])
    const cash = (await as(maya)('bookings.create', { sessionId, method: 'cash' })).booking.id
    const venmo = (await as(sam)('bookings.create', { sessionId, method: 'venmo' })).booking.id
    await inHours(sessionId, 3)
    const money = await as(coach)('money.summary', {})
    expect(money.owed.map((o) => o.bookingId)).toEqual([venmo])
    expect(money.comingUp!.rows.map((r) => r.bookingId)).toEqual([cash])
    const remindOnRoster = async () => Object.fromEntries((await as(coach)('sessions.roster', { sessionId })).map((r) => [r.bookingId, [r.canRemind, r.actions.remind]]))
    expect(await remindOnRoster()).toEqual({ [cash]: [false, false], [venmo]: [true, true] })
    await expect(as(coach)('money.remind', { bookingId: cash })).rejects.toMatchObject({ details: { reason: 'not_started' } })
    await as(coach)('money.remind', { bookingId: venmo })
    await startSession(sessionId)
    expect((await remindOnRoster())[cash]).toEqual([true, true])
    expect((await as(coach)('money.summary', {})).owed.map((o) => o.bookingId).sort()).toEqual([cash, venmo].sort())
    await as(coach)('money.remind', { bookingId: cash })
  })

  it('marking a cash lesson not paid before it starts says no reminders go out yet', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionId } = await matchPlay(coach)
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    await inHours(sessionId, 3)
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'cash' })
    await db.query(`UPDATE bookings SET paid_external_at = now() - interval '1 day' WHERE id = $1`, [booking.id])
    await db.query(`UPDATE outside_receipts SET received_at = now() - interval '1 day' WHERE booking_id = $1`, [booking.id])
    const fix = async () => (await as(coach)('sessions.roster', { sessionId })).find((r) => r.bookingId === booking.id)!.paidFix!.notPaidConfirm
    expect(await fix()).toMatch(/ as not paid\? Maya Chen isn’t told now\.$/)
    await startSession(sessionId)
    expect(await fix()).toMatch(/; the usual payment reminders will go out\.$/)
  })
})

describe('after “I sent it”, cards show the way it was sent', () => {
  it('booking detail, My bookings and Calendar say Venmo until the coach answers, and the coach sees it under claims', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionId } = await matchPlay(coach)
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    const from = daysFromToday(0)
    const chip = async () => (await as(maya)('calendar.list', { from, to: addDays(from, 13), timezone: TZ })).items.find((i) => i.link.bookingId === booking.id)!.pay
    const coachRow = async () => (await as(coach)('money.summary', {})).comingUp?.rows.find((r) => r.bookingId === booking.id)
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).priceText).toBe('$30 · Cash')
    expect(await chip()).toEqual({ key: 'pay_at_court', label: 'Pay at court' })
    expect((await coachRow())?.methodText).toBe('Cash')

    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).priceText).toBe('$30 · Venmo')
    expect((await as(maya)('bookings.mine', {})).find((b) => b.id === booking.id)!.priceText).toBe('$30 · Venmo')
    expect((await as(maya)('bookings.mine', {})).find((b) => b.id === booking.id)).not.toHaveProperty('shownMethod')
    expect(await chip()).toEqual({ key: 'sent', label: 'You paid $30 · waiting for Alex' })
    expect((await coachRow())).toBeUndefined()
    expect((await as(coach)('money.summary', {})).claims!.rows.find((r) => r.bookingId === booking.id)!.text).toContain('Venmo')
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).booking.payMethod).toBe('cash')

    await legacyNotReceived({ bookingId: booking.id })
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).priceText).toBe('$30 · Cash')
    expect(await chip()).toEqual({ key: 'pay_at_court', label: 'Pay at court' })
  })

  it('once the coach confirms it, the booking is paid by Venmo', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionId } = await matchPlay(coach)
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).priceText).toBe('$30 · Venmo')
  })
})
