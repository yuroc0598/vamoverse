import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import * as channels from '@/server/modules/notifications/channels'
import { deliverPending } from '@/server/modules/notifications/dispatcher'
import { enqueue } from '@/server/modules/notifications/outbox'
import { registerDevice } from '@/server/modules/devices/devices'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

const DEFAULTS = { messages: true, groupUpdates: true, bookings: true, payments: true, invites: true, reminder24h: true, reminder2h: true, quietHours: false, quietFrom: '22:00', quietTo: '07:00' }

const rows = async (userId: string) =>
  db.query<{ kind: string; email_status: string; sms_status: string; push_status: string; attempts: number; next_attempt_at: Date }>(
    `SELECT kind, email_status, sms_status, push_status, attempts, next_attempt_at FROM notifications WHERE user_id = $1 ORDER BY kind`, [userId])

async function mocks() {
  return {
    email: vi.spyOn(channels, 'sendEmail').mockResolvedValue(),
    sms: vi.spyOn(channels, 'sendSms').mockResolvedValue(true),
    push: vi.spyOn(channels, 'sendPush').mockResolvedValue('sent'),
  }
}

describe('notifications.preferences and notifications.setPreferences', () => {
  it('returns the defaults for an account with no saved choice, without writing a row', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await as(maya)('notifications.preferences', {})).toEqual(DEFAULTS)
    expect(await db.query(`SELECT 1 FROM notification_preferences`)).toEqual([])
  })

  it('saves a partial change, keeps the rest, and answers with the whole current state', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await as(maya)('notifications.setPreferences', { messages: false, reminder2h: false })).toEqual({ ...DEFAULTS, messages: false, reminder2h: false })
    expect(await as(maya)('notifications.setPreferences', { quietHours: true, quietFrom: '21:30', quietTo: '06:15' })).toEqual({
      ...DEFAULTS, messages: false, reminder2h: false, quietHours: true, quietFrom: '21:30', quietTo: '06:15',
    })
    expect(await as(maya)('notifications.preferences', {})).toMatchObject({ messages: false, quietFrom: '21:30', quietTo: '06:15', bookings: true })
    expect(await as(maya)('notifications.setPreferences', {})).toMatchObject({ messages: false })
  })

  it('is private to the account and refuses an unknown field or a malformed time', async () => {
    const maya = await makeUser('Maya Chen')
    const dave = await makeUser('Dave Kim')
    await as(maya)('notifications.setPreferences', { payments: false })
    expect(await as(dave)('notifications.preferences', {})).toEqual(DEFAULTS)
    await expect(as(maya)('notifications.setPreferences', { userId: dave.userId } as never)).rejects.toThrow()
    for (const quietFrom of ['24:00', '7:00', '07:60', 'seven', '07:00:00', '']) {
      await expect(as(maya)('notifications.setPreferences', { quietFrom }), quietFrom).rejects.toThrow()
    }
    expect(await as(maya)('notifications.preferences', {})).toMatchObject({ payments: false, quietFrom: '22:00' })
  })

  it('needs a signed-in account', async () => {
    await expect(as(null)('notifications.preferences', {})).rejects.toThrow()
    await expect(as(null)('notifications.setPreferences', { messages: false })).rejects.toThrow()
  })
})

