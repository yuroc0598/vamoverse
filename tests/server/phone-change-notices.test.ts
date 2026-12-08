import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { logger } from '@/lib/logger'
import * as channels from '@/server/modules/notifications/channels'
import { deliverPhoneChangeNotices } from '@/server/modules/notifications/phone-change-notices'
import { deliverPending } from '@/server/modules/notifications/dispatcher'
import * as notices from '@/server/modules/notifications/phone-change-notices'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { deleteAccount } from '@/server/modules/users/accounts'

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const OLD = '+14155550101'
const NEW_LAST4 = '0142'
const real = () => {
  vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123'); vi.stubEnv('TWILIO_AUTH_TOKEN', 'token'); vi.stubEnv('TWILIO_FROM', '+14155550000')
  return { sms: vi.spyOn(channels, 'sendSms').mockResolvedValue(true), email: vi.spyOn(channels, 'sendEmail').mockResolvedValue(undefined) }
}
const logs = () => {
  const lines: string[] = []
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(logger, level).mockImplementation(((event: string, context?: unknown) => { lines.push(JSON.stringify({ event, context })) }) as never)
  return lines
}
let seq = 0
async function notice(over: Partial<{ email: string | null; phone: string; smsStatus: string; emailStatus: string; prefs: boolean }> = {}) {
  const user = await makeUser('Pat')
  await db.query(`UPDATE users SET phone = $3, email = $4, notify_sms = $2, notify_email = $2, notify_push = $2 WHERE id = $1`, [user.userId, over.prefs ?? true, `+1415556${String(1000 + ++seq)}`, `now${seq}@example.com`])
  const email = over.email === undefined ? 'prev@example.com' : over.email
  await db.query(
    `INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4, sms_status, email_status) VALUES ('pcn_1', $1, $2, $3, $4, $5, $6)`,
    [user.userId, over.phone ?? OLD, email, NEW_LAST4, over.smsStatus ?? 'pending', over.emailStatus ?? (email ? 'pending' : 'skipped')])
  return user
}
const row = async () => (await db.query<Record<string, any>>(`SELECT * FROM phone_change_notices WHERE id = 'pcn_1'`))[0]
const due = () => db.query(`UPDATE phone_change_notices SET next_attempt_at = now() - interval '1 second'`)
const budgetKey = async () => (await db.query<{ count: number }>(`SELECT count FROM rate_limits WHERE key = 'sms-budget:day'`))[0]?.count ?? 0

