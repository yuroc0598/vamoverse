import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import * as channels from '@/server/modules/notifications/channels'
import { deliverPending } from '@/server/modules/notifications/dispatcher'
import { enqueue } from '@/server/modules/notifications/outbox'
import { enqueueReminders } from '@/server/modules/notifications/reminders'
import { registerDevice } from '@/server/modules/devices/devices'
import { enqueueEventStartingReminders } from '@/server/modules/events/signups'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const futureFirstDay = () => {
  const d = new Date(Date.now() + 2 * 24 * 3600 * 1000)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}T09:00:00Z`
}

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

const at = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)) }
const NIGHT = { quietHours: true, quietFrom: '22:00', quietTo: '07:00' } as const

async function spies() {
  return {
    email: vi.spyOn(channels, 'sendEmail').mockResolvedValue(),
    sms: vi.spyOn(channels, 'sendSms').mockResolvedValue(true),
    push: vi.spyOn(channels, 'sendPush').mockResolvedValue('sent'),
  }
}

const state = async (userId: string) =>
  (await db.query<{ kind: string; email: string; sms: string; push: string; attempts: number; next: Date }>(
    `SELECT kind, email_status AS email, sms_status AS sms, push_status AS push, attempts, next_attempt_at AS next FROM notifications WHERE user_id = $1 ORDER BY kind`, [userId]))

async function lesson(start: string) {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
  await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [booking.id])
  await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1`, [sessionId, start])
  await registerDevice(db, maya.userId, { token: 'a'.repeat(64), environment: 'sandbox' })
  await db.query(`DELETE FROM notifications`)
  return { maya, bookingId: booking.id as string, sessionId }
}

async function remind(userId: string, bookingId: string, kind: 'reminder.2h' | 'reminder.24h', created: string, key = `${kind === 'reminder.2h' ? 'reminder2h' : 'reminder24h'}:${bookingId}`) {
  await enqueue(db, { userId, kind, title: 'Soon: Clinic', body: 'Maya · today', dedupeKey: key })
  await db.query(`UPDATE notifications SET created_at = $2 WHERE user_id = $1`, [userId, created])
}

const due = (userId: string) => db.query(`UPDATE notifications SET next_attempt_at = now() - interval '1 minute' WHERE user_id = $1`, [userId])

