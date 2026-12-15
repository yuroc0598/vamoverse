import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'crypto'
import { Client } from 'pg'
import { db, type Db } from '@/server/db'
import { changePassword } from '@/server/modules/users/password-step-up'
import { runCommand, getCommand } from '@/server/commands/run'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import { ensureOAuthUser } from '@/server/mcp/oauth/users'
import { hashOAuthToken, resolveOAuthToken } from '@/server/mcp/oauth/tokens'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { DEV_PHONE_CODE, signInWithPassword } from '@/server/modules/users/auth'
import { logger } from '@/lib/logger'
import * as channels from '@/server/modules/notifications/channels'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const hook = vi.hoisted(() => ({ tasks: [] as (() => Promise<void> | void)[], throws: false }))
vi.mock('next/server', async (load) => ({
  ...(await load<typeof import('next/server')>()),
  after: (fn: () => Promise<void> | void) => {
    if (hook.throws) throw new Error('after() outside a request scope')
    hook.tasks.push(fn)
  },
}))
const flush = async () => { for (const fn of hook.tasks.splice(0)) await fn() }

beforeEach(async () => { hook.tasks = []; hook.throws = false; await resetDb() })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const PASS = 'a-long-pass-phrase-9'
const NEXT = 'another-long-pass-phrase-7'

interface Out { proof: string; expiresAt: string; resendAt: string; attemptsLeft: number; phoneText: string; changed: boolean; signedOutOtherDevices: number }
interface Sess { token: string; id: string }
async function sessionFor(userId: string, opts: { kind?: 'app' | 'web'; resetUntil?: Date } = {}): Promise<Sess> {
  const s = await createSession(db, userId, opts.kind ?? 'app', opts.resetUntil ? { passwordResetUntil: opts.resetUntil } : {})
  const [row] = await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = $1`, [sha256(s.token)])
  return { token: s.token, id: row.id }
}
const call = (actor: Actor, sess: Sess | null, name: string, input: unknown) =>
  runCommand(name, input, { actor, ip: '127.0.0.1', requestId: 't', token: sess?.token ?? null, authSessionKey: sess?.id ?? null, client: 'app', authKind: 'app', authVia: 'bearer' }) as Promise<Out>
const alive = async (token: string) => Boolean(await sessionForToken(db, token))
const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params))[0].n
const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.message}`)
const rowOf = async (userId: string) => (await db.query<Record<string, unknown>>(`SELECT * FROM password_change_proofs WHERE user_id = $1`, [userId]))[0]

async function withPassword(name = 'Pat') {
  const user = await makeUser(name)
  await as(user)('account.setPassword', { password: PASS })
  return (await loadActor(db, user.userId))!
}
async function passwordless(name = 'Lee') {
  const user = await makeUser(name)
  await db.query(`UPDATE users SET password_hash = NULL WHERE id = $1`, [user.userId])
  return (await loadActor(db, user.userId))!
}
const phoneOf = async (id: string) => (await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [id]))[0].phone
const passwordWorks = async (userId: string, password: string) => signInWithPassword(db, await phoneOf(userId), password, null).then(() => true, () => false)

async function devices(userId: string, mine: Sess, other: Sess) {
  await db.query(`INSERT INTO devices (id, user_id, token, environment, registration, registration_session) VALUES ('dev1', $1, $2, 'sandbox', 'apns', $3), ('dev2', $1, $4, 'sandbox', 'apns', $5)`, [userId, 'a'.repeat(64), mine.id, 'b'.repeat(64), other.id])
}