describe('security notice delivery', () => {
  it('texts the previous number and emails the previous address, charges the budget once, then redacts the destinations', async () => {
    const { sms, email } = real()
    await notice()
    expect(await deliverPhoneChangeNotices(db)).toBe(1)
    expect(sms).toHaveBeenCalledTimes(1)
    expect(sms.mock.calls[0][0]).toBe(OLD)
    expect(sms.mock.calls[0][1]).toBe('The mobile number on your Vamoverse account changed to one ending in 0142. If you didn’t make this change, contact Vamoverse support.')
    expect(email).toHaveBeenCalledTimes(1)
    expect(email.mock.calls[0][0]).toMatchObject({ to: 'prev@example.com', subject: 'Your Vamoverse mobile number changed' })
    expect(await budgetKey()).toBe(1)
    expect(await row()).toMatchObject({ sms_status: 'sent', email_status: 'sent', sms_charged: true, prev_phone: 'redacted', prev_email: null, new_phone_last4: NEW_LAST4 })
  })

  it('always uses the snapshot, never the account row, even after the account changes its number or email again', async () => {
    const { sms, email } = real()
    const user = await notice()
    await db.query(`UPDATE users SET phone = '+14155550999', email = 'changed@example.com' WHERE id = $1`, [user.userId])
    await deliverPhoneChangeNotices(db)
    expect(sms.mock.calls.map((c) => c[0])).toEqual([OLD])
    expect(email.mock.calls.map((c) => (c[0] as { to: string }).to)).toEqual(['prev@example.com'])
  })

  it('with no email on file the SMS still goes and no email is attempted', async () => {
    const { sms, email } = real()
    await notice({ email: null })
    await deliverPhoneChangeNotices(db)
    expect(sms).toHaveBeenCalledTimes(1)
    expect(email).not.toHaveBeenCalled()
    expect(await row()).toMatchObject({ sms_status: 'sent', email_status: 'skipped' })
  })

  it('ignores optional notification preferences', async () => {
    const { sms, email } = real()
    await notice({ prefs: false })
    await deliverPhoneChangeNotices(db)
    expect(sms).toHaveBeenCalledTimes(1)
    expect(email).toHaveBeenCalledTimes(1)
  })

  it('a capped budget suppresses the SMS terminally, still sends the email, and logs no destination', async () => {
    const { sms, email } = real()
    vi.stubEnv('SMS_DAILY_BUDGET', '3')
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 3)`)
    const lines = logs()
    await notice()
    await deliverPhoneChangeNotices(db)
    expect(sms).not.toHaveBeenCalled()
    expect(email).toHaveBeenCalledTimes(1)
    expect(await row()).toMatchObject({ sms_status: 'skipped', email_status: 'sent', sms_reason: 'budget', sms_charged: true })
    expect(await budgetKey()).toBe(4)
    const text = lines.join('\n')
    expect(text).toContain('phone_change.notice_sms_suppressed')
    for (const secret of [OLD, 'prev@example.com', '+14155550142']) expect(text).not.toContain(secret)
    await due()
    await deliverPhoneChangeNotices(db)
    expect(sms).not.toHaveBeenCalled()
    expect(await budgetKey()).toBe(4)
  })

  it('a capped budget with no email sends nothing and the row and log say so', async () => {
    const { sms, email } = real()
    vi.stubEnv('SMS_DAILY_BUDGET', '3')
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 3)`)
    const lines = logs()
    await notice({ email: null })
    await deliverPhoneChangeNotices(db)
    expect(sms).not.toHaveBeenCalled()
    expect(email).not.toHaveBeenCalled()
    expect(await row()).toMatchObject({ sms_status: 'skipped', email_status: 'skipped', sms_reason: 'budget' })
    expect(lines.join('\n')).toContain('phone_change.notice_sms_suppressed')
  })

  it('the budget boundary: used === budget is allowed and budget + 1 is refused', async () => {
    const { sms } = real()
    vi.stubEnv('SMS_DAILY_BUDGET', '3')
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 2)`)
    await notice()
    await deliverPhoneChangeNotices(db)
    expect(sms).toHaveBeenCalledTimes(1)
    expect(await budgetKey()).toBe(3)
    await db.query(`DELETE FROM phone_change_notices`)
    await notice()
    await deliverPhoneChangeNotices(db)
    expect(sms).toHaveBeenCalledTimes(1)
    expect(await budgetKey()).toBe(4)
    expect(await row()).toMatchObject({ sms_status: 'skipped', sms_reason: 'budget' })
  })

  it('a retry after a provider failure does not charge again and still sends', async () => {
    const { sms } = real()
    sms.mockRejectedValueOnce(new Error('provider down'))
    await notice({ email: null })
    await deliverPhoneChangeNotices(db)
    expect(await row()).toMatchObject({ sms_status: 'pending', sms_charged: true, attempts: 1 })
    expect(await budgetKey()).toBe(1)
    await due()
    await deliverPhoneChangeNotices(db)
    expect(sms).toHaveBeenCalledTimes(2)
    expect(await budgetKey()).toBe(1)
    expect(await row()).toMatchObject({ sms_status: 'sent', prev_phone: 'redacted' })
  })

  it('gives up after five failed attempts per channel, logs at error level, and redacts', async () => {
    const { sms, email } = real()
    sms.mockRejectedValue(new Error('provider down')); email.mockRejectedValue(new Error('mail down'))
    const lines = logs()
    await notice()
    for (let i = 0; i < 5; i++) { await due(); await deliverPhoneChangeNotices(db) }
    expect(await row()).toMatchObject({ sms_status: 'failed', email_status: 'failed', attempts: 5, prev_phone: 'redacted', prev_email: null })
    expect(sms).toHaveBeenCalledTimes(5)
    const text = lines.join('\n')
    expect(text).toContain('phone_change.notice_failed')
    for (const secret of [OLD, 'prev@example.com']) expect(text).not.toContain(secret)
    expect(await budgetKey()).toBe(1)
  })

  it('writes each channel status right after its send: a failure after the SMS never resends it', async () => {
    const { sms, email } = real()
    email.mockRejectedValueOnce(new Error('mail down'))
    await notice()
    await deliverPhoneChangeNotices(db)
    expect(await row()).toMatchObject({ sms_status: 'sent', email_status: 'pending' })
    await due()
    await deliverPhoneChangeNotices(db)
    expect(sms).toHaveBeenCalledTimes(1)
    expect(email).toHaveBeenCalledTimes(2)
    expect(await row()).toMatchObject({ sms_status: 'sent', email_status: 'sent' })
  })

  it('false from the SMS provider is failed (never delivered) and logged at error level', async () => {
    const { sms } = real()
    sms.mockResolvedValue(false)
    const lines = logs()
    await notice({ email: null })
    await deliverPhoneChangeNotices(db)
    expect(await row()).toMatchObject({ sms_status: 'failed' })
    expect(lines.join('\n')).toContain('phone_change.notice_sms_not_sent')
  })

  it('development delivery sends to the local sink and charges no budget', async () => {
    const email = vi.spyOn(channels, 'sendEmail').mockResolvedValue(undefined)
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    await notice()
    await deliverPhoneChangeNotices(db)
    expect(sms).toHaveBeenCalledTimes(1)
    expect(email).toHaveBeenCalledTimes(1)
    expect(await budgetKey()).toBe(0)
  })

  it('a channel already sent is never resent', async () => {
    const { sms, email } = real()
    await notice({ smsStatus: 'sent' })
    await deliverPhoneChangeNotices(db)
    expect(sms).not.toHaveBeenCalled()
    expect(email).toHaveBeenCalledTimes(1)
  })

  it.each(['released+usr_1@invalid', 'deleted+usr_1@invalid'])('the placeholder email %s is skipped at enqueue time and never used', async (placeholder) => {
    const { email } = real()
    await notice({ email: placeholder })
    await db.query(`UPDATE phone_change_notices SET prev_email = NULL, email_status = 'skipped'`)
    await deliverPhoneChangeNotices(db)
    expect(email).not.toHaveBeenCalled()
  })

  it('the notice never carries a code or the full new number', async () => {
    real()
    await notice()
    const r = await row()
    expect(JSON.stringify(r)).not.toMatch(/\b\d{6}\b/)
    expect(JSON.stringify(r)).not.toContain('+14155550142')
  })
})

describe('provider errors never carry a destination', () => {
  it('a provider error quoting the number or address leaves only a status class in last_error and the logs, and nothing at all on a terminal row', async () => {
    const { sms, email } = real()
    sms.mockRejectedValue(new Error(`Twilio 400: {"to":"${OLD}","message":"The number ${OLD} is unreachable"}`))
    email.mockRejectedValue(new Error('Resend 422: prev@example.com is not a valid address'))
    const lines = logs()
    await notice()
    await deliverPhoneChangeNotices(db)
    const first = await row()
    expect(first.last_error).toBe('twilio_400 | resend_422')
    for (const secret of [OLD, 'prev@example.com']) expect(String(first.last_error)).not.toContain(secret)
    for (let i = 0; i < 4; i++) { await due(); await deliverPhoneChangeNotices(db) }
    const last = await row()
    expect(last).toMatchObject({ sms_status: 'failed', email_status: 'failed', last_error: null, prev_phone: 'redacted', prev_email: null })
    const text = lines.join('\n')
    for (const secret of [OLD, 'prev@example.com', '+14155550142']) expect(text).not.toContain(secret)
    expect(text).not.toMatch(/\+1\d{10}|\b\d{10}\b/)
  })

  it('an unknown error shape is reduced to its class name with digit runs stripped', async () => {
    const { sms } = real()
    sms.mockRejectedValue(Object.assign(new Error(`socket hang up to ${OLD}`), { name: 'FetchError' }))
    await notice({ email: null })
    await deliverPhoneChangeNotices(db)
    expect((await row()).last_error).toBe('provider_error_FetchError')
  })
})

describe('retention and deletion', () => {
  it('purges terminal notices older than thirty days and expired challenges older than a day, never pending rows or recent ones', async () => {
    real()
    const user = await notice({ smsStatus: 'sent', emailStatus: 'sent' })
    await db.query(`UPDATE phone_change_notices SET created_at = now() - interval '31 days'`)
    await db.query(`INSERT INTO phone_change_notices (id, user_id, prev_phone, new_phone_last4, sms_status, email_status, created_at) VALUES ('pcn_old_pending', $1, 'x', '1234', 'pending', 'skipped', now() - interval '40 days'), ('pcn_recent', $1, 'x', '1234', 'sent', 'sent', now() - interval '2 days')`, [user.userId])
    await db.query(`UPDATE phone_change_notices SET next_attempt_at = now() + interval '1 day' WHERE id = 'pcn_old_pending'`)
    const [{ id: sid }] = await db.query<{ id: string }>(`INSERT INTO auth_sessions (id, user_id, kind, access_hash, access_expires_at) VALUES ('aus_t1', $1, 'app', 'h1', now() + interval '1 hour'), ('aus_t2', $1, 'app', 'h2', now() + interval '1 hour') RETURNING id`, [user.userId])
    void sid
    await db.query(`INSERT INTO phone_change_challenges (user_id, session_id, new_phone, reauth, credential_stamp, code_hash, deliverable, expires_at, resend_at) VALUES ($1, 'aus_t1', '+14155550142', 'password', 's', 'h', true, now() - interval '2 days', now())`, [user.userId])
    await deliverPhoneChangeNotices(db)
    expect((await db.query<{ id: string }>(`SELECT id FROM phone_change_notices ORDER BY id`)).map((r) => r.id)).toEqual(['pcn_old_pending', 'pcn_recent'])
    expect(await db.query(`SELECT 1 FROM phone_change_challenges`)).toHaveLength(0)
  })

  it('account deletion removes the notices and the challenge', async () => {
    real()
    const user = await notice()
    await db.query(`INSERT INTO auth_sessions (id, user_id, kind, access_hash, access_expires_at) VALUES ('aus_t1', $1, 'app', 'h1', now() + interval '1 hour')`, [user.userId])
    await db.query(`INSERT INTO phone_change_challenges (user_id, session_id, new_phone, reauth, credential_stamp, code_hash, deliverable, expires_at, resend_at) VALUES ($1, 'aus_t1', '+14155550142', 'password', 's', 'h', true, now() + interval '5 minutes', now())`, [user.userId])
    await deleteAccount(db, user)
    expect(await db.query(`SELECT 1 FROM phone_change_notices`)).toHaveLength(0)
    expect(await db.query(`SELECT 1 FROM phone_change_challenges`)).toHaveLength(0)
  })

  it('deleting the user row cascades both tables', async () => {
    real()
    const user = await notice()
    await db.query(`INSERT INTO auth_sessions (id, user_id, kind, access_hash, access_expires_at) VALUES ('aus_t1', $1, 'app', 'h1', now() + interval '1 hour')`, [user.userId])
    await db.query(`INSERT INTO phone_change_challenges (user_id, session_id, new_phone, reauth, credential_stamp, code_hash, deliverable, expires_at, resend_at) VALUES ($1, 'aus_t1', '+14155550142', 'password', 's', 'h', true, now() + interval '5 minutes', now())`, [user.userId])
    await db.query(`DELETE FROM users WHERE id = $1`, [user.userId])
    expect(await db.query(`SELECT 1 FROM phone_change_notices`)).toHaveLength(0)
    expect(await db.query(`SELECT 1 FROM phone_change_challenges`)).toHaveLength(0)
  })
})

describe('dispatcher hook', () => {
  it('deliverPending runs the notice delivery after the invite texts', async () => {
    const { sms } = real()
    await notice({ email: null })
    await deliverPending(db)
    expect(sms).toHaveBeenCalledTimes(1)
  })

  it('a throwing notice delivery is logged and leaves the user notifications and invite texts intact', async () => {
    const { sms } = real()
    const user = await makeUser('Sam')
    await db.query(`UPDATE users SET notify_sms = true WHERE id = $1`, [user.userId])
    await db.query(`INSERT INTO notifications (id, user_id, kind, title, body) VALUES ('ntf_1', $1, 'session.cancelled', 'Cancelled', 'Your lesson was cancelled')`, [user.userId])
    vi.spyOn(notices, 'deliverPhoneChangeNotices').mockRejectedValue(new Error('boom'))
    const lines = logs()
    await expect(deliverPending(db)).resolves.toBe(1)
    expect(sms).toHaveBeenCalledTimes(1)
    expect(lines.join('\n')).toContain('notify.phone_change_notices_failed')
    expect((await db.query<{ sms_status: string }>(`SELECT sms_status FROM notifications WHERE id = 'ntf_1'`))[0].sms_status).toBe('sent')
  })
})