describe('a lesson reminder push', () => {
  it('uses the booking reference the real enqueue writes and the session’s current start', async () => {
    const { maya, bookingId, sessionId } = await lesson('2026-12-08T09:00:00Z')
    await db.query(`UPDATE sessions SET starts_at = now() + interval '90 minutes', ends_at = now() + interval '150 minutes' WHERE id = $1`, [sessionId])
    expect(await enqueueReminders(db)).toBeGreaterThan(0)
    const [srow] = await db.query<{ s: Date }>(`SELECT starts_at AS s FROM sessions WHERE id = $1`, [sessionId])
    expect((await db.query<{ k: string }>(`SELECT dedupe_key AS k FROM notifications WHERE user_id = $1`, [maya.userId])).map((r) => r.k)).toEqual([`reminder2h:${bookingId}:${srow.s.toISOString()}`])
    const { push, email } = await spies()
    await deliverPending(db)
    expect((await state(maya.userId))[0]).toMatchObject({ kind: 'reminder.2h', push: 'sent', email: 'sent' })
    expect(push).toHaveBeenCalledTimes(1)
    expect(email).toHaveBeenCalledTimes(1)
  })

  it('a moved lesson gets a fresh 24h reminder on rerun (76-6)', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    await db.query(`UPDATE providers SET cancel_window_hours = 1 WHERE id = $1`, [coach.providerId])
    // Change 11: private 1:1 dates of one offering (family group moves are coach-only now).
    const mk = (date: string) => makeSeries(coach, { title: 'Clinic', kind: 'private', capacity: 1, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: date })
    const aid = (await mk(daysFromToday(4))).sessionIds[0] as string
    const bid = (await mk(daysFromToday(6))).sessionIds[0] as string
    await db.query(`UPDATE sessions SET offering_id = (SELECT offering_id FROM sessions WHERE id = $1) WHERE id = $2`, [aid, bid])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = $1`, [aid])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '23 hours', ends_at = now() + interval '24 hours' WHERE id = $1`, [bid])
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: aid, method: 'venmo' }) as unknown as { booking: { id: string } }
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [booking.id])
    expect(await enqueueReminders(db)).toBe(1)
    const k1 = (await db.query<{ k: string }>(`SELECT dedupe_key AS k FROM notifications WHERE user_id = $1`, [maya.userId]))[0].k
    expect(k1.startsWith(`reminder24h:${booking.id}:`)).toBe(true)
    await as(maya)('bookings.move', { bookingId: booking.id, sessionId: bid })
    expect(await enqueueReminders(db)).toBe(1)
    const keys = (await db.query<{ k: string }>(`SELECT dedupe_key AS k FROM notifications WHERE user_id = $1 AND kind = 'reminder.24h' ORDER BY created_at`, [maya.userId])).map((r) => r.k)
    expect(keys).toHaveLength(2)
    expect(keys[1].startsWith(`reminder24h:${booking.id}:`)).toBe(true)
    expect(keys[1]).not.toBe(keys[0])
  })

  it('is sent while it is still before the start, and skipped from the start on, with nothing else changed', async () => {
    const { push, email, sms } = await spies()
    const { maya, bookingId } = await lesson('2026-12-08T15:00:00Z')
    await remind(maya.userId, bookingId, 'reminder.2h', '2026-12-08T13:30:00Z')
    at('2026-12-08T14:59:59Z')
    await deliverPending(db)
    expect((await state(maya.userId))[0]).toMatchObject({ push: 'sent', email: 'sent', sms: 'sent' })
    expect(push).toHaveBeenCalledTimes(1)

    await db.query(`UPDATE notifications SET push_status = 'pending' WHERE user_id = $1`, [maya.userId])
    await due(maya.userId)
    at('2026-12-08T15:00:00Z')
    await deliverPending(db)
    expect((await state(maya.userId))[0]).toMatchObject({ push: 'skipped', email: 'sent', sms: 'sent' })
    expect(push).toHaveBeenCalledTimes(1)
    expect(email).toHaveBeenCalledTimes(1)
    expect(sms).toHaveBeenCalledTimes(1)
    expect((await as(maya)('notifications.list', {})).items).toHaveLength(1)
  })

  it('is held to the end of quiet hours when that is still before the start, and skipped when the hold would end at or after the start', async () => {
    const { push, email } = await spies()
    const { maya, bookingId, sessionId } = await lesson('2026-12-08T15:00:01Z')
    await as(maya)('notifications.setPreferences', NIGHT)
    await remind(maya.userId, bookingId, 'reminder.2h', '2026-12-08T13:30:00Z')
    at('2026-12-08T14:30:00Z')
    await deliverPending(db)
    expect((await state(maya.userId))[0]).toMatchObject({ push: 'pending', email: 'sent', attempts: 0 })
    expect(new Date((await state(maya.userId))[0].next).toISOString()).toBe('2026-12-08T15:00:00.000Z')
    expect(push).not.toHaveBeenCalled()

    await db.query(`UPDATE sessions SET starts_at = '2026-12-08T15:00:00Z', ends_at = '2026-12-08T16:00:00Z' WHERE id = $1`, [sessionId])
    await due(maya.userId)
    await deliverPending(db)
    expect((await state(maya.userId))[0]).toMatchObject({ push: 'skipped', email: 'sent' })
    expect(push).not.toHaveBeenCalled()
    expect(email).toHaveBeenCalledTimes(1)
  })

  it('goes out when the hold ends before the start, and a deferred retry that has become stale is skipped instead', async () => {
    const { push } = await spies()
    const first = await lesson('2026-12-08T16:00:00Z')
    await as(first.maya)('notifications.setPreferences', NIGHT)
    await remind(first.maya.userId, first.bookingId, 'reminder.2h', '2026-12-08T14:00:00Z')
    at('2026-12-08T14:30:00Z')
    await deliverPending(db)
    expect((await state(first.maya.userId))[0].push).toBe('pending')
    await due(first.maya.userId)
    at('2026-12-08T15:05:00Z')
    await deliverPending(db)
    expect((await state(first.maya.userId))[0].push).toBe('sent')
    expect(push).toHaveBeenCalledTimes(1)

    await resetDb()
    push.mockClear()
    const second = await lesson('2026-12-08T16:00:00Z')
    await as(second.maya)('notifications.setPreferences', NIGHT)
    await remind(second.maya.userId, second.bookingId, 'reminder.2h', '2026-12-08T14:00:00Z')
    at('2026-12-08T14:30:00Z')
    await deliverPending(db)
    expect((await state(second.maya.userId))[0].push).toBe('pending')
    await due(second.maya.userId)
    at('2026-12-08T16:05:00Z')
    await deliverPending(db)
    expect((await state(second.maya.userId))[0]).toMatchObject({ push: 'skipped', email: 'sent' })
    expect(push).not.toHaveBeenCalled()
  })

  it('does not blanket-skip other kinds during quiet hours: they are held to the end and sent', async () => {
    const { push } = await spies()
    const { maya } = await lesson('2026-12-08T16:00:00Z')
    await as(maya)('notifications.setPreferences', NIGHT)
    await enqueue(db, { userId: maya.userId, kind: 'message.new', title: 'Hi', body: 'x' })
    at('2026-12-08T14:30:00Z')
    await deliverPending(db)
    expect((await state(maya.userId))[0]).toMatchObject({ kind: 'message.new', push: 'pending' })
    await due(maya.userId)
    at('2026-12-08T15:05:00Z')
    await deliverPending(db)
    expect((await state(maya.userId))[0].push).toBe('sent')
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('skips only the push when the booking is gone, not confirmed, the session is cancelled or moved out of its window, or the reference is missing or not theirs', async () => {
    const { push, email } = await spies()
    const changes: [string, (ids: { bookingId: string; sessionId: string }) => string][] = [
      ['booking cancelled', (ids) => `UPDATE bookings SET status = 'cancelled' WHERE id = '${ids.bookingId}'`],
      ['session cancelled', (ids) => `UPDATE sessions SET status = 'cancelled' WHERE id = '${ids.sessionId}'`],
      ['session moved later', (ids) => `UPDATE sessions SET starts_at = '2026-12-09T15:00:00Z', ends_at = '2026-12-09T16:00:00Z' WHERE id = '${ids.sessionId}'`],
      ['booking removed', (ids) => `DELETE FROM bookings WHERE id = '${ids.bookingId}'`],
    ]
    for (const [name, sql] of changes) {
      await resetDb()
      push.mockClear(); email.mockClear()
      const fresh = await lesson('2026-12-08T15:00:00Z')
      await remind(fresh.maya.userId, fresh.bookingId, 'reminder.2h', '2026-12-08T13:30:00Z')
      await db.query(sql(fresh))
      at('2026-12-08T14:00:00Z')
      await deliverPending(db)
      expect((await state(fresh.maya.userId))[0], name).toMatchObject({ kind: 'reminder.2h', push: 'skipped', email: 'sent' })
      expect(push, name).not.toHaveBeenCalled()
      expect(email, name).toHaveBeenCalledTimes(1)
    }

    await resetDb()
    push.mockClear()
    const other = await lesson('2026-12-08T15:00:00Z')
    const stranger = await makeUser('Stranger')
    await registerDevice(db, stranger.userId, { token: 'c'.repeat(64), environment: 'sandbox' })
    await db.query(`DELETE FROM notifications`)
    await remind(stranger.userId, other.bookingId, 'reminder.2h', '2026-12-08T13:30:00Z')
    await enqueue(db, { userId: other.maya.userId, kind: 'reminder.24h', title: 'No reference', body: 'x' })
    await db.query(`UPDATE notifications SET created_at = '2026-12-08T13:30:00Z'`)
    at('2026-12-08T14:00:00Z')
    await deliverPending(db)
    expect((await state(stranger.userId))[0]).toMatchObject({ push: 'skipped', email: 'sent' })
    expect((await state(other.maya.userId))[0]).toMatchObject({ push: 'skipped' })
    expect(push).not.toHaveBeenCalled()
  })
})

