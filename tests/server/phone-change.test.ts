import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'crypto'
import { Client } from 'pg'
import { db } from '@/server/db'
import { runCommand } from '@/server/commands/run'
import { getCommand } from '@/server/commands/run'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { authForToken } from '@/server/auth/token-actor'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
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
const NEW = '(415) 555-0142'
const NEW_E164 = '+14155550142'
const PASS = 'a-long-pass-phrase-9'

interface Sess { token: string; id: string }
async function sessionFor(userId: string, opts: { proof?: boolean; kind?: 'app' | 'web' } = {}): Promise<Sess> {
  const s = await createSession(db, userId, opts.kind ?? 'app', opts.proof ? { primaryProof: true } : {})
  const [row] = await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = $1`, [sha256(s.token)])
  return { token: s.token, id: row.id }
}
type CallFailure = { status?: number; details: Record<string, string>; message?: string }
type ChangePhoneStartResult = { attemptsLeft: number; expiresAt: string; phone: string; phoneText: string; resendAt: string }
type ChangePhoneVerifyResult = { phone: string; phoneText: string; actor: { phone: string } }
const call = <T = unknown>(actor: Actor, sess: Sess | null, name: string, input: unknown, extra: Record<string, unknown> = {}): Promise<T> =>
  runCommand(name, input, { actor, ip: '127.0.0.1', requestId: 't', token: sess?.token ?? null, authSessionKey: sess?.id ?? null, client: 'app', authKind: 'app', authVia: 'bearer', ...extra }) as Promise<T>
const alive = async (token: string) => Boolean(await sessionForToken(db, token))
const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params))[0].n
const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.message}`)
const failureOf = (p: Promise<unknown>): Promise<CallFailure> =>
  p.then((): CallFailure => { throw new Error('expected the command to fail') }, (x: CallFailure) => x)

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

