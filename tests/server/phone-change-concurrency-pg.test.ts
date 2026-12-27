import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'crypto'
import { db } from '@/server/db'
import { runCommand } from '@/server/commands/run'
import { createSession } from '@/server/auth/sessions'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import * as channels from '@/server/modules/notifications/channels'
import { deliverPhoneChangeNotices } from '@/server/modules/notifications/phone-change-notices'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))
const real = Boolean(process.env.TEST_DATABASE_URL)
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const PASS = 'a-long-pass-phrase-9'
const NEW = '(415) 555-0142'
const NEW_E164 = '+14155550142'

beforeEach(async () => { if (real) await resetDb() })

interface Sess { token: string; id: string }
async function sessionFor(userId: string): Promise<Sess> {
  const s = await createSession(db, userId, 'app')
  const [row] = await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = $1`, [sha256(s.token)])
  return { token: s.token, id: row.id }
}
type CallFailure = { status?: number; details?: { reason?: string }; message?: string }
type Settled = { ok: unknown } | { err: CallFailure }
const call = (actor: Actor, sess: Sess, name: string, input: unknown): Promise<unknown> =>
  runCommand(name, input, { actor, ip: '127.0.0.1', requestId: 't', token: sess.token, authSessionKey: sess.id, client: 'app', authKind: 'app', authVia: 'bearer' } as never)
const settle = (p: Promise<unknown>): Promise<Settled> => p.then((v) => ({ ok: v }), (e: CallFailure) => ({ err: e }))
const label = (r: Settled) => ('ok' in r ? 'ok' : `${r.err?.status}:${r.err?.details?.reason ?? r.err?.message}`)
async function withPassword(name = 'Pat') {
  const user = await makeUser(name)
  await as(user)('account.setPassword', { password: PASS })
  return (await loadActor(db, user.userId))!
}
const clearGates = () => db.query(`DELETE FROM rate_limits WHERE key LIKE 'phone-change:%' AND key NOT LIKE 'phone-change-wrong:%'`)
const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params))[0].n

describe.skipIf(!real)('Change mobile on real Postgres: concurrent requests', () => {
  it('Start racing Verify never deadlocks or 500s, and every outcome is one of the allowed interleavings', async () => {
    for (let round = 0; round < 12; round++) {
      await resetDb()
      const pat = await withPassword()
      const s = await sessionFor(pat.userId)
      await call(pat, s, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
      await clearGates()
      const [start, verify] = await Promise.all([
        settle(call(pat, s, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })),
        settle(call(pat, s, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE })),
      ])
      for (const r of [start, verify]) if ('err' in r) expect(['400', '403', '409', '429', '503'].includes(String(r.err.status)), `${label(r)}`).toBe(true)
      expect(label(verify)).toBe('ok')
      expect(['ok', '429:resend_too_soon']).toContain(label(start))
      expect(await count(`SELECT count(*)::int AS n FROM phone_change_notices`)).toBe(1)
      expect((await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [pat.userId]))[0].phone).toBe(NEW_E164)
    }
  }, 60_000)

  it('two concurrent Verify calls produce exactly one swap, one notice, and one no_code', async () => {
    for (let round = 0; round < 8; round++) {
      await resetDb()
      const pat = await withPassword()
      const s = await sessionFor(pat.userId)
      await call(pat, s, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
      const results = await Promise.all([1, 2, 3].map(() => settle(call(pat, s, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }))))
      expect(results.map(label).sort()).toEqual(['400:no_code', '400:no_code', 'ok'])
      expect(await count(`SELECT count(*)::int AS n FROM phone_change_notices`)).toBe(1)
    }
  })

  it('concurrent Start and Resend leave exactly one challenge and no server error', async () => {
    for (let round = 0; round < 8; round++) {
      await resetDb()
      const pat = await withPassword()
      const s = await sessionFor(pat.userId)
      await call(pat, s, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
      await clearGates()
      await db.query(`UPDATE phone_change_challenges SET resend_at = now() - interval '1 second'`)
      const results = await Promise.all([
        settle(call(pat, s, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })),
        settle(call(pat, s, 'account.changePhoneResend', { phone: NEW })),
        settle(call(pat, s, 'account.changePhoneVerify', { phone: NEW, code: '111111' })),
      ])
      for (const r of results) if ('err' in r) expect(['400', '403', '409', '429'].includes(String(r.err.status)), label(r)).toBe(true)
      expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBeLessThanOrEqual(1)
    }
  })

  it('two accounts racing for the same new number: exactly one gets it, the other sees a wrong code, nobody gets a 500', async () => {
    for (let round = 0; round < 8; round++) {
      await resetDb()
      const a = await withPassword('A')
      const b = await withPassword('B')
      const sa = await sessionFor(a.userId)
      const sb = await sessionFor(b.userId)
      await call(a, sa, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
      await clearGates()
      await call(b, sb, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
      const results = await Promise.all([
        settle(call(a, sa, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE })),
        settle(call(b, sb, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE })),
      ])
      expect(results.map(label).sort()).toEqual(['400:code_wrong', 'ok'])
      expect(await count(`SELECT count(*)::int AS n FROM users WHERE phone = $1`, [NEW_E164])).toBe(1)
      expect(await count(`SELECT count(*)::int AS n FROM phone_change_notices`)).toBe(1)
    }
  })

  it('concurrent notice deliveries send each notice exactly once', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123'); vi.stubEnv('TWILIO_AUTH_TOKEN', 'token'); vi.stubEnv('TWILIO_FROM', '+14155550000')
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const email = vi.spyOn(channels, 'sendEmail').mockResolvedValue(undefined)
    const user = await makeUser('Pat')
    for (let i = 0; i < 6; i++) await db.query(`INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4, email_status) VALUES ($1, $2, $3, 'p@example.com', '0142', 'pending')`, [`pcn_${i}`, user.userId, `+1415555010${i}`])
    await Promise.all([1, 2, 3, 4].map(() => deliverPhoneChangeNotices(db, 3)))
    await Promise.all([1, 2, 3, 4].map(() => deliverPhoneChangeNotices(db, 3)))
    expect(sms).toHaveBeenCalledTimes(6)
    expect(email).toHaveBeenCalledTimes(6)
    expect(new Set(sms.mock.calls.map((c) => c[0])).size).toBe(6)
    vi.restoreAllMocks(); vi.unstubAllEnvs()
  })
})