describe('the dispatcher honors the saved choices', () => {
  it('leaves everything unchanged for an account that never saved a choice', async () => {
    const { email, sms, push } = await mocks()
    const maya = await makeUser('Maya Chen')
    await registerDevice(db, maya.userId, { token: 'a'.repeat(64), environment: 'sandbox' })
    await enqueue(db, { userId: maya.userId, kind: 'message.new', title: 'New message', body: 'Hi' })
    await enqueue(db, { userId: maya.userId, kind: 'session.cancelled', title: 'Cancelled', body: 'Rain' })
    expect(await deliverPending(db)).toBe(2)
    expect((await rows(maya.userId)).map((r) => [r.kind, r.email_status, r.push_status])).toEqual([['message.new', 'sent', 'sent'], ['session.cancelled', 'sent', 'sent']])
    expect(email).toHaveBeenCalledTimes(2)
    expect(push).toHaveBeenCalledTimes(2)
    expect(sms).toHaveBeenCalledTimes(1)
  })

  it('skips every channel of a turned-off category, leaves the in-app row, and still sends the others', async () => {
    const { email, sms, push } = await mocks()
    const maya = await makeUser('Maya Chen')
    await registerDevice(db, maya.userId, { token: 'b'.repeat(64), environment: 'sandbox' })
    await as(maya)('notifications.setPreferences', { messages: false, payments: false })
    await enqueue(db, { userId: maya.userId, kind: 'message.new', title: 'New message', body: 'Hi' })
    await enqueue(db, { userId: maya.userId, kind: 'payment.reminder', title: 'Pay', body: 'Due' })
    await enqueue(db, { userId: maya.userId, kind: 'booking.confirmed', title: 'Booked', body: 'Tue' })
    await deliverPending(db)
    expect((await rows(maya.userId)).map((r) => [r.kind, r.email_status, r.sms_status, r.push_status])).toEqual([
      ['booking.confirmed', 'sent', 'skipped', 'sent'],
      ['message.new', 'skipped', 'skipped', 'skipped'],
      ['payment.reminder', 'skipped', 'skipped', 'skipped'],
    ])
    expect(email).toHaveBeenCalledTimes(1)
    expect(sms).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledTimes(1)
    expect((await as(maya)('notifications.list', {})).items).toHaveLength(3)
  })

  it('treats each category on its own, and a kind with no control is delivered even with everything off', async () => {
    const { email } = await mocks()
    const maya = await makeUser('Maya Chen')
    await as(maya)('notifications.setPreferences', { messages: false, groupUpdates: false, bookings: false, payments: false, invites: false, reminder24h: false, reminder2h: false })
    for (const kind of ['group.added', 'booking.invited', 'session.moved', 'connection.request', 'reminder.2h', 'certification.expiring']) {
      await enqueue(db, { userId: maya.userId, kind, title: kind, body: 'x' })
    }
    await deliverPending(db)
    expect((await rows(maya.userId)).map((r) => [r.kind, r.email_status])).toEqual([
      ['booking.invited', 'skipped'], ['certification.expiring', 'sent'], ['connection.request', 'skipped'], ['group.added', 'skipped'], ['reminder.2h', 'skipped'], ['session.moved', 'skipped'],
    ])
    expect(email).toHaveBeenCalledTimes(1)
  })

  it('turns the 24-hour and 2-hour reminders off separately', async () => {
    const { email } = await mocks()
    const maya = await makeUser('Maya Chen')
    await as(maya)('notifications.setPreferences', { reminder24h: false })
    await enqueue(db, { userId: maya.userId, kind: 'reminder.24h', title: 'Tomorrow', body: 'x' })
    await enqueue(db, { userId: maya.userId, kind: 'reminder.2h', title: 'Soon', body: 'x' })
    await deliverPending(db)
    expect((await rows(maya.userId)).map((r) => [r.kind, r.email_status])).toEqual([['reminder.24h', 'skipped'], ['reminder.2h', 'sent']])
    expect(email).toHaveBeenCalledTimes(1)
  })

  it('holds only the push during quiet hours, keeps the attempt, and sends it when the window ends', async () => {
    const { email, sms, push } = await mocks()
    const maya = await makeUser('Maya Chen')
    await registerDevice(db, maya.userId, { token: 'c'.repeat(64), environment: 'sandbox' })
    await as(maya)('notifications.setPreferences', { quietHours: true, quietFrom: '22:00', quietTo: '07:00' })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T07:30:00Z'))
    await enqueue(db, { userId: maya.userId, kind: 'session.cancelled', title: 'Cancelled', body: 'Rain' })
    expect(await deliverPending(db)).toBe(1)
    const [held] = await rows(maya.userId)
    expect(held).toMatchObject({ email_status: 'sent', sms_status: 'sent', push_status: 'pending', attempts: 0 })
    expect(email).toHaveBeenCalledTimes(1)
    expect(sms).toHaveBeenCalledTimes(1)
    expect(push).not.toHaveBeenCalled()
    const [{ at }] = await db.query<{ at: Date }>(`SELECT next_attempt_at AS at FROM notifications WHERE user_id = $1`, [maya.userId])
    expect(new Date(at).toISOString()).toBe('2026-12-08T15:00:00.000Z')

    vi.setSystemTime(new Date('2026-12-08T10:00:00Z'))
    await db.query(`UPDATE notifications SET next_attempt_at = now() - interval '1 minute' WHERE user_id = $1`, [maya.userId])
    await deliverPending(db)
    expect((await rows(maya.userId))[0]).toMatchObject({ push_status: 'pending', attempts: 0 })
    expect(push).not.toHaveBeenCalled()

    vi.setSystemTime(new Date('2026-12-08T15:05:00Z'))
    await db.query(`UPDATE notifications SET next_attempt_at = now() - interval '1 minute' WHERE user_id = $1`, [maya.userId])
    await deliverPending(db)
    expect((await rows(maya.userId))[0]).toMatchObject({ email_status: 'sent', sms_status: 'sent', push_status: 'sent' })
    expect(push).toHaveBeenCalledTimes(1)
    expect(email).toHaveBeenCalledTimes(1)
    expect(sms).toHaveBeenCalledTimes(1)
  })

  it('does not hold push outside the window or when quiet hours are off', async () => {
    const { push } = await mocks()
    const maya = await makeUser('Maya Chen')
    await registerDevice(db, maya.userId, { token: 'd'.repeat(64), environment: 'sandbox' })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T07:30:00Z'))
    await enqueue(db, { userId: maya.userId, kind: 'message.new', title: 'a', body: 'x' })
    await deliverPending(db)
    expect(push).toHaveBeenCalledTimes(1)
    await as(maya)('notifications.setPreferences', { quietHours: true, quietFrom: '22:00', quietTo: '07:00' })
    vi.setSystemTime(new Date('2026-12-08T20:00:00Z'))
    await enqueue(db, { userId: maya.userId, kind: 'message.new', title: 'b', body: 'x' })
    await deliverPending(db)
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('uses each account’s own time zone for quiet hours', async () => {
    const { push } = await mocks()
    const maya = await makeUser('Maya Chen')
    const kenji = await makeUser('Kenji Sato')
    await db.query(`UPDATE users SET timezone = 'Asia/Tokyo' WHERE id = $1`, [kenji.userId])
    for (const [i, user] of [maya, kenji].entries()) {
      await registerDevice(db, user.userId, { token: String(i).repeat(64), environment: 'sandbox' })
      await as(user)('notifications.setPreferences', { quietHours: true, quietFrom: '22:00', quietTo: '07:00' })
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T16:00:00Z'))
    await enqueue(db, { userId: maya.userId, kind: 'message.new', title: 'a', body: 'x' })
    await enqueue(db, { userId: kenji.userId, kind: 'message.new', title: 'b', body: 'x' })
    await deliverPending(db)
    expect((await rows(maya.userId))[0].push_status).toBe('sent')
    expect((await rows(kenji.userId))[0].push_status).toBe('pending')
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('does not hold the push of a turned-off category: it is skipped, not parked', async () => {
    const { push } = await mocks()
    const maya = await makeUser('Maya Chen')
    await registerDevice(db, maya.userId, { token: 'e'.repeat(64), environment: 'sandbox' })
    await as(maya)('notifications.setPreferences', { messages: false, quietHours: true, quietFrom: '22:00', quietTo: '07:00' })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T07:30:00Z'))
    await enqueue(db, { userId: maya.userId, kind: 'message.new', title: 'a', body: 'x' })
    await deliverPending(db)
    expect((await rows(maya.userId))[0]).toMatchObject({ email_status: 'skipped', sms_status: 'skipped', push_status: 'skipped' })
    expect(push).not.toHaveBeenCalled()
  })
})