describe('Change mobile: password account, development delivery', () => {
  it('Start then Verify swaps the number on the same account, keeps this session, signs the others out and snapshots the notice', async () => {
    const pat = await withPassword()
    const oldPhone = await phoneOf(pat.userId)
    await db.query(`UPDATE users SET email = 'pat@example.com' WHERE id = $1`, [pat.userId])
    const mine = await sessionFor(pat.userId)
    const other = await sessionFor(pat.userId, { kind: 'web' })
    const third = await sessionFor(pat.userId)
    await db.query(`INSERT INTO devices (id, user_id, token, environment, registration, registration_session) VALUES ('dev1', $1, $2, 'sandbox', 'apns', $3), ('dev2', $1, $4, 'sandbox', 'apns', $5)`, [pat.userId, 'a'.repeat(64), mine.id, 'b'.repeat(64), other.id])
    const started = await call<ChangePhoneStartResult>(pat, mine, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    expect(Object.keys(started).sort()).toEqual(['attemptsLeft', 'expiresAt', 'phone', 'phoneText', 'resendAt'])
    expect(started.phone).toBe(NEW_E164)
    const done = await call<ChangePhoneVerifyResult>(pat, mine, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE })
    expect(done.phone).toBe(NEW_E164)
    expect(done.phoneText).toBe('(415) 555-0142')
    expect(done.actor.phone).toBe(NEW_E164)
    expect(await phoneOf(pat.userId)).toBe(NEW_E164)
    expect(await alive(mine.token)).toBe(true)
    expect(await alive(other.token)).toBe(false)
    expect(await alive(third.token)).toBe(false)
    const devices = await db.query<{ id: string }>(`SELECT id FROM devices WHERE user_id = $1`, [pat.userId])
    expect(devices.map((d) => d.id)).toEqual(['dev1'])
    const [notice] = await db.query<Record<string, unknown>>(`SELECT * FROM phone_change_notices`)
    expect(notice).toMatchObject({ user_id: pat.userId, prev_phone: oldPhone, prev_email: 'pat@example.com', new_phone_last4: '0142', sms_status: 'pending', email_status: 'pending' })
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBe(0)
    expect(await count(`SELECT count(*)::int AS n FROM users WHERE id <> $1 AND phone = $2`, [pat.userId, NEW_E164])).toBe(0)
  })

  it('the password is required, wrong passwords are counted, and a bad number fails before anything is stored', async () => {
    const pat = await withPassword()
    const s = await sessionFor(pat.userId)
    expect(await reason(call(pat, s, 'account.changePhoneStart', { phone: NEW }))).toBe('400:current_password_required')
    expect(await reason(call(pat, s, 'account.changePhoneStart', { phone: NEW, currentPassword: 'nope-nope-nope' }))).toBe('400:wrong_password')
    expect(await reason(call(pat, s, 'account.changePhoneStart', { phone: '555', currentPassword: PASS }))).toBe('400:invalid_phone')
    expect(await reason(call(pat, s, 'account.changePhoneStart', { phone: '+442071838750', currentPassword: PASS }))).toBe('400:phone_not_supported')
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBe(0)
  })

  it('a missing authSessionKey fails closed on all three commands, writing nothing', async () => {
    const pat = await withPassword()
    for (const [name, input] of [['account.changePhoneStart', { phone: NEW, currentPassword: PASS }], ['account.changePhoneResend', { phone: NEW }], ['account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }]] as const) {
      expect(await reason(call(pat, null, name, input))).toBe('403:reauth_required')
    }
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBe(0)
  })

  it('pumpsDelivery is off for Start and Resend and left on for Verify', () => {
    expect(getCommand('account.changePhoneStart')!.pumpsDelivery).toBe(false)
    expect(getCommand('account.changePhoneResend')!.pumpsDelivery).toBe(false)
    expect(getCommand('account.changePhoneVerify')!.pumpsDelivery).toBeUndefined()
  })
})

const realSms = () => {
  vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123'); vi.stubEnv('TWILIO_AUTH_TOKEN', 'token'); vi.stubEnv('TWILIO_FROM', '+14155550000')
  return vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
}
const codeOf = (sms: { mock: { calls: unknown[][] } }, i = -1) => {
  const calls = sms.mock.calls
  return /(\d{6})/.exec(String(calls.at(i)![1]))![1]
}
const keyNames = async (phones: string[]) => (await db.query<{ key: string }>(`SELECT key FROM rate_limits ORDER BY key`)).map((r) => phones.reduce((key, p) => key.replaceAll(p, '<phone>'), r.key).replace(/usr_[0-9a-f]+/g, '<user>').replace(/aus_[0-9a-f]+/g, '<session>'))

async function states(pat: Actor) {
  const verifiedHolder = await makeUser('Holder')
  const unverifiedHolder = await makeUser('Ghost', { verified: false, onboard: false })
  await db.query(`UPDATE users SET phone = '+14155550177' WHERE id = $1`, [unverifiedHolder.userId])
  const holderPhone = await phoneOf(verifiedHolder.userId)
  return [
    { label: 'unoccupied', phone: '+14155550142', send: true },
    { label: 'verified-held', phone: holderPhone, send: false },
    { label: 'unverified-held', phone: '+14155550177', send: false },
    { label: 'own', phone: await phoneOf(pat.userId), send: false },
  ]
}

describe('Change mobile: destination neutrality (real delivery mode, provider stubbed)', () => {
  it('unoccupied, verified-held, unverified-held and own numbers give the same answer, limiter keys, bucket counts and statement count; only the unoccupied number sends, after the response', async () => {
    const sms = realSms()
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    const all = await states(pat)
    const out: Record<string, unknown> = {}
    for (const st of all) {
      await db.query(`DELETE FROM rate_limits`); await db.query(`DELETE FROM phone_change_challenges`); sms.mockClear(); hook.tasks = []
      const spy = vi.spyOn(Client.prototype, 'query')
      const before = spy.mock.calls.length
      const res = await call<ChangePhoneStartResult>(pat, mine, 'account.changePhoneStart', { phone: st.phone, currentPassword: PASS })
      const statements = spy.mock.calls.length - before
      spy.mockRestore()
      const beforeFlush = sms.mock.calls.length
      await flush()
      const [ch] = await db.query<{ deliverable: boolean; code_hash: string }>(`SELECT deliverable, code_hash FROM phone_change_challenges`)
      const buckets = await db.query<{ key: string; count: number }>(`SELECT key, count FROM rate_limits WHERE key LIKE 'phone-code:%' ORDER BY key`)
      out[st.label] = {
        keys: Object.keys(res).sort(), statements, limiterKeys: (await keyNames(all.map((a) => a.phone))).filter((k) => !k.startsWith('sms-budget:') && !k.startsWith('phone-change:scratch')),
        buckets: buckets.map((b) => `${b.key.replaceAll(st.phone, '<phone>')}=${b.count}`), hashLen: ch.code_hash.length,
        sentBeforeFlush: beforeFlush, sentAfterFlush: sms.mock.calls.length, deliverable: ch.deliverable,
      }
      if (st.send) expect(sms.mock.calls[0][0]).toBe(st.phone)
    }
    const norm = (k: string) => { const { sentAfterFlush, deliverable, ...rest } = out[k] as Record<string, unknown>; return rest }
    for (const k of ['verified-held', 'unverified-held', 'own']) expect(norm(k)).toEqual(norm('unoccupied'))
    expect((out.unoccupied as { buckets: string[] }).buckets).toEqual(['phone-code:day:<phone>=1', 'phone-code:number:<phone>=1'])
    expect(all.map((a) => (out[a.label] as { sentAfterFlush: number; deliverable: boolean }).sentAfterFlush)).toEqual([1, 0, 0, 0])
    expect(all.map((a) => (out[a.label] as { deliverable: boolean }).deliverable)).toEqual([true, false, false, false])
  })

  it('a suppressed number fails Verify like a wrong code and changes nothing', async () => {
    realSms()
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    const [, held] = await states(pat)
    const oldPhone = await phoneOf(pat.userId)
    await call(pat, mine, 'account.changePhoneStart', { phone: held.phone, currentPassword: PASS })
    expect(await reason(call(pat, mine, 'account.changePhoneVerify', { phone: held.phone, code: '123456' }))).toBe('400:code_wrong')
    expect(await phoneOf(pat.userId)).toBe(oldPhone)
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_notices`)).toBe(0)
  })

  it('global exhaustion is the same uniform 503 for every number and stores nothing', async () => {
    realSms()
    vi.stubEnv('SMS_DAILY_BUDGET', '5')
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    const all = await states(pat)
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 5)`)
    const stamps: number[] = []
    for (const st of all) {
      const e = await failureOf(call(pat, mine, 'account.changePhoneStart', { phone: st.phone, currentPassword: PASS }))
      expect(`${e.status}:${e.details.reason}`).toBe('503:auth_unavailable')
      stamps.push(new Date(e.details.retryAt).getTime())
    }
    expect(new Set(stamps).size).toBe(1)
    expect(stamps[0]).toBeGreaterThan(Date.now())
    expect(stamps[0]).toBeLessThanOrEqual(Date.now() + 86_400_000)
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBe(0)
  })

  it('a refused admission moves no budget counter: at a destination cap the allocation and the global budget stay untouched and nothing is sent', async () => {
    const sms = realSms()
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('phone-code:number:+14155550142', now(), 5)`)
    await call(pat, mine, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await flush()
    expect(sms).not.toHaveBeenCalled()
    expect(await count(`SELECT count(*)::int AS n FROM rate_limits WHERE key IN ('sms-budget:day', 'sms-budget:phone-change:day')`)).toBe(0)
    const [ch] = await db.query<{ deliverable: boolean }>(`SELECT deliverable FROM phone_change_challenges`)
    expect(ch.deliverable).toBe(false)
  })

  it('an allocation already at its cap is the same uniform 503, sends nothing and leaves the global budget untouched', async () => {
    const sms = realSms()
    vi.stubEnv('SMS_DAILY_BUDGET', '100')
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:phone-change:day', now(), 10)`)
    expect(await reason(call(pat, mine, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS }))).toBe('503:auth_unavailable')
    await flush()
    expect(sms).not.toHaveBeenCalled()
    expect(await count(`SELECT count(*)::int AS n FROM rate_limits WHERE key = 'sms-budget:day'`)).toBe(0)
    expect((await db.query<{ count: number }>(`SELECT count FROM rate_limits WHERE key = 'sms-budget:phone-change:day'`))[0].count).toBe(10)
  })

  it('a sent text charges the allocation and the global budget exactly once', async () => {
    realSms()
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    await call(pat, mine, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    const rows = await db.query<{ key: string; count: number }>(`SELECT key, count FROM rate_limits WHERE key LIKE 'sms-budget:%' ORDER BY key`)
    expect(rows).toEqual([{ key: 'sms-budget:day', count: 1 }, { key: 'sms-budget:phone-change:day', count: 1 }])
  })

  it('development delivery charges no budget key at all', async () => {
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    await call(pat, mine, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    expect(await count(`SELECT count(*)::int AS n FROM rate_limits WHERE key LIKE 'sms-budget:%'`)).toBe(0)
  })

  it('when after() is unavailable the challenge is removed and the answer is the uniform 503', async () => {
    realSms()
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    hook.throws = true
    const e = await failureOf(call(pat, mine, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS }))
    expect(`${e.status}:${e.details.reason}`).toBe('503:auth_unavailable')
    expect(new Date(e.details.retryAt).getTime()).toBeGreaterThan(Date.now())
    expect(new Date(e.details.retryAt).getTime()).toBeLessThanOrEqual(Date.now() + 31_000)
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBe(0)
  })
})

