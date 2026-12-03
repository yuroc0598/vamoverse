import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { enqueuePaymentReminders, reminderTime } from '@/server/modules/bookings/owed'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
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
  const [mia, leo] = [await kid('Mia Kim'), await kid('Leo Kim')]
  return { coach, dave, mia, leo }
}

const reminders = (owner: { bookingId?: string; registrationId?: string }) => db.query<{ id: string; kind: string; skipped: boolean }>(
  `SELECT id, kind, skipped FROM payment_reminders WHERE ${owner.bookingId ? 'booking_id' : 'registration_id'} = $1 ORDER BY sent_at, id`, [owner.bookingId ?? owner.registrationId])
const noticesFor = (userId: string) => db.query<{ dedupeKey: string | null; title: string }>(
  `SELECT dedupe_key AS "dedupeKey", title FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder' ORDER BY created_at, id`, [userId])
const todoIds = async (actor: Parameters<typeof as>[0]) => ((await as(actor)('todo.list', {})) as { cards?: { id: string }[] }).cards?.map((c) => c.id).sort() ?? []

async function owedLesson(startedHoursAgo = 1, hours = 4, methods: string[] = ['cash']) {
  const f = await setup()
  const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods, priceCents: 9000, startDate: daysFromToday(3) })
  const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia], method: methods[0] as 'cash' | 'venmo' })
  await startSession(sessionId, startedHoursAgo + hours)
  return { ...f, sessionId, bookingId: booked.booking.id }
}

describe('manual payment reminder for a booking: existing behavior', () => {
  it('one reminder row and one payer notice per send, keyed by the reminder id, and a second send inside 24 hours is refused with no write', async () => {
    const { coach, dave, bookingId } = await owedLesson()
    const first = await as(coach)('money.remind', { bookingId })
    expect(new Date(first.nextAllowedAt).getTime() - new Date(first.remindedAt).getTime()).toBe(24 * 3_600_000)
    const rows = await reminders({ bookingId })
    expect(rows).toEqual([expect.objectContaining({ kind: 'manual', skipped: false })])
    expect(await noticesFor(dave.userId)).toEqual([expect.objectContaining({ dedupeKey: `unpaid-manual:${rows[0].id}` })])
    await expect(as(coach)('money.remind', { bookingId })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'reminded_today' } })
    expect(await reminders({ bookingId })).toHaveLength(1)
    expect(await noticesFor(dave.userId)).toHaveLength(1)
  })

  it('after 24 hours a new reminder is allowed and gets its own key', async () => {
    const { coach, dave, bookingId } = await owedLesson()
    await as(coach)('money.remind', { bookingId })
    await db.query(`UPDATE payment_reminders SET sent_at = now() - interval '25 hours' WHERE booking_id = $1`, [bookingId])
    await as(coach)('money.remind', { bookingId })
    const keys = (await noticesFor(dave.userId)).map((n) => n.dedupeKey)
    expect(keys).toHaveLength(2)
    expect(new Set(keys).size).toBe(2)
    expect(await reminders({ bookingId })).toHaveLength(2)
  })

  it('is refused before the pay window opens and when nothing is owed, writing nothing', async () => {
    const f = await setup()
    const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startDate: daysFromToday(3) })
    const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia], method: 'cash' })
    await expect(as(f.coach)('money.remind', { bookingId: booked.booking.id })).rejects.toMatchObject({ details: { reason: 'not_started' } })
    await startSession(sessionId)
    await as(f.coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'cash' })
    await expect(as(f.coach)('money.remind', { bookingId: booked.booking.id })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    expect(await reminders({ bookingId: booked.booking.id })).toEqual([])
    expect(await noticesFor(f.dave.userId)).toEqual([])
  })

  it('creates no To do card for either side: the payer’s and the coach’s To do are the same before and after', async () => {
    const { coach, dave, bookingId } = await owedLesson(1, 4, ['venmo'])
    const before = [await todoIds(dave), await todoIds(coach)]
    expect(before[0].length).toBeGreaterThan(0)
    await as(coach)('money.remind', { bookingId })
    expect([await todoIds(dave), await todoIds(coach)]).toEqual(before)
  })

  it('an automatic reminder inside 24 hours of a manual one is recorded as skipped and sends nothing', async () => {
    const { coach, dave, sessionId, bookingId } = await owedLesson(1, 72)
    await as(coach)('money.remind', { bookingId })
    const [session] = await db.query<{ endsAt: Date; timezone: string }>(`SELECT s.ends_at AS "endsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])
    const now = new Date(reminderTime(session.endsAt, session.timezone, 0).getTime() + 3_600_000)
    await db.query(`UPDATE payment_reminders SET sent_at = $2 WHERE booking_id = $1`, [bookingId, new Date(now.getTime() - 2 * 3_600_000)])
    const sent = await enqueuePaymentReminders(db, now)
    expect(sent).toBe(0)
    const rows = await reminders({ bookingId })
    expect(rows.map((r) => [r.kind, r.skipped])).toEqual([['manual', false], ['auto', true]])
    expect(await noticesFor(dave.userId)).toHaveLength(1)
  })
})

describe('the sibling gap that stays open (characterization, not a fix)', () => {
  it('reminding each kid of one order today sends two reminders to the same payer: the 24 hour window is per booking, not per order', async () => {
    const f = await setup()
    const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['cash'], priceCents: 4000, startDate: daysFromToday(3) })
    const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia, f.leo], method: 'cash', requestId: 'req-remind-order-1' })
    await startSession(sessionId)
    await as(f.coach)('money.remind', { bookingId: booked.bookings[0].id })
    await as(f.coach)('money.remind', { bookingId: booked.bookings[1].id })
    expect(await noticesFor(f.dave.userId)).toHaveLength(2)
    expect(await reminders({ bookingId: booked.bookings[0].id })).toHaveLength(1)
    expect(await reminders({ bookingId: booked.bookings[1].id })).toHaveLength(1)
    await expect(as(f.coach)('money.remind', { bookingId: booked.bookings[0].id })).rejects.toMatchObject({ details: { reason: 'reminded_today' } })
    expect(await noticesFor(f.dave.userId)).toHaveLength(2)
  })
})

describe('manual reminder for a camp sign-up: existing behavior', () => {
  it('one row and one notice per send, once per 24 hours, no To do change', async () => {
    const { coach, dave, mia } = await setup()
    const made = await as(coach)('events.create', {
      title: 'Winter Junior Camp', audience: 'juniors', methods: ['cash'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'cash', entries: [{ playerId: mia, optionId }], requestId: 'req-remind-camp-1' })
    const registrationId = signed.registrations[0].id
    const before = [await todoIds(dave), await todoIds(coach)]
    await as(coach)('money.remind', { registrationId })
    expect(await reminders({ registrationId })).toEqual([expect.objectContaining({ kind: 'manual', skipped: false })])
    expect(await noticesFor(dave.userId)).toHaveLength(1)
    await expect(as(coach)('money.remind', { registrationId })).rejects.toMatchObject({ details: { reason: 'reminded_today' } })
    expect(await noticesFor(dave.userId)).toHaveLength(1)
    expect([await todoIds(dave), await todoIds(coach)]).toEqual(before)
  })
})