async function camp(firstDay: string) {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const startDate = daysFromToday(10)
  const made = await as(coach)('events.create', {
    kind: 'camp', title: 'Junior Camp', audience: 'all', methods: ['venmo'], capacity: 10,
    schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 24000 }],
  } as never)
  const eventId = made.event.id as string
  await as(coach)('events.publish', { eventId })
  const optionId = (await as(coach)('events.get', { eventId })).options[0].id
  const maya = await makeUser('Maya Chen')
  const signed = await as(maya)('events.register', { eventId, photoConsent: true, method: 'venmo', requestId: `req-${eventId}`, entries: [{ playerId: maya.playerId, optionId }] })
  const registrationId = signed.registrations[0].id as string
  await db.query(`UPDATE event_registrations SET status = 'confirmed' WHERE id = $1`, [registrationId])
  const days = await db.query<{ id: string }>(`SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at`, [eventId])
  for (const [i, day] of days.entries()) {
    await db.query(`UPDATE event_days SET starts_at = $2::timestamptz + make_interval(days => $3), ends_at = $2::timestamptz + make_interval(days => $3, hours => 3) WHERE id = $1`, [day.id, firstDay, i])
  }
  await registerDevice(db, maya.userId, { token: 'd'.repeat(64), environment: 'sandbox' })
  await db.query(`DELETE FROM notifications`)
  return { maya, eventId, registrationId, days: days.map((d) => d.id) }
}