describe('Change mobile: passwordless accounts', () => {
  it('need a primary sign-in within ten minutes at Start and at Verify', async () => {
    const lee = await passwordless()
    const fresh = await sessionFor(lee.userId, { proof: true })
    await call(lee, fresh, 'account.changePhoneStart', { phone: NEW })
    expect((await call<ChangePhoneVerifyResult>(lee, fresh, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE })).phone).toBe(NEW_E164)
  })

  it.each([['no proof', null], ['stale proof', '11 minutes']])('%s is refused at Start with reauth_required', async (_l, ago) => {
    const lee = await passwordless()
    const s = await sessionFor(lee.userId, { proof: ago !== null })
    if (ago) await db.query(`UPDATE auth_sessions SET primary_proof_at = now() - $2::interval WHERE id = $1`, [s.id, ago])
    expect(await reason(call(lee, s, 'account.changePhoneStart', { phone: NEW }))).toBe('403:reauth_required')
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBe(0)
  })

  it('a proof that goes stale between Start and Verify fails closed and drops the challenge, changing nothing', async () => {
    const lee = await passwordless()
    const s = await sessionFor(lee.userId, { proof: true })
    const oldPhone = await phoneOf(lee.userId)
    await call(lee, s, 'account.changePhoneStart', { phone: NEW })
    await db.query(`UPDATE auth_sessions SET primary_proof_at = now() - interval '11 minutes' WHERE id = $1`, [s.id])
    expect(await reason(call(lee, s, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }))).toBe('403:reauth_required')
    expect(await phoneOf(lee.userId)).toBe(oldPhone)
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBe(0)
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_notices`)).toBe(0)
  })

  it('only finish() sign-ins that are not password resets are stamped: password and code sign-ins carry a proof, reset-code sessions, dev sessions and rotated sessions do not', async () => {
    const pat = await withPassword()
    const phone = await phoneOf(pat.userId)
    const signedIn = await as(null)('auth.signIn', { phone, password: PASS })
    const proofOf = async (token: string) => (await db.query<{ p: Date | null }>(`SELECT primary_proof_at AS p FROM auth_sessions WHERE access_hash = $1`, [sha256(token)]))[0].p
    expect(await proofOf(signedIn.session!.token)).not.toBeNull()
    const rotated = await as(null)('auth.refresh', { refreshToken: signedIn.session!.refreshToken })
    expect(await proofOf(rotated.session!.token)).not.toBeNull()
    await as(null)('auth.sendIntentCode', { phone, intent: 'resetPassword' })
    await flush()
    const reset = await as(null)('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'resetPassword' })
    expect(await proofOf(reset.session!.token)).toBeNull()
    expect(await proofOf((await createSession(db, pat.userId, 'app')).token)).toBeNull()
  })
})

describe('Change mobile: refusals by session', () => {
  it('a reset-code session cannot Start, Resend or Verify', async () => {
    const pat = await withPassword()
    const phone = await phoneOf(pat.userId)
    await as(null)('auth.sendIntentCode', { phone, intent: 'resetPassword' })
    await flush()
    const reset = await as(null)('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'resetPassword' })
    const resetting = (await authForToken(db, reset.session!.token))!
    const sess = { token: reset.session!.token, id: resetting.authSessionKey }
    for (const [name, input] of [['account.changePhoneStart', { phone: NEW, currentPassword: PASS }], ['account.changePhoneResend', { phone: NEW }], ['account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }]] as const) {
      expect(await reason(call(resetting.actor, sess, name, input))).toBe('403:setup_required')
    }
  })

  it('another session of the same account cannot Verify a change started elsewhere, and the challenge is dropped', async () => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    const b = await sessionFor(pat.userId)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    expect(await reason(call(pat, b, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }))).toBe('403:reauth_required')
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBe(0)
  })

  it('a changed password between Start and Verify fails with reauth_required and revokes nothing', async () => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    const b = await sessionFor(pat.userId)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await db.query(`UPDATE users SET password_hash = password_hash || 'x', password_set_at = password_set_at WHERE id = $1`, [pat.userId])
    expect(await reason(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }))).toBe('403:reauth_required')
    expect(await alive(b.token)).toBe(true)
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_notices`)).toBe(0)
  })

  it('a number changed in another window between Start and Verify is a 409 phone_changed', async () => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await db.query(`UPDATE users SET phone = '+14155550999' WHERE id = $1`, [pat.userId])
    expect(await reason(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }))).toBe('409:phone_changed')
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBe(0)
  })
})

