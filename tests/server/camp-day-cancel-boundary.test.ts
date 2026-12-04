import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function setup() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const startDate = daysFromToday(10)
  const dates = [startDate, addDays(startDate, 1), addDays(startDate, 2)]
  const made = await as(coach)('events.create', {
    title: 'Winter Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate, endDate: dates[2], startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  const detail = await as(coach)('events.get', { eventId: made.event.id })
  const dayIds = detail.days.map((d) => d.id)
  const optionId = detail.options[0].id
  const register = async (player: string, requestId: string, selected: number[] | null) => {
    const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId, entries: [{ playerId: player, optionId }] })
    const id = signed.registrations[0].id
    if (selected) await db.query(`UPDATE event_registrations SET day_ids = $2, price_cents = $3 WHERE id = $1`, [id, selected.map((i) => dayIds[i]), selected.length * 8000])
    return id
  }
  return { coach, dave, noah, leo, eventId: made.event.id, dates, dayIds, optionId, register }
}

const snapshot = async () => JSON.stringify({
  days: await db.query(`SELECT id, status, cancel_reason FROM event_days ORDER BY id`),
  regs: await db.query(`SELECT id, status, payment_status, price_cents, day_ids, balance_due_cents, cancelled_at FROM event_registrations ORDER BY id`),
  bookings: await db.query(`SELECT id, status, payment_status FROM bookings ORDER BY id`),
  sessions: await db.query(`SELECT id, status FROM sessions ORDER BY id`),
  notices: await db.query(`SELECT id, kind FROM notifications ORDER BY id`),
  refunds: await db.query(`SELECT id FROM refunds_due ORDER BY id`),
  payments: await db.query(`SELECT id, status, refund_requested_cents FROM payments ORDER BY id`),
})

describe('cancelling one camp day is refused before any effect when it would touch a registration with chosen days', () => {
  it('events.cancelDay and its preview refuse a covered day with no change at all, while a day only legacy (no chosen days) registrations cover still cancels as before', async () => {
    const { coach, noah, leo, eventId, dayIds, register } = await setup()
    await register(noah, 'req-boundary-1', [1, 2])
    const legacy = await register(leo, 'req-boundary-2', null)
    const before = await snapshot()
    await expect(as(coach)('events.cancelDay', { eventId, dayId: dayIds[1] })).rejects.toMatchObject({ details: { reason: 'selected_days_cancel_blocked' } })
    await expect(as(coach)('events.cancelDayPreview', { eventId, dayId: dayIds[2] })).rejects.toMatchObject({ details: { reason: 'selected_days_cancel_blocked' } })
    expect(await snapshot()).toBe(before)
    const done = await as(coach)('events.cancelDay', { eventId, dayId: dayIds[0] })
    expect(done.notified).toBe(1)
    expect((await db.query<{ status: string }>(`SELECT status FROM event_days WHERE id = $1`, [dayIds[0]]))[0].status).toBe('cancelled')
    expect((await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [legacy]))[0].status).toBe('confirmed')
  })

  it('a registration without chosen days still has every day cancellable', async () => {
    const { coach, noah, eventId, dayIds, register } = await setup()
    await register(noah, 'req-boundary-3', null)
    for (const day of dayIds) await as(coach)('events.cancelDay', { eventId, dayId: day })
    expect((await db.query<{ status: string }>(`SELECT status FROM event_days ORDER BY date`)).map((d) => d.status)).toEqual(['cancelled', 'cancelled', 'cancelled'])
  })

  it('a cancelled or released chosen-day registration no longer blocks the day', async () => {
    const { coach, noah, eventId, dayIds, register } = await setup()
    const id = await register(noah, 'req-boundary-4', [1])
    await expect(as(coach)('events.cancelDay', { eventId, dayId: dayIds[1] })).rejects.toMatchObject({ details: { reason: 'selected_days_cancel_blocked' } })
    await db.query(`UPDATE event_registrations SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [id])
    await as(coach)('events.cancelDay', { eventId, dayId: dayIds[1] })
  })
})

describe('the provider-wide day cancel refuses as a whole, before any lesson or camp day changes', () => {
  it('a rainy date with a booked lesson and a camp day carrying a chosen-day registration changes nothing; with only legacy registrations it cancels both', async () => {
    const { coach, dave, noah, leo, dates, register } = await setup()
    const lessonSession = (await makeSeries(coach, { title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 9000, startDate: dates[1], startTime: '14:00', repeatWeekdays: null })).sessionIds[0]
    await as(dave)('bookings.create', { sessionId: lessonSession, playerIds: [noah], method: 'venmo' })
    const chosen = await register(leo, 'req-boundary-5', [1, 2])
    const before = await snapshot()
    await expect(as(coach)('day.cancelPreview', { date: dates[1] })).rejects.toMatchObject({ details: { reason: 'selected_days_cancel_blocked' } })
    await expect(as(coach)('day.cancel', { date: dates[1], reason: 'Rain' })).rejects.toMatchObject({ details: { reason: 'selected_days_cancel_blocked' } })
    expect(await snapshot()).toBe(before)
    expect((await db.query<{ status: string }>(`SELECT status FROM sessions WHERE id = $1`, [lessonSession]))[0].status).toBe('scheduled')
    await db.query(`UPDATE event_registrations SET day_ids = NULL WHERE id = $1`, [chosen])
    const done = await as(coach)('day.cancel', { date: dates[1], reason: 'Rain' })
    expect(done).toMatchObject({ lessons: 1, campDays: 1 })
    expect((await db.query<{ status: string }>(`SELECT status FROM sessions WHERE id = $1`, [lessonSession]))[0].status).toBe('cancelled')
  })
})

describe('whole-camp cancellation and the family cutoff are unchanged by chosen days', () => {
  it('cancelling the whole camp works with a chosen-day registration', async () => {
    const { coach, noah, eventId, register } = await setup()
    const id = await register(noah, 'req-boundary-6', [0, 2])
    const done = await as(coach)('events.cancel', { eventId, reason: 'Weather' })
    expect(done.notified).toBe(1)
    expect((await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [id]))[0].status).not.toBe('confirmed')
  })

  it('the registrant cancel terms are identical for a chosen-day and an all-days registration with the same price, measured from the camp’s first day', async () => {
    const { dave, noah, leo, register } = await setup()
    const chosen = await register(noah, 'req-boundary-7', [2])
    const legacy = await register(leo, 'req-boundary-8', null)
    await db.query(`UPDATE event_registrations SET price_cents = 8000, payment_status = 'paid_external', paid_external_cents = 8000 WHERE id = ANY($1)`, [[chosen, legacy]])
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '5 days', ends_at = ends_at - interval '5 days'`)
    const a = await as(dave)('events.registration', { registrationId: chosen })
    const b = await as(dave)('events.registration', { registrationId: legacy })
    expect(a.cancelTerms).toEqual(b.cancelTerms)
    expect(JSON.stringify(a.cancelTerms)).toContain('50%')
  })
})