describe('an event starting push', () => {
  const queue = async (userId: string, registrationId: string, created: string, key = `event.starting:${registrationId}`) => {
    await enqueue(db, { userId, kind: 'event.starting', title: 'Tomorrow: Junior Camp', body: 'Maya', dedupeKey: key })
    await db.query(`UPDATE notifications SET created_at = $2 WHERE user_id = $1`, [userId, created])
  }

  it('uses the registration reference the real enqueue writes and the earliest scheduled day', async () => {
    const { maya, registrationId, days } = await camp(futureFirstDay())
    await db.query(`UPDATE event_days SET starts_at = now() + interval '5 hours', ends_at = now() + interval '8 hours' WHERE id = $1`, [days[0]])
    expect(await enqueueEventStartingReminders(db)).toBeGreaterThan(0)
    expect((await db.query<{ k: string }>(`SELECT dedupe_key AS k FROM notifications WHERE user_id = $1 AND kind = 'event.starting'`, [maya.userId])).map((r) => r.k)).toEqual([`event.starting:${registrationId}`])
    const { push } = await spies()
    await deliverPending(db)
    expect((await state(maya.userId)).find((r) => r.kind === 'event.starting')).toMatchObject({ push: 'sent' })
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('is held when the hold ends before the first day and skipped at or after it, on both sides of the start', async () => {
    const { push } = await spies()
    const { maya, registrationId } = await camp('2026-12-08T15:00:01Z')
    await as(maya)('notifications.setPreferences', NIGHT)
    await queue(maya.userId, registrationId, '2026-12-08T14:00:00Z')
    at('2026-12-08T14:30:00Z')
    await deliverPending(db)
    expect((await state(maya.userId)).find((r) => r.kind === 'event.starting')).toMatchObject({ push: 'pending', email: 'sent' })
    expect(push).not.toHaveBeenCalled()
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '1 second' WHERE starts_at = '2026-12-08T15:00:01Z'`)
    await due(maya.userId)
    await deliverPending(db)
    expect((await state(maya.userId)).find((r) => r.kind === 'event.starting')).toMatchObject({ push: 'skipped', email: 'sent' })
    expect(push).not.toHaveBeenCalled()
  })

  it('skips only the push when the registration is cancelled, the event is unpublished, the day is cancelled and the next day is out of window, or it is another account’s', async () => {
    const { push, email } = await spies()
    const changes: [string, (c: Awaited<ReturnType<typeof camp>>) => string][] = [
      ['registration cancelled', (c) => `UPDATE event_registrations SET status = 'cancelled' WHERE id = '${c.registrationId}'`],
      ['event unpublished', (c) => `UPDATE events SET status = 'draft' WHERE id = '${c.eventId}'`],
      ['first day cancelled', (c) => `UPDATE event_days SET status = 'cancelled' WHERE id = '${c.days[0]}'`],
    ]
    for (const [name, sql] of changes) {
      await resetDb()
      push.mockClear(); email.mockClear()
      const c = await camp('2026-12-08T15:00:00Z')
      await queue(c.maya.userId, c.registrationId, '2026-12-08T13:00:00Z')
      await db.query(sql(c))
      at('2026-12-08T14:00:00Z')
      await deliverPending(db)
      expect((await state(c.maya.userId)).find((r) => r.kind === 'event.starting'), name).toMatchObject({ push: 'skipped', email: 'sent' })
      expect(push, name).not.toHaveBeenCalled()
    }
    await resetDb()
    push.mockClear()
    const c = await camp('2026-12-08T15:00:00Z')
    const stranger = await makeUser('Stranger')
    await registerDevice(db, stranger.userId, { token: 'e'.repeat(64), environment: 'sandbox' })
    await queue(stranger.userId, c.registrationId, '2026-12-08T13:00:00Z')
    at('2026-12-08T14:00:00Z')
    await deliverPending(db)
    expect((await state(stranger.userId))[0]).toMatchObject({ push: 'skipped' })
    expect(push).not.toHaveBeenCalled()
  })
})

// A Db handle whose authoritative-start lookups (the booking and the registration reads) fail, as a dropped connection or timeout would; everything else is the real database.
const failingLookups = (): typeof db => ({
  query: ((text: string, params?: unknown[]) => (/\.booked_by_user_id = \$2 AND [br]\.status = 'confirmed'/.test(text)
    ? Promise.reject(new Error('lookup unavailable'))
    : db.query(text, params))) as typeof db.query,
})

describe('when the authoritative start cannot be read', () => {
  const backoffSeconds = async (userId: string) =>
    (await db.query<{ s: number }>(`SELECT EXTRACT(EPOCH FROM (next_attempt_at - now()))::float AS s FROM notifications WHERE user_id = $1`, [userId]))[0].s

  it('sends no push in that dispatch, leaves the push pending on the normal backoff and keeps the email, text and in-app row', async () => {
    const { push, email, sms } = await spies()
    const { maya, sessionId } = await lesson('2026-12-08T09:00:00Z')
    await db.query(`UPDATE sessions SET starts_at = now() + interval '90 minutes', ends_at = now() + interval '150 minutes' WHERE id = $1`, [sessionId])
    expect(await enqueueReminders(db)).toBeGreaterThan(0)

    await deliverPending(failingLookups())
    const [row] = await state(maya.userId)
    expect(row).toMatchObject({ kind: 'reminder.2h', push: 'pending', email: 'sent', sms: 'sent', attempts: 1 })
    expect(push).not.toHaveBeenCalled()
    expect(email).toHaveBeenCalledTimes(1)
    expect(sms).toHaveBeenCalledTimes(1)
    const seconds = await backoffSeconds(maya.userId)
    expect(seconds).toBeGreaterThan(100)
    expect(seconds).toBeLessThanOrEqual(120)
    const [{ error }] = await db.query<{ error: string | null }>(`SELECT last_error AS error FROM notifications WHERE user_id = $1`, [maya.userId])
    expect(error).toContain('lookup unavailable')
    expect((await as(maya)('notifications.list', {})).items.map((i) => i.kind)).toEqual(['reminder.2h'])
  })

  it('does not treat a hold or a quiet-hours window as a reason to send anyway', async () => {
    const { push } = await spies()
    const { maya, bookingId } = await lesson('2026-12-08T16:00:00Z')
    await as(maya)('notifications.setPreferences', NIGHT)
    await remind(maya.userId, bookingId, 'reminder.2h', '2026-12-08T14:00:00Z')
    at('2026-12-08T14:30:00Z')
    await deliverPending(failingLookups())
    expect((await state(maya.userId))[0]).toMatchObject({ push: 'pending', attempts: 1 })
    expect(push).not.toHaveBeenCalled()
    at('2026-12-08T20:00:00Z')
    await deliverPending(failingLookups())
    expect(push).not.toHaveBeenCalled()
  })

  it('gives up like any other undeliverable push after the usual number of attempts, and sends nothing meanwhile', async () => {
    const { push } = await spies()
    const { maya, sessionId } = await lesson('2026-12-08T09:00:00Z')
    await db.query(`UPDATE sessions SET starts_at = now() + interval '90 minutes', ends_at = now() + interval '150 minutes' WHERE id = $1`, [sessionId])
    await enqueueReminders(db)
    for (let i = 0; i < 5; i++) {
      await db.query(`UPDATE notifications SET next_attempt_at = now() - interval '1 minute' WHERE user_id = $1`, [maya.userId])
      await deliverPending(failingLookups())
    }
    expect((await state(maya.userId))[0]).toMatchObject({ push: 'failed', attempts: 5 })
    expect(push).not.toHaveBeenCalled()
  })

  it('recovers: the next dispatch that can read the start decides normally', async () => {
    const { push } = await spies()
    const { maya, sessionId } = await lesson('2026-12-08T09:00:00Z')
    await db.query(`UPDATE sessions SET starts_at = now() + interval '90 minutes', ends_at = now() + interval '150 minutes' WHERE id = $1`, [sessionId])
    await enqueueReminders(db)
    await deliverPending(failingLookups())
    expect((await state(maya.userId))[0].push).toBe('pending')
    await db.query(`UPDATE notifications SET next_attempt_at = now() - interval '1 minute' WHERE user_id = $1`, [maya.userId])
    await deliverPending(db)
    expect((await state(maya.userId))[0]).toMatchObject({ push: 'sent', email: 'sent' })
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('does the same for an event starting reminder', async () => {
    const { push, email } = await spies()
    const { maya, days } = await camp(futureFirstDay())
    await db.query(`UPDATE event_days SET starts_at = now() + interval '5 hours', ends_at = now() + interval '8 hours' WHERE id = $1`, [days[0]])
    expect(await enqueueEventStartingReminders(db)).toBeGreaterThan(0)
    await deliverPending(failingLookups())
    expect((await state(maya.userId)).find((r) => r.kind === 'event.starting')).toMatchObject({ push: 'pending', email: 'sent', attempts: 1 })
    expect(push).not.toHaveBeenCalled()
    expect(email).toHaveBeenCalledTimes(1)
  })

  it('leaves untimed kinds alone: a lookup failure never affects a message push', async () => {
    const { push } = await spies()
    const { maya } = await lesson('2026-12-08T09:00:00Z')
    await enqueue(db, { userId: maya.userId, kind: 'message.new', title: 'Hi', body: 'x' })
    await deliverPending(failingLookups())
    expect((await state(maya.userId))[0]).toMatchObject({ kind: 'message.new', push: 'sent' })
    expect(push).toHaveBeenCalledTimes(1)
  })
})

describe('a payment dispute notification', () => {
  it('ignores the Payments switch but still honors channel switches and quiet hours, while other payment kinds stay switched off', async () => {
    const { push, email } = await spies()
    const maya = await makeUser('Maya Chen')
    await registerDevice(db, maya.userId, { token: 'f'.repeat(64), environment: 'sandbox' })
    await as(maya)('notifications.setPreferences', { payments: false, ...NIGHT })
    await enqueue(db, { userId: maya.userId, kind: 'payment.disputed', title: 'Dispute', body: 'A payment was disputed' })
    await enqueue(db, { userId: maya.userId, kind: 'payment.received', title: 'Paid', body: 'You were paid' })
    at('2026-12-08T14:30:00Z')
    await deliverPending(db)
    const rows = await state(maya.userId)
    expect(rows.find((r) => r.kind === 'payment.disputed')).toMatchObject({ email: 'sent', push: 'pending' })
    expect(rows.find((r) => r.kind === 'payment.received')).toMatchObject({ email: 'skipped', sms: 'skipped', push: 'skipped' })
    expect(email).toHaveBeenCalledTimes(1)
    await due(maya.userId)
    at('2026-12-08T15:05:00Z')
    await deliverPending(db)
    expect((await state(maya.userId)).find((r) => r.kind === 'payment.disputed')).toMatchObject({ push: 'sent' })
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('still respects the account’s own channel switches', async () => {
    const { push, email } = await spies()
    const maya = await makeUser('Maya Chen')
    await registerDevice(db, maya.userId, { token: '9'.repeat(64), environment: 'sandbox' })
    await db.query(`UPDATE users SET notify_email = false, notify_push = false WHERE id = $1`, [maya.userId])
    await as(maya)('notifications.setPreferences', { payments: false })
    await enqueue(db, { userId: maya.userId, kind: 'payment.disputed', title: 'Dispute', body: 'x' })
    await deliverPending(db)
    expect((await state(maya.userId))[0]).toMatchObject({ email: 'skipped', push: 'skipped' })
    expect(email).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })
})