describe('Change mobile: Verify failures notify and revoke nothing', () => {
  it('wrong codes count down, the fifth ends the challenge, and no notice, revocation or number change happens', async () => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    const b = await sessionFor(pat.userId)
    const oldPhone = await phoneOf(pat.userId)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    const seen: string[] = []
    for (let i = 0; i < 5; i++) {
      const e = await failureOf(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: '111111' }))
      seen.push(`${e.details.reason}:${e.details.attemptsLeft}`)
    }
    expect(seen).toEqual(['code_wrong:4', 'code_wrong:3', 'code_wrong:2', 'code_wrong:1', 'too_many_attempts:0'])
    expect(await reason(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }))).toBe('400:too_many_attempts')
    expect(await phoneOf(pat.userId)).toBe(oldPhone)
    expect(await alive(b.token)).toBe(true)
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_notices`)).toBe(0)
  })

  it('an expired challenge is code_expired and a missing one is no_code', async () => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    expect(await reason(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }))).toBe('400:no_code')
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await db.query(`UPDATE phone_change_challenges SET expires_at = now() - interval '1 minute'`)
    expect(await reason(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }))).toBe('400:code_expired')
  })

  it('a number that another account takes between Start and Verify (unique index) looks like a wrong code and changes nothing', async () => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    const b = await sessionFor(pat.userId)
    const oldPhone = await phoneOf(pat.userId)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    const racer = await makeUser('Racer', { verified: false, onboard: false })
    await db.query(`UPDATE users SET phone = $2 WHERE id = $1`, [racer.userId, NEW_E164])
    expect(await reason(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }))).toBe('400:code_wrong')
    expect(await phoneOf(pat.userId)).toBe(oldPhone)
    expect(await alive(b.token)).toBe(true)
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_notices`)).toBe(0)
  })

  it('ten wrong codes in a day lock the account for Verify (429 code_locked)', async () => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    let last = ''
    for (let round = 0; round < 3 && last !== '429:code_locked'; round++) {
      await db.query(`DELETE FROM rate_limits WHERE key LIKE 'phone-change:%' AND key NOT LIKE 'phone-change-wrong:%'`)
      await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
      for (let i = 0; i < 5 && last !== '429:code_locked'; i++) last = await reason(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: '111111' }))
    }
    expect(last).toBe('429:code_locked')
    expect(await reason(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }))).toBe('429:code_locked')
  })

  it('a repeated Verify after success is no_code and creates no second notice', async () => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE })
    expect(await reason(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE }))).toBe('400:no_code')
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_notices`)).toBe(1)
  })

  it('after the change, signing in works with the new number and not the old one', async () => {
    const pat = await withPassword()
    const oldPhone = await phoneOf(pat.userId)
    const a = await sessionFor(pat.userId)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE })
    const signed = await as(null)('auth.signIn', { phone: NEW_E164, password: PASS })
    expect((await sessionForToken(db, signed.session!.token))!.userId).toBe(pat.userId)
    await expect(as(null)('auth.signIn', { phone: oldPhone, password: PASS })).rejects.toMatchObject({ details: { reason: 'wrong_password' } })
  })
})

describe('Change mobile: Resend', () => {
  it('issues a new code on the same pending change, stops the old code, and is gated for thirty seconds', async () => {
    const sms = realSms()
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await flush()
    const first = codeOf(sms)
    expect(await reason(call(pat, a, 'account.changePhoneResend', { phone: NEW }))).toBe('429:resend_too_soon')
    await db.query(`DELETE FROM rate_limits WHERE key LIKE 'phone-change:resend:%'`)
    await db.query(`UPDATE phone_change_challenges SET resend_at = now() - interval '1 second'`)
    const again = await call<ChangePhoneStartResult>(pat, a, 'account.changePhoneResend', { phone: NEW })
    expect(Object.keys(again).sort()).toEqual(['attemptsLeft', 'expiresAt', 'phone', 'phoneText', 'resendAt'])
    await flush()
    const second = codeOf(sms)
    expect(sms).toHaveBeenCalledTimes(2)
    if (second !== first) expect(await reason(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: first }))).toBe('400:code_wrong')
    expect((await call<ChangePhoneVerifyResult>(pat, a, 'account.changePhoneVerify', { phone: NEW, code: second })).phone).toBe(NEW_E164)
  })

  it('needs a pending change for this session and number, and never asks for the password', async () => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    const b = await sessionFor(pat.userId)
    expect(await reason(call(pat, a, 'account.changePhoneResend', { phone: NEW }))).toBe('400:no_code')
    await db.query(`DELETE FROM rate_limits WHERE key LIKE 'phone-change:resend:%'`)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await db.query(`DELETE FROM rate_limits WHERE key LIKE 'phone-change:resend:%'`)
    await db.query(`UPDATE phone_change_challenges SET resend_at = now() - interval '1 second'`)
    expect(await reason(call(pat, b, 'account.changePhoneResend', { phone: NEW }))).toBe('403:reauth_required')
    expect(await reason(call(pat, a, 'account.changePhoneResend', { phone: '(415) 555-0199' }))).toBe('400:no_code')
  })
})

describe('Change mobile: every timed refusal carries the authoritative retry time', () => {
  it('rate_limited, resend_too_soon, code_locked and auth_unavailable each carry their own server timestamp, in the future and bounded by their window', async () => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    const errs: Record<string, CallFailure> = {}
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    errs.resend = await failureOf(call(pat, a, 'account.changePhoneResend', { phone: NEW }))
    await db.query(`DELETE FROM rate_limits WHERE key LIKE 'phone-change:resend:%'`)
    for (let i = 0; i < 6 && !errs.limited; i++) {
      await db.query(`DELETE FROM rate_limits WHERE key LIKE 'phone-change:resend:%'`)
      errs.limited = await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS }).then(() => null, (x) => (x.details?.reason === 'rate_limited' ? x : null))
    }
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 10) ON CONFLICT (key) DO UPDATE SET count = 10`, [`phone-change-wrong:${pat.userId}`])
    errs.locked = await failureOf(call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: '111111' }))
    await db.query(`DELETE FROM rate_limits WHERE key = $1`, [`phone-change-wrong:${pat.userId}`])
    vi.stubEnv('SMS_DAILY_BUDGET', '5'); vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123'); vi.stubEnv('TWILIO_AUTH_TOKEN', 'token'); vi.stubEnv('TWILIO_FROM', '+14155550000')
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 5)`)
    errs.unavailable = await failureOf(call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS }))
    const now = Date.now()
    const expectAt = (e: CallFailure | undefined, field: string, reasonName: string, maxMs: number) => {
      expect(e?.details?.reason).toBe(reasonName)
      const at = new Date(e?.details?.[field] ?? '').getTime()
      expect(at).toBeGreaterThan(now - 1000)
      expect(at).toBeLessThanOrEqual(now + maxMs + 1000)
    }
    expectAt(errs.resend, 'resendAt', 'resend_too_soon', 30_000)
    expectAt(errs.limited, 'retryAt', 'rate_limited', 86_400_000)
    expectAt(errs.locked, 'retryAt', 'code_locked', 86_400_000)
    expectAt(errs.unavailable, 'retryAt', 'auth_unavailable', 86_400_000)
  })
})

describe('Change mobile: lock order', () => {
  it.each(['account.changePhoneStart', 'account.changePhoneResend', 'account.changePhoneVerify'])('%s locks the user row before it touches the challenge row', async (name) => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await db.query(`DELETE FROM rate_limits WHERE key LIKE 'phone-change:resend:%'`)
    await db.query(`UPDATE phone_change_challenges SET resend_at = now() - interval '1 second'`)
    const input = name === 'account.changePhoneStart' ? { phone: NEW, currentPassword: PASS } : name === 'account.changePhoneResend' ? { phone: NEW } : { phone: NEW, code: '111111' }
    const log: string[] = []
    const original = Client.prototype.query
    Client.prototype.query = function (this: Client, ...args: [string | { text?: string }, ...unknown[]]) {
      log.push(typeof args[0] === 'string' ? args[0] : args[0]?.text ?? '')
      return (original as (...call: [string | { text?: string }, ...unknown[]]) => Promise<unknown>).apply(this, args)
    } as never
    try {
      await call(pat, a, name, input).catch(() => undefined)
    } finally {
      Client.prototype.query = original
    }
    const userLock = log.findIndex((q) => /FROM users WHERE id = \$1 FOR (SHARE|UPDATE)/.test(q))
    const challengeTouch = log.findIndex((q) => /phone_change_challenges/.test(q))
    expect(userLock).toBeGreaterThanOrEqual(0)
    expect(challengeTouch).toBeGreaterThan(userLock)
    const needsUpdate = name === 'account.changePhoneVerify'
    expect(log[userLock]).toMatch(needsUpdate ? /FOR UPDATE/ : /FOR SHARE/)
  })
})

describe('Change mobile: session enforcement after the swap', () => {
  it('every other session (app, web, reset-code, proven) fails its next request and cannot refresh, while this session keeps working and can refresh', async () => {
    const pat = await withPassword()
    const mineRaw = await createSession(db, pat.userId, 'app', { primaryProof: true })
    const [mineRow] = await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = $1`, [sha256(mineRaw.token)])
    const mine = { token: mineRaw.token, id: mineRow.id }
    const others = [
      await createSession(db, pat.userId, 'app'),
      await createSession(db, pat.userId, 'web'),
      await createSession(db, pat.userId, 'app', { passwordResetUntil: new Date(Date.now() + 600_000) }),
      await createSession(db, pat.userId, 'app', { primaryProof: true }),
    ]
    await call(pat, mine, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await call(pat, mine, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE })
    for (const o of others) {
      expect(await alive(o.token)).toBe(false)
      if (o.refreshToken) await expect(as(null)('auth.refresh', { refreshToken: o.refreshToken })).rejects.toMatchObject({ status: 401 })
    }
    expect(await alive(mine.token)).toBe(true)
    const refreshed = await as(null)('auth.refresh', { refreshToken: mineRaw.refreshToken! })
    expect(await alive(refreshed.session!.token)).toBe(true)
    expect(await alive(mine.token)).toBe(false)
  })

  it('the swap leaves no challenge behind', async () => {
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await call(pat, a, 'account.changePhoneVerify', { phone: NEW, code: DEV_PHONE_CODE })
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBe(0)
  })
})