describe('Change password: the current password path', () => {
  it('proof then change: this session and this device stay, every other session and device go, and the new password works', async () => {
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    const other = await sessionFor(pat.userId, { kind: 'web' })
    await devices(pat.userId, mine, other)
    const got = await call(pat, mine, 'account.passwordProof', { currentPassword: PASS })
    expect(got.proof).toMatch(/^pwp_[A-Za-z0-9_-]{43}$/)
    const ttl = new Date(got.expiresAt).getTime() - Date.now()
    expect(ttl).toBeGreaterThan(9 * 60_000)
    expect(ttl).toBeLessThanOrEqual(10 * 60_000)
    const done = await call(pat, mine, 'account.changePassword', { proof: got.proof, password: NEXT })
    expect(done).toEqual({ changed: true, signedOutOtherDevices: 1 })
    expect(await passwordWorks(pat.userId, NEXT)).toBe(true)
    expect(await passwordWorks(pat.userId, PASS)).toBe(false)
    expect(await alive(mine.token)).toBe(true)
    expect(await alive(other.token)).toBe(false)
    expect((await db.query<{ id: string }>(`SELECT id FROM devices ORDER BY id`)).map((r) => r.id)).toEqual(['dev1'])
  })

  it('changePassword disconnects assistants: token rejected, grants revoked, session kept', async () => {
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    await ensureOAuthUser(db, { id: pat.userId, email: `${pat.userId}@example.com`, name: 'Pat' })
    await db.query(`INSERT INTO "oauthClient" ("id", "clientId", "redirectUris", "name", "scopes") VALUES ('oc_pw', 'claude', '[]', 'Claude', '["read","write"]')`)
    await db.query(`INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, 'claude', 'Claude', '{read,write}', '{}')`, [pat.userId])
    const raw = 'vamo_at_pwchangeprobetoken000001'
    await db.query(`INSERT INTO "oauthAccessToken" ("id", "token", "clientId", "userId", "expiresAt", "createdAt", "scopes") VALUES ('oat_pw', $2, 'claude', $1, now() + interval '1 hour', now(), '["read"]')`, [pat.userId, hashOAuthToken(raw)])
    expect(await resolveOAuthToken(db, raw)).toMatchObject({ userId: pat.userId })
    const got = await call(pat, mine, 'account.passwordProof', { currentPassword: PASS })
    await call(pat, mine, 'account.changePassword', { proof: got.proof, password: NEXT })
    expect(await resolveOAuthToken(db, raw)).toBeNull()
    expect(await db.query(`SELECT count(*)::int AS n FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL`, [pat.userId])).toEqual([{ n: 0 }])
    expect(await alive(mine.token)).toBe(true)
  })

  it('stores only keyed hashes: no proof, code or password text reaches the table or the logs', async () => {
    const spies = [vi.spyOn(logger, 'info'), vi.spyOn(logger, 'error'), vi.spyOn(logger, 'warn')]
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    const got = await call(pat, mine, 'account.passwordProof', { currentPassword: PASS })
    const row = await rowOf(pat.userId)
    expect(JSON.stringify(row)).not.toContain(got.proof)
    expect(row.proof_hash).toMatch(/^[0-9a-f]{64}$/)
    await call(pat, mine, 'account.changePassword', { proof: got.proof, password: NEXT })
    const after = JSON.stringify(await rowOf(pat.userId))
    expect(after).not.toContain(NEXT)
    expect(after).not.toContain(got.proof)
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls))
    for (const secret of [got.proof, NEXT, PASS]) expect(logged).not.toContain(secret)
  })

  it('a wrong password counts down with the same typed failure as setPassword and creates no proof; an empty one and a password-less account are told apart', async () => {
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    const e = await call(pat, mine, 'account.passwordProof', { currentPassword: 'wrong-wrong-1' }).catch((x) => x)
    expect(e.status).toBe(400)
    expect(e.details).toMatchObject({ reason: 'wrong_password', field: 'currentPassword', attemptsLeft: 9 })
    expect(await rowOf(pat.userId)).toBeUndefined()
    expect(await reason(call(pat, mine, 'account.passwordProof', { currentPassword: '' }))).toBe('400:current_password_required')
    const lee = await passwordless()
    const leeSession = await sessionFor(lee.userId)
    expect(await reason(call(lee, leeSession, 'account.passwordProof', { currentPassword: PASS }))).toBe('400:no_password')
  })

  it('fails closed without a session id on all four commands and writes nothing', async () => {
    const pat = await withPassword()
    for (const [name, input] of [['account.passwordProof', { currentPassword: PASS }], ['account.passwordCodeSend', {}], ['account.passwordCodeVerify', { code: DEV_PHONE_CODE }], ['account.changePassword', { proof: `pwp_${'a'.repeat(43)}`, password: NEXT }]] as const) {
      expect(await reason(call(pat, null, name, input))).toBe('403:proof_invalid')
    }
    expect(await count(`SELECT count(*)::int AS n FROM password_change_proofs`)).toBe(0)
  })

  it('a reset-code session cannot ask for or use a proof', async () => {
    const pat = await withPassword()
    const reset = await sessionFor(pat.userId, { resetUntil: new Date(Date.now() + 600_000) })
    expect(await reason(call(pat, reset, 'account.passwordProof', { currentPassword: PASS }))).toBe('403:proof_invalid')
    expect(await rowOf(pat.userId)).toBeUndefined()
  })
})

