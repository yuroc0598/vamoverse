import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import * as channels from '@/server/modules/notifications/channels'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers(), tasks: [] as (() => unknown)[] }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: (fn: () => unknown) => { request.tasks.push(fn) } }))
const { POST: command } = await import('@/app/api/commands/[name]/route')

beforeEach(async () => { request.tasks = []; await resetDb() })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const PASS = 'a-long-pass-phrase-9'
const NEW = '(415) 555-0142'
const flush = async () => { for (const fn of request.tasks.splice(0)) await fn() }

async function post(name: string, token: string | null, body: object = {}) {
  const all: Record<string, string> = { host: 'localhost:3000', 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }
  request.headers = new Headers(all)
  const res = await command(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers: all, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  return { status: res.status, body: (await res.json()) as { data?: Record<string, string>; error?: { code: string; message: string; details?: Record<string, string> } } }
}
async function account(name: string, opts: { password?: boolean; proof?: boolean } = {}) {
  const user = await makeUser(name)
  if (opts.password !== false) await as(user)('account.setPassword', { password: PASS })
  else await db.query(`UPDATE users SET password_hash = NULL WHERE id = $1`, [user.userId])
  const s = await createSession(db, user.userId, 'app', opts.proof ? { primaryProof: true } : {})
  return { user, token: s.token }
}

describe('Change mobile through the real command route', () => {
  it('a bearer session reaches Start and Verify with its session id: Start sends after the response and pumps nothing, Verify pumps and the notice is delivered to the previous number', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123'); vi.stubEnv('TWILIO_AUTH_TOKEN', 'token'); vi.stubEnv('TWILIO_FROM', '+14155550000')
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    vi.spyOn(channels, 'sendEmail').mockResolvedValue(undefined)
    const { user, token } = await account('Maya')
    const [{ phone: oldPhone }] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [user.userId])
    const start = await post('account.changePhoneStart', token, { phone: NEW, currentPassword: PASS })
    expect(start.status).toBe(200)
    expect(request.tasks).toHaveLength(1)
    await flush()
    expect(sms).toHaveBeenCalledTimes(1)
    expect(sms.mock.calls[0][0]).toBe('+14155550142')
    expect(String(sms.mock.calls[0][1])).toMatch(/^Vamoverse code to change your phone number: \d{6}\. It expires in 10 minutes\. If you didn't ask for it, ignore this text\.$/)
    const code = /(\d{6})/.exec(String(sms.mock.calls[0][1]))![1]
    const verify = await post('account.changePhoneVerify', token, { phone: NEW, code })
    expect(verify.status).toBe(200)
    expect(verify.body.data!.phone).toBe('+14155550142')
    expect(request.tasks).toHaveLength(1)
    await flush()
    expect(sms).toHaveBeenCalledTimes(2)
    expect(sms.mock.calls[1][0]).toBe(oldPhone)
    expect(String(sms.mock.calls[1][1])).toBe('The mobile number on your Vamoverse account changed to one ending in 0142. If you didn’t make this change, contact Vamoverse support.')
    expect((await post('account.me', token)).status).toBe(200)
  })

  it('without a session the commands answer 401', async () => {
    for (const [name, body] of [['account.changePhoneStart', { phone: NEW }], ['account.changePhoneResend', { phone: NEW }], ['account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }]] as const) {
      expect((await post(name, null, body)).status).toBe(401)
    }
  })
})

const dir = process.env.RECORD_DIR
describe.runIf(Boolean(dir))('record account.changePhone* fixtures from the real route', () => {
  it('writes the envelopes', async () => {
    mkdirSync(dir!, { recursive: true })
    const write = (name: string, who: string, suffix: string, r: { body: unknown }) => writeFileSync(join(dir!, `${name}.${who}${suffix}.json`), `${JSON.stringify(r.body, null, 2)}\n`)
    const gates = () => db.query(`DELETE FROM rate_limits WHERE key LIKE 'phone-change:resend:%' OR key LIKE 'phone-change:user:%' OR key LIKE 'phone-change:user-day:%' OR key LIKE 'phone-change:session:%'`)
    const fire = async (name: string, who: string, suffix: string, token: string | null, body: object) => { const r = await post(name, token, body); write(name, who, suffix, r); return r }

    const maya = await account('Maya')
    await fire('account.changePhoneStart', 'guest', '.error-unauthorized', null, { phone: NEW })
    await fire('account.changePhoneStart', 'player', '.error-current-password-required', maya.token, { phone: NEW })
    await fire('account.changePhoneStart', 'player', '.error-wrong-password', maya.token, { phone: NEW, currentPassword: 'not-the-password' })
    await fire('account.changePhoneStart', 'player', '.error-invalid-phone', maya.token, { phone: '555', currentPassword: PASS })
    await fire('account.changePhoneStart', 'player', '.error-phone-not-supported', maya.token, { phone: '+442071838750', currentPassword: PASS })
    await fire('account.changePhoneVerify', 'player', '.error-no-code', maya.token, { phone: NEW, code: DEV_PHONE_CODE })
    await fire('account.changePhoneResend', 'player', '.error-no-code', maya.token, { phone: NEW })
    await gates()
    await fire('account.changePhoneStart', 'player', '', maya.token, { phone: NEW, currentPassword: PASS })
    await fire('account.changePhoneResend', 'player', '.error-resend-too-soon', maya.token, { phone: NEW })
    await gates()
    await db.query(`UPDATE phone_change_challenges SET resend_at = now() - interval '1 second'`)
    await fire('account.changePhoneResend', 'player', '', maya.token, { phone: NEW })
    await fire('account.changePhoneVerify', 'player', '.error-code-wrong', maya.token, { phone: NEW, code: '111111' })
    await db.query(`UPDATE phone_change_challenges SET expires_at = now() - interval '1 minute'`)
    await fire('account.changePhoneVerify', 'player', '.error-code-expired', maya.token, { phone: NEW, code: DEV_PHONE_CODE })
    await gates()
    await fire('account.changePhoneStart', 'player', '', maya.token, { phone: NEW, currentPassword: PASS })
    for (let i = 0; i < 4; i++) await post('account.changePhoneVerify', maya.token, { phone: NEW, code: '111111' })
    await fire('account.changePhoneVerify', 'player', '.error-too-many-attempts', maya.token, { phone: NEW, code: '111111' })
    await gates()
    await db.query(`UPDATE users SET phone = '+14155550999' WHERE id = $1`, [maya.user.userId])
    await fire('account.changePhoneStart', 'player', '', maya.token, { phone: NEW, currentPassword: PASS })
    await db.query(`UPDATE users SET phone = (SELECT phone FROM users WHERE id = $1) WHERE id = $1`, [maya.user.userId])
    const sam = await account('Sam')
    await gates()
    await fire('account.changePhoneStart', 'coach', '', sam.token, { phone: NEW, currentPassword: PASS })
    await db.query(`UPDATE users SET phone = '+14155550998' WHERE id = $1`, [sam.user.userId])
    await fire('account.changePhoneVerify', 'coach', '.error-phone-changed', sam.token, { phone: NEW, code: DEV_PHONE_CODE })
    await db.query(`UPDATE users SET phone = '+14155550997' WHERE id = $1`, [sam.user.userId])
    await gates()
    await fire('account.changePhoneStart', 'coach', '', sam.token, { phone: '(415) 555-0143', currentPassword: PASS })
    await fire('account.changePhoneVerify', 'coach', '', sam.token, { phone: '(415) 555-0143', code: DEV_PHONE_CODE })
    const lee = await account('Lee', { password: false })
    await fire('account.changePhoneStart', 'lee', '.error-reauth-required', lee.token, { phone: NEW })
    for (let i = 0; i < 12; i++) await post('account.changePhoneStart', maya.token, { phone: NEW, currentPassword: PASS })
    await fire('account.changePhoneStart', 'player', '.error-rate-limited', maya.token, { phone: NEW, currentPassword: PASS })
    await db.query(`DELETE FROM rate_limits`)
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('phone-change-wrong:${maya.user.userId}', now(), 10)`)
    await fire('account.changePhoneVerify', 'player', '.error-code-locked', maya.token, { phone: NEW, code: '111111' })
    await db.query(`DELETE FROM rate_limits`)
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123'); vi.stubEnv('TWILIO_AUTH_TOKEN', 'token'); vi.stubEnv('TWILIO_FROM', '+14155550000'); vi.stubEnv('SMS_DAILY_BUDGET', '5')
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 5)`)
    await fire('account.changePhoneStart', 'player', '.error-auth-unavailable', maya.token, { phone: NEW, currentPassword: PASS })
  })
})