describe('Change mobile: Verify does the same work for a deliverable and an undeliverable challenge', () => {
  it('a wrong code runs the same number of statements whether or not the challenge can be delivered', async () => {
    realSms()
    const pat = await withPassword()
    const mine = await sessionFor(pat.userId)
    const [, held] = await states(pat)
    const measure = async (phone: string) => {
      await db.query(`DELETE FROM rate_limits`)
      await db.query(`DELETE FROM phone_change_challenges`)
      await call(pat, mine, 'account.changePhoneStart', { phone, currentPassword: PASS })
      hook.tasks = []
      const log: string[] = []
      const original = Client.prototype.query
      Client.prototype.query = function (this: Client, ...args: [string | { text?: string }, ...unknown[]]) { log.push(String(typeof args[0] === 'string' ? args[0] : args[0]?.text)); return (original as (...call: [string | { text?: string }, ...unknown[]]) => Promise<unknown>).apply(this, args) } as never
      try { await call(pat, mine, 'account.changePhoneVerify', { phone, code: '123456' }).catch(() => undefined) } finally { Client.prototype.query = original }
      return log.length
    }
    expect(await measure(held.phone)).toBe(await measure('+14155550142'))
  })
})

describe('Change mobile: a locked account is refused at Start and Resend too', () => {
  it('after ten wrong codes in a day every command answers code_locked with the same retryAt and sends nothing', async () => {
    const sms = realSms()
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 10)`, [`phone-change-wrong:${pat.userId}`])
    const seen = await Promise.all(['account.changePhoneStart', 'account.changePhoneResend', 'account.changePhoneVerify'].map((name) =>
      failureOf(call(pat, a, name, name === 'account.changePhoneStart' ? { phone: NEW, currentPassword: PASS } : name === 'account.changePhoneResend' ? { phone: NEW } : { phone: NEW, code: '111111' }))))
    expect(seen.map((e) => `${e.status}:${e.details.reason}`)).toEqual(['429:code_locked', '429:code_locked', '429:code_locked'])
    expect(new Set(seen.map((e) => new Date(e.details.retryAt).getTime())).size).toBe(1)
    await flush()
    expect(sms).not.toHaveBeenCalled()
    expect(await count(`SELECT count(*)::int AS n FROM phone_change_challenges`)).toBe(0)
  })
})

describe('Change mobile: code delivery failures never log the destination', () => {
  it('a provider failure after the response logs only the user id and a status class', async () => {
    const sms = realSms()
    sms.mockRejectedValue(new Error(`Twilio 400: {"to":"+14155550142","message":"The number +14155550142 is unreachable"}`))
    const lines: string[] = []
    const { logger } = await import('@/lib/logger')
    for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(logger, level).mockImplementation(((event: string, context?: unknown) => { lines.push(JSON.stringify({ event, context })) }) as never)
    const pat = await withPassword()
    const a = await sessionFor(pat.userId)
    await call(pat, a, 'account.changePhoneStart', { phone: NEW, currentPassword: PASS })
    await flush()
    const text = lines.join('\n')
    expect(text).toContain('phone_change.sms_failed')
    expect(text).toContain('twilio_400')
    expect(text).not.toContain('+14155550142')
    expect(text).not.toContain('unreachable')
  })
})