describe('Change password: the text-code path', () => {
  it('send, verify, change: the code goes to the current verified number, resendAt is thirty seconds out, and a password-less account sets its first password', async () => {
    const lee = await passwordless()
    const mine = await sessionFor(lee.userId)
    const sent = await call(lee, mine, 'account.passwordCodeSend', {})
    expect(Object.keys(sent).sort()).toEqual(['attemptsLeft', 'expiresAt', 'phoneText', 'resendAt'])
    expect(sent.attemptsLeft).toBe(5)
    const gap = new Date(sent.resendAt).getTime() - Date.now()
    expect(gap).toBeGreaterThan(25_000)
    expect(gap).toBeLessThanOrEqual(30_000)
    expect(await reason(call(lee, mine, 'account.passwordCodeSend', {}))).toBe('429:resend_too_soon')
    const proof = await call(lee, mine, 'account.passwordCodeVerify', { code: DEV_PHONE_CODE })
    expect(proof.proof).toMatch(/^pwp_/)
    expect(await call(lee, mine, 'account.changePassword', { proof: proof.proof, password: NEXT })).toEqual({ changed: true, signedOutOtherDevices: 0 })
    expect(await passwordWorks(lee.userId, NEXT)).toBe(true)
    expect((await loadActor(db, lee.userId))!.hasPassword).toBe(true)
  })

  it('the resend failure carries the authoritative resendAt, and a second send after the cooldown replaces the code', async () => {
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    const first = await call(pat, mine, 'account.passwordCodeSend', {})
    const e = await call(pat, mine, 'account.passwordCodeSend', {}).catch((x) => x)
    expect(Math.abs(new Date(e.details.resendAt).getTime() - new Date(first.resendAt).getTime())).toBeLessThan(1000)
    await db.query(`DELETE FROM rate_limits WHERE key LIKE 'password-step-up:resend:%'`)
    const again = await call(pat, mine, 'account.passwordCodeSend', {})
    expect(new Date(again.resendAt).getTime()).toBeGreaterThan(new Date(first.resendAt).getTime())
    expect(await count(`SELECT count(*)::int AS n FROM password_change_proofs`)).toBe(1)
  })

  it('wrong codes count down, the fifth ends the code, an expired or missing code is told apart, and ten a day lock the account', async () => {
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    expect(await reason(call(pat, mine, 'account.passwordCodeVerify', { code: '123456' }))).toBe('400:no_code')
    await call(pat, mine, 'account.passwordCodeSend', {})
    const seen: unknown[] = []
    for (let i = 0; i < 4; i++) {
      const e = await call(pat, mine, 'account.passwordCodeVerify', { code: '111111' }).catch((x) => x)
      seen.push(`${e.status}:${e.details.reason}:${e.details.attemptsLeft}:${e.details.field}`)
    }
    expect(seen).toEqual(['400:code_wrong:4:code', '400:code_wrong:3:code', '400:code_wrong:2:code', '400:code_wrong:1:code'])
    expect(await reason(call(pat, mine, 'account.passwordCodeVerify', { code: '111111' }))).toBe('400:too_many_attempts')
    expect(await reason(call(pat, mine, 'account.passwordCodeVerify', { code: DEV_PHONE_CODE }))).toBe('400:too_many_attempts')
    await db.query(`DELETE FROM rate_limits WHERE key LIKE 'password-step-up:resend:%'`)
    await call(pat, mine, 'account.passwordCodeSend', {})
    await db.query(`UPDATE password_change_proofs SET expires_at = now() - interval '1 second'`)
    expect(await reason(call(pat, mine, 'account.passwordCodeVerify', { code: DEV_PHONE_CODE }))).toBe('400:code_expired')
    await db.query(`DELETE FROM password_change_proofs`)
    await db.query(`INSERT INTO rate_limits (key, count, window_start) VALUES ($1, 10, now()) ON CONFLICT (key) DO UPDATE SET count = 10, window_start = now()`, [`password-step-up-wrong:${pat.userId}`])
    const locked = await call(pat, mine, 'account.passwordCodeVerify', { code: DEV_PHONE_CODE }).catch((x) => x)
    expect(`${locked.status}:${locked.details.reason}`).toBe('429:code_locked')
    expect(new Date(locked.details.retryAt).getTime()).toBeGreaterThan(Date.now())
  })

  it('is its own purpose: no sign-in or reset code row is read or written, a sign-in code cannot open it, and its code cannot sign anyone in', async () => {
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    const phone = await phoneOf(pat.userId)
    await call(pat, mine, 'account.passwordCodeSend', {})
    expect(await count(`SELECT count(*)::int AS n FROM auth_codes WHERE phone = $1`, [phone])).toBe(0)
    expect(await reason(as(null)('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'signIn' }))).toMatch(/^400:no_code$/)
    expect(await reason(as(null)('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'resetPassword' }))).toMatch(/^400:no_code$/)
    await db.query(`DELETE FROM password_change_proofs`)
    await as(null)('auth.sendIntentCode', { phone, intent: 'signIn' })
    expect(await reason(call(pat, mine, 'account.passwordCodeVerify', { code: DEV_PHONE_CODE }))).toBe('400:no_code')
    expect(await count(`SELECT count(*)::int AS n FROM auth_codes WHERE phone = $1`, [phone])).toBe(1)
  })

  it('real delivery texts the code to the current number once, charges the allocation and the shared budget once, and development delivery charges nothing', async () => {
    const dev = await withPassword('Dev')
    await call(dev, await sessionFor(dev.userId), 'account.passwordCodeSend', {})
    expect(await count(`SELECT count(*)::int AS n FROM rate_limits WHERE key LIKE 'sms-budget:%'`)).toBe(0)
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123'); vi.stubEnv('TWILIO_AUTH_TOKEN', 'token'); vi.stubEnv('TWILIO_FROM', '+14155550000')
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    await call(pat, mine, 'account.passwordCodeSend', {})
    await flush()
    expect(sms).toHaveBeenCalledTimes(1)
    expect(sms.mock.calls[0][0]).toBe(await phoneOf(pat.userId))
    expect(String(sms.mock.calls[0][1])).toMatch(/change your password/)
    const code = /(\d{6})/.exec(String(sms.mock.calls[0][1]))![1]
    expect(await db.query<{ key: string; count: number }>(`SELECT key, count FROM rate_limits WHERE key LIKE 'sms-budget:%' ORDER BY key`)).toEqual([{ key: 'sms-budget:day', count: 1 }, { key: 'sms-budget:password-change:day', count: 1 }])
    expect((await call(pat, mine, 'account.passwordCodeVerify', { code })).proof).toMatch(/^pwp_/)
  })

  it('a spent allocation is the 503 auth_unavailable with retryAt and stores nothing; when after() is unavailable the pending code is removed', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123'); vi.stubEnv('TWILIO_AUTH_TOKEN', 'token'); vi.stubEnv('TWILIO_FROM', '+14155550000')
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    vi.stubEnv('SMS_DAILY_BUDGET', '10')
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    await db.query(`INSERT INTO rate_limits (key, count, window_start) VALUES ('sms-budget:password-change:day', 1, now())`)
    const e = await call(pat, mine, 'account.passwordCodeSend', {}).catch((x) => x)
    expect(`${e.status}:${e.details.reason}`).toBe('503:auth_unavailable')
    expect(new Date(e.details.retryAt).getTime()).toBeGreaterThan(Date.now())
    expect(await rowOf(pat.userId)).toBeUndefined()
    await db.query(`DELETE FROM rate_limits`)
    hook.throws = true
    const f = await call(pat, mine, 'account.passwordCodeSend', {}).catch((x) => x)
    expect(`${f.status}:${f.details.reason}`).toBe('503:auth_unavailable')
    expect(await rowOf(pat.userId)).toBeUndefined()
  })
})

describe('Change password: the proof', () => {
  const prove = async (name = 'Pat') => {
    const pat = await withPassword(name)
    const mine = await sessionFor(pat.userId)
    const { proof } = await call(pat, mine, 'account.passwordProof', { currentPassword: PASS })
    return { pat, mine, proof }
  }

  it('works once; a repeat with another password is refused, and an identical retry within two minutes answers the same success without a second effect', async () => {
    const { pat, mine, proof } = await prove()
    const other = await sessionFor(pat.userId, { kind: 'web' })
    const first = await call(pat, mine, 'account.changePassword', { proof, password: NEXT })
    expect(first).toEqual({ changed: true, signedOutOtherDevices: 1 })
    const hashAfter = (await db.query<{ h: string }>(`SELECT password_hash AS h FROM users WHERE id = $1`, [pat.userId]))[0].h
    expect(await call(pat, mine, 'account.changePassword', { proof, password: NEXT })).toEqual(first)
    expect((await db.query<{ h: string }>(`SELECT password_hash AS h FROM users WHERE id = $1`, [pat.userId]))[0].h).toBe(hashAfter)
    expect(await reason(call(pat, mine, 'account.changePassword', { proof, password: 'a-third-long-phrase-3' }))).toBe('403:proof_invalid')
    expect(await alive(other.token)).toBe(false)
    await db.query(`UPDATE password_change_proofs SET used_at = now() - interval '3 minutes'`)
    expect(await reason(call(pat, mine, 'account.changePassword', { proof, password: NEXT }))).toBe('403:proof_invalid')
    expect(await passwordWorks(pat.userId, NEXT)).toBe(true)
  })

  it('keeps no fast verifier of the new password: the table has no such column, and a retry is checked against the account’s own password hash within the window only', async () => {
    const { pat, mine, proof } = await prove()
    expect((await db.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'password_change_proofs'`)).map((c) => c.column_name)).not.toContain('new_password_stamp')
    await call(pat, mine, 'account.changePassword', { proof, password: NEXT })
    const row = JSON.stringify(await rowOf(pat.userId))
    expect(row).not.toContain(NEXT)
    expect(await call(pat, mine, 'account.changePassword', { proof, password: NEXT })).toMatchObject({ changed: true })
    expect(await reason(call(pat, mine, 'account.changePassword', { proof, password: PASS }))).toBe('403:proof_invalid')
    const { hashPassword } = await import('@/server/modules/users/auth')
    await db.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [pat.userId, await hashPassword(NEXT)])
    expect(await reason(call(pat, mine, 'account.changePassword', { proof, password: NEXT }))).toBe('403:proof_invalid')
    await db.query(`UPDATE users SET password_hash = password_hash || 'x' WHERE id = $1`, [pat.userId])
    expect(await reason(call(pat, mine, 'account.changePassword', { proof, password: NEXT }))).toBe('403:proof_invalid')
  })

  it('re-checks the result stamp under the lock: a retry whose password is re-set to the same text after the first read is refused', async () => {
    const { pat, mine, proof } = await prove()
    await call(pat, mine, 'account.changePassword', { proof, password: NEXT })
    const { hashPassword } = await import('@/server/modules/users/auth')
    const fresh = await hashPassword(NEXT)
    let moved = false
    const racing: Db = {
      query: async (text, params) => {
        const rows = await db.query(text, params)
        if (!moved && /FROM password_change_proofs p JOIN users u ON u.id = p.user_id/.test(text)) {
          moved = true
          await db.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [pat.userId, fresh])
        }
        return rows as never
      },
    }
    expect(await reason(changePassword({ actor: pat, db: racing, ip: null, authSessionKey: mine.id }, { proof, password: NEXT }))).toBe('403:proof_invalid')
    expect(moved).toBe(true)
  })

  it('does no slow password work for a retry that is stale, from another session or past the window', async () => {
    const { pat, mine, proof } = await prove()
    await call(pat, mine, 'account.changePassword', { proof, password: NEXT })
    const auth = await import('@/server/modules/users/auth')
    const slow = vi.spyOn(auth, 'passwordMatches')
    await db.query(`UPDATE password_change_proofs SET used_at = now() - interval '3 minutes'`)
    expect(await reason(call(pat, mine, 'account.changePassword', { proof, password: NEXT }))).toBe('403:proof_invalid')
    const elsewhere = await sessionFor(pat.userId)
    expect(await reason(call(pat, elsewhere, 'account.changePassword', { proof, password: NEXT }))).toBe('403:proof_invalid')
    expect(slow).not.toHaveBeenCalled()
  })

  it('is bound to the session: another session of the same account, another account and a malformed value are all proof_invalid', async () => {
    const { pat, mine, proof } = await prove()
    const elsewhere = await sessionFor(pat.userId)
    expect(await reason(call(pat, elsewhere, 'account.changePassword', { proof, password: NEXT }))).toBe('403:proof_invalid')
    const sam = await withPassword('Sam')
    expect(await reason(call(sam, await sessionFor(sam.userId), 'account.changePassword', { proof, password: NEXT }))).toBe('403:proof_invalid')
    expect(await reason(call(pat, mine, 'account.changePassword', { proof: 'pwp_short', password: NEXT }))).toBe('403:proof_invalid')
    expect(await reason(call(pat, mine, 'account.changePassword', { proof: `pwp_${'x'.repeat(43)}`, password: NEXT }))).toBe('403:proof_invalid')
    expect(await passwordWorks(pat.userId, PASS)).toBe(true)
  })

  it('re-checks the session binding under the row lock: a proof that moves to another session after the first read is refused and changes nothing', async () => {
    const { pat, mine, proof } = await prove()
    const other = await sessionFor(pat.userId)
    let moved = false
    const racing: Db = {
      query: async (text, params) => {
        const rows = await db.query(text, params)
        if (!moved && /FROM password_change_proofs p JOIN users u ON u.id = p.user_id/.test(text)) {
          moved = true
          await db.query(`UPDATE password_change_proofs SET session_id = $1 WHERE user_id = $2`, [other.id, pat.userId])
        }
        return rows as never
      },
    }
    expect(await reason(changePassword({ actor: pat, db: racing, ip: null, authSessionKey: mine.id }, { proof, password: NEXT }))).toBe('403:proof_invalid')
    expect(moved).toBe(true)
    expect(await passwordWorks(pat.userId, PASS)).toBe(true)
  })

  it('expires after ten minutes as proof_expired, and a newer step-up replaces an older proof', async () => {
    const { pat, mine, proof } = await prove()
    await db.query(`UPDATE password_change_proofs SET expires_at = now() - interval '1 second'`)
    expect(await reason(call(pat, mine, 'account.changePassword', { proof, password: NEXT }))).toBe('403:proof_expired')
    const second = await call(pat, mine, 'account.passwordProof', { currentPassword: PASS })
    const third = await call(pat, mine, 'account.passwordProof', { currentPassword: PASS })
    expect(await reason(call(pat, mine, 'account.changePassword', { proof: second.proof, password: NEXT }))).toBe('403:proof_invalid')
    expect(await count(`SELECT count(*)::int AS n FROM password_change_proofs`)).toBe(1)
    expect(await call(pat, mine, 'account.changePassword', { proof: third.proof, password: NEXT })).toMatchObject({ changed: true })
  })

  it('a weak or common password does not use the proof up, and ten weak tries end it', async () => {
    const { pat, mine, proof } = await prove()
    expect(await reason(call(pat, mine, 'account.changePassword', { proof, password: 'short' }))).toBe('400:weak_password')
    expect(await reason(call(pat, mine, 'account.changePassword', { proof, password: 'password123' }))).toBe('400:common_password')
    expect(await call(pat, mine, 'account.changePassword', { proof, password: NEXT })).toMatchObject({ changed: true })
    const again = await prove('Sam')
    for (let i = 0; i < 9; i++) expect(await reason(call(again.pat, again.mine, 'account.changePassword', { proof: again.proof, password: 'short' }))).toBe('400:weak_password')
    expect(await reason(call(again.pat, again.mine, 'account.changePassword', { proof: again.proof, password: 'short' }))).toBe('400:weak_password')
    expect(await rowOf(again.pat.userId)).toBeUndefined()
    expect(await reason(call(again.pat, again.mine, 'account.changePassword', { proof: again.proof, password: NEXT }))).toBe('403:proof_invalid')
  })

  it('dies when the password changes by any other route first, and when the verified number changes under a text proof', async () => {
    const { pat, mine, proof } = await prove()
    await db.query(`UPDATE users SET password_hash = password_hash || 'x' WHERE id = $1`, [pat.userId])
    expect(await reason(call(pat, mine, 'account.changePassword', { proof, password: NEXT }))).toBe('403:proof_invalid')
    expect(await rowOf(pat.userId)).toBeUndefined()
    const legacy = await prove('Kim')
    await as(legacy.pat)('account.setPassword', { password: 'legacy-new-phrase-5', currentPassword: PASS })
    expect(await reason(call(legacy.pat, legacy.mine, 'account.changePassword', { proof: legacy.proof, password: NEXT }))).toBe('403:proof_invalid')
    const sam = await withPassword('Sam')
    const samSession = await sessionFor(sam.userId)
    await call(sam, samSession, 'account.passwordCodeSend', {})
    const text = await call(sam, samSession, 'account.passwordCodeVerify', { code: DEV_PHONE_CODE })
    await db.query(`UPDATE users SET phone = '+14155550199' WHERE id = $1`, [sam.userId])
    expect(await reason(call(sam, samSession, 'account.changePassword', { proof: text.proof, password: NEXT }))).toBe('403:proof_invalid')
    expect(await rowOf(sam.userId)).toBeUndefined()
  })

  it('a session revoked after the proof was issued cannot use it', async () => {
    const { pat, mine, proof } = await prove()
    await db.query(`UPDATE auth_sessions SET revoked_at = now() WHERE id = $1`, [mine.id])
    expect(await reason(call(pat, mine, 'account.changePassword', { proof, password: NEXT }))).toBe('403:proof_invalid')
    expect(await passwordWorks(pat.userId, PASS)).toBe(true)
  })
})

describe('Change password: what it invalidates and leaves alone', () => {
  it('deletes a pending reset code for the number, keeps a pending sign-in code, and kills an in-flight Change mobile challenge', async () => {
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    const phone = await phoneOf(pat.userId)
    const purposes = async () => (await db.query<{ purpose: string }>(`SELECT purpose FROM auth_codes WHERE phone = $1`, [phone])).map((r) => r.purpose)
    await as(null)('auth.sendIntentCode', { phone, intent: 'resetPassword' })
    expect(await purposes()).toEqual(['resetPassword'])
    await call(pat, mine, 'account.changePhoneStart', { phone: '(415) 555-0142', currentPassword: PASS })
    const { proof } = await call(pat, mine, 'account.passwordProof', { currentPassword: PASS })
    await call(pat, mine, 'account.changePassword', { proof, password: NEXT })
    expect(await purposes()).toEqual([])
    expect(await reason(call(pat, mine, 'account.changePhoneVerify', { phone: '(415) 555-0142', code: DEV_PHONE_CODE }))).toBe('403:reauth_required')
    expect(await phoneOf(pat.userId)).toBe(phone)
    await as(null)('auth.sendIntentCode', { phone, intent: 'signIn' })
    const again = await call(pat, mine, 'account.passwordProof', { currentPassword: NEXT })
    await call(pat, mine, 'account.changePassword', { proof: again.proof, password: PASS })
    expect(await purposes()).toEqual(['signIn'])
  })

  it('leaves the legacy setPassword exactly as it was and takes nothing from the sign-in or reset flows', async () => {
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    const other = await sessionFor(pat.userId)
    await devices(pat.userId, mine, other)
    await call(pat, mine, 'account.setPassword', { password: NEXT, currentPassword: PASS })
    expect(await reason(call(pat, mine, 'account.setPassword', { password: 'x-another-phrase-8' }))).toBe('400:current_password_required')
    expect(await count(`SELECT count(*)::int AS n FROM devices`)).toBe(0)
    expect(await count(`SELECT count(*)::int AS n FROM password_change_proofs`)).toBe(0)
    expect(getCommand('account.setPassword')!.input.safeParse({ password: NEXT, proof: 'pwp_x' }).success).toBe(true)
  })

  it('is removed with the account and swept when it has long expired', async () => {
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    await call(pat, mine, 'account.passwordProof', { currentPassword: PASS })
    await db.query(`UPDATE password_change_proofs SET expires_at = now() - interval '2 days'`)
    const { pruneSessions } = await import('@/server/auth/sessions')
    await pruneSessions(db)
    expect(await count(`SELECT count(*)::int AS n FROM password_change_proofs`)).toBe(0)
    const sam = await withPassword('Sam')
    await call(sam, await sessionFor(sam.userId), 'account.passwordProof', { currentPassword: PASS })
    await as(sam)('account.delete', { confirm: 'DELETE' })
    expect(await count(`SELECT count(*)::int AS n FROM password_change_proofs`)).toBe(0)
  })

  it('registers four user commands that schedule no delivery', () => {
    for (const name of ['account.passwordProof', 'account.passwordCodeSend', 'account.passwordCodeVerify', 'account.changePassword']) {
      expect(getCommand(name)).toMatchObject({ access: 'user', mutates: true, pumpsDelivery: false, assistant: false })
    }
  })
})

describe('Change password: lock order', () => {
  it.each(['account.passwordProof', 'account.passwordCodeSend', 'account.passwordCodeVerify', 'account.changePassword'])('%s locks the user row before it touches the proof row', async (name) => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    const first = await call(pat, a, 'account.passwordProof', { currentPassword: PASS })
    await db.query(`DELETE FROM rate_limits WHERE key LIKE 'password-step-up:resend:%'`)
    if (name === 'account.passwordCodeVerify') await call(pat, a, 'account.passwordCodeSend', {})
    const input = name === 'account.passwordProof' ? { currentPassword: PASS } : name === 'account.passwordCodeSend' ? {} : name === 'account.passwordCodeVerify' ? { code: '111111' } : { proof: first.proof, password: NEXT }
    const log: string[] = []
    const original = Client.prototype.query as unknown as (...query: unknown[]) => unknown
    const wrapped = function (this: Client, ...args: unknown[]) {
      log.push(typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? '')
      return original.apply(this, args)
    }
    Client.prototype.query = wrapped as never
    try {
      await call(pat, a, name, input).catch(() => undefined)
    } finally {
      Client.prototype.query = original as never
    }
    const userLock = log.findIndex((q) => /FROM users WHERE id = \$1 FOR (SHARE|UPDATE)/.test(q))
    const proofTouch = log.findIndex((q) => /(INSERT INTO|UPDATE|DELETE FROM) password_change_proofs/.test(q) || (/password_change_proofs/.test(q) && /FOR UPDATE/.test(q)))
    expect(userLock).toBeGreaterThanOrEqual(0)
    expect(proofTouch).toBeGreaterThan(userLock)
    expect(log[userLock]).toMatch(name === 'account.changePassword' ? /FOR UPDATE/ : /FOR SHARE/)
  })
})
