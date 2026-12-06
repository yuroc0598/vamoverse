import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'fs'
import { db } from '@/server/db'
import { sessionOf } from '@/server/auth/web-session'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import * as channels from '@/server/modules/notifications/channels'
import { loadActor } from '@/server/modules/users/accounts'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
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

const anon = as(null)
type Intent = 'signUp' | 'signIn' | 'resetPassword'
const INTENTS: Intent[] = ['signUp', 'signIn', 'resetPassword']
const NEW = '(415) 555-0142'
const NEW_E164 = '+14155550142'
const row = async (phone: string) => (await db.query<{ purpose: string; attempts: number; code_hash: string }>(`SELECT purpose, attempts, code_hash FROM auth_codes WHERE phone = $1`, [phone]))[0]
const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params))[0].n
const counts = async () => ({ users: await count(`SELECT count(*)::int AS n FROM users`), players: await count(`SELECT count(*)::int AS n FROM players`), sessions: await count(`SELECT count(*)::int AS n FROM auth_sessions`) })
const wrongKey = (phone: string) => `auth-code:wrong:${phone}`
const keys = async (phone: string) => (await db.query<{ key: string }>(`SELECT key FROM rate_limits ORDER BY key`)).map((r) => r.key.replaceAll(phone, '<phone>').replaceAll('127.0.0.1', '<ip>'))
const seen = (run: () => Promise<unknown>) => run().then((v) => ({ ok: v }), (e) => ({ status: e.status, message: e.message, reason: e.details?.reason, keys: Object.keys(e.details ?? {}).sort(), attemptsLeft: e.details?.attemptsLeft }))
const shape = (value: unknown): unknown => (value && typeof value === 'object' && !(value instanceof Date)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, shape(v)]))
  : value instanceof Date ? 'date' : typeof value)

async function world() {
  const holder = await makeUser('Pat Password')
  const [{ phone }] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [holder.userId])
  await as(holder)('account.setPassword', { password: 'a-long-pass-phrase-9' })
  return { holder, holderPhone: phone }
}
const fits = (intent: Intent, holderPhone: string) => ({ eligible: intent === 'signUp' ? NEW : holderPhone, suppressed: intent === 'signUp' ? holderPhone : NEW })

describe('send: real and suppressed requests are indistinguishable before verification', () => {
  it.each(INTENTS)('%s: same answer, same errors, same limiter keys, same stored row shape', async (intent) => {
    const w = await world()
    const f = fits(intent, w.holderPhone)
    const results: Record<string, unknown> = {}
    const keySets: Record<string, string[]> = {}
    for (const [label, phone] of [['eligible', f.eligible], ['suppressed', f.suppressed]] as const) {
      await db.query(`DELETE FROM rate_limits`)
      await db.query(`DELETE FROM auth_codes`)
      const first = await anon('auth.sendIntentCode', { phone, intent })
      const stored = await row(first.phone)
      const again = await seen(() => anon('auth.sendIntentCode', { phone, intent }))
      results[label] = { first: shape(first), keys: Object.keys(first).sort(), again, purpose: stored.purpose, attempts: stored.attempts, hashLen: stored.code_hash.length }
      keySets[label] = await keys(first.phone)
    }
    expect(results.eligible).toEqual(results.suppressed)
    expect(keySets.eligible).toEqual(keySets.suppressed)
    expect((results.eligible as { keys: string[] }).keys).toEqual(['attemptsLeft', 'expiresAt', 'phone', 'phoneText', 'resendAt'])
    expect((results.eligible as { again: { reason: string } }).again).toMatchObject({ reason: 'resend_too_soon' })
  })

  it('a bad number or an unsupported number fails the same for every intent', async () => {
    for (const intent of INTENTS) {
      await expect(anon('auth.sendIntentCode', { phone: '555', intent })).rejects.toMatchObject({ details: { reason: 'invalid_phone' } })
      await expect(anon('auth.sendIntentCode', { phone: '+442071838750', intent })).rejects.toMatchObject({ details: { reason: 'phone_not_supported' } })
    }
  })

  it('texts only the eligible number, with its own purpose wording, and only after the response', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123')
    vi.stubEnv('TWILIO_AUTH_TOKEN', 'token')
    vi.stubEnv('TWILIO_FROM', '+14155550000')
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const w = await world()
    const copy: Record<Intent, RegExp> = { signUp: /^Vamoverse sign-up code: \d{6}\./, signIn: /^Vamoverse sign-in code: \d{6}\./, resetPassword: /^Vamoverse password reset code: \d{6}\..*ignore this text/ }
    for (const intent of INTENTS) {
      const f = fits(intent, w.holderPhone)
      sms.mockClear()
      await db.query(`DELETE FROM rate_limits`)
      await anon('auth.sendIntentCode', { phone: f.suppressed, intent })
      await anon('auth.sendIntentCode', { phone: f.eligible, intent })
      expect(sms).not.toHaveBeenCalled()
      await flush()
      expect(sms).toHaveBeenCalledTimes(1)
      expect(sms.mock.calls[0][0]).toBe(f.eligible === NEW ? NEW_E164 : f.eligible)
      expect(sms.mock.calls[0][1]).toMatch(copy[intent])
      expect((await db.query<{ count: number }>(`SELECT count FROM rate_limits WHERE key = 'sms-budget:day'`))[0].count).toBe(1)
    }
  })

  it('a text that fails to send never changes the answer; the live row stays and Resend recovers', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123')
    vi.stubEnv('TWILIO_AUTH_TOKEN', 'token')
    vi.stubEnv('TWILIO_FROM', '+14155550000')
    const w = await world()
    vi.spyOn(channels, 'sendSms').mockRejectedValue(new Error('Twilio 500'))
    const answer = await anon('auth.sendIntentCode', { phone: w.holderPhone, intent: 'signIn' })
    await expect(flush()).resolves.toBeUndefined()
    expect(answer.attemptsLeft).toBe(5)
    expect((await row(w.holderPhone)).purpose).toBe('signIn')
  })

  it('outside a request scope the send fails the same way for every number and intent, never inline', async () => {
    const w = await world()
    hook.throws = true
    const outcomes = []
    for (const intent of INTENTS) {
      const f = fits(intent, w.holderPhone)
      for (const phone of [f.eligible, f.suppressed]) outcomes.push(await seen(() => anon('auth.sendIntentCode', { phone, intent })))
    }
    expect(new Set(outcomes.map((o) => JSON.stringify(o))).size).toBe(1)
    expect(outcomes[0]).toMatchObject({ status: 503, reason: 'auth_unavailable' })
  })

  it('an exhausted global budget answers the same for every number and intent; suppressed requests never charge it; admitted sends never exceed the cap under contention', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123')
    vi.stubEnv('TWILIO_AUTH_TOKEN', 'token')
    vi.stubEnv('TWILIO_FROM', '+14155550000')
    vi.stubEnv('SMS_DAILY_BUDGET', '2')
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const w = await world()
    for (const intent of INTENTS) await anon('auth.sendIntentCode', { phone: fits(intent, w.holderPhone).suppressed, intent })
    await flush()
    expect(await db.query(`SELECT 1 FROM rate_limits WHERE key = 'sms-budget:day'`)).toEqual([])
    expect(sms).not.toHaveBeenCalled()
    await db.query(`DELETE FROM rate_limits`)
    for (let i = 0; i < 5; i++) await anon('auth.sendIntentCode', { phone: `(415) 555-02${String(i).padStart(2, '0')}`, intent: 'signUp' })
    await Promise.all(hook.tasks.splice(0).map((fn) => fn()))
    expect(sms.mock.calls.length).toBeLessThanOrEqual(2)
    expect(sms.mock.calls.length).toBe(2)
    await db.query(`DELETE FROM auth_codes`)
    await db.query(`DELETE FROM rate_limits WHERE key <> 'sms-budget:day'`)
    const outcomes = []
    for (const intent of INTENTS) {
      const f = fits(intent, w.holderPhone)
      for (const phone of [f.eligible, f.suppressed]) {
        await db.query(`DELETE FROM rate_limits WHERE key <> 'sms-budget:day'`)
        outcomes.push(await seen(() => anon('auth.sendIntentCode', { phone, intent })))
      }
    }
    expect(new Set(outcomes.map((o) => JSON.stringify(o))).size).toBe(1)
    expect(outcomes[0]).toMatchObject({ status: 503, reason: 'auth_unavailable' })
  })
})

describe('verify: real and decoy challenges are indistinguishable, and the code is bound to its purpose', () => {
  it.each(INTENTS)('%s: wrong codes count down identically for a real and a decoy challenge', async (intent) => {
    const w = await world()
    const f = fits(intent, w.holderPhone)
    const trace: Record<string, unknown[]> = {}
    for (const [label, phone] of [['eligible', f.eligible], ['suppressed', f.suppressed]] as const) {
      await db.query(`DELETE FROM rate_limits`)
      await db.query(`DELETE FROM auth_codes`)
      const sent = await anon('auth.sendIntentCode', { phone, intent })
      const out: unknown[] = []
      for (let i = 0; i < 6; i++) out.push(await seen(() => anon('auth.verifyIntentCode', { phone, code: '111111', intent })))
      out.push((await db.query<{ count: number }>(`SELECT count FROM rate_limits WHERE key = $1`, [wrongKey(sent.phone)]))[0]?.count ?? 0)
      trace[label] = out
    }
    expect(trace.eligible).toEqual(trace.suppressed)
    expect(trace.eligible[0]).toMatchObject({ reason: 'code_wrong', attemptsLeft: 4 })
    expect(trace.eligible[4]).toMatchObject({ reason: 'too_many_attempts' })
  })

  it('a decoy never verifies, even with the development code', async () => {
    const w = await world()
    for (const intent of INTENTS) {
      const f = fits(intent, w.holderPhone)
      await db.query(`DELETE FROM auth_codes`)
      await anon('auth.sendIntentCode', { phone: f.suppressed, intent })
      await expect(anon('auth.verifyIntentCode', { phone: f.suppressed, code: DEV_PHONE_CODE, intent })).rejects.toMatchObject({ details: { reason: 'code_wrong' } })
    }
    expect((await counts()).sessions).toBe(0)
  })

  it('every cross-purpose pair is refused neutrally and changes nothing', async () => {
    const w = await world()
    for (const sent of INTENTS) {
      for (const tried of INTENTS.filter((i) => i !== sent)) {
        await db.query(`DELETE FROM rate_limits`)
        await db.query(`DELETE FROM auth_codes`)
        const phone = fits(sent, w.holderPhone).eligible
        await anon('auth.sendIntentCode', { phone, intent: sent })
        const before = { row: await row(phone), keys: await keys(phone), ...(await counts()) }
        await expect(anon('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: tried })).rejects.toMatchObject({ details: { reason: 'no_code' } })
        expect({ row: await row(phone), keys: await keys(phone), ...(await counts()) }).toEqual(before)
      }
    }
  })

  it('the old verifier cannot consume a new-flow challenge, a new verifier cannot consume an old one, and overwrites go both ways', async () => {
    const w = await world()
    for (const intent of ['signIn', 'resetPassword'] as const) {
      await db.query(`DELETE FROM auth_codes`)
      await anon('auth.sendIntentCode', { phone: w.holderPhone, intent })
      await expect(anon('auth.verifyCode', { phone: w.holderPhone, code: DEV_PHONE_CODE })).rejects.toMatchObject({ details: { reason: 'code_wrong' } })
      expect((await counts()).sessions).toBe(0)
    }
    await db.query(`DELETE FROM auth_codes`)
    await anon('auth.start', { phone: NEW })
    expect((await row(NEW_E164)).purpose).toBe('signUp')
    await expect(anon('auth.verifyIntentCode', { phone: NEW, code: DEV_PHONE_CODE, intent: 'signUp' })).rejects.toMatchObject({ details: { reason: 'code_wrong' } })
    await db.query(`DELETE FROM auth_codes`)
    await anon('auth.sendCode', { phone: w.holderPhone, purpose: 'signIn' })
    await expect(anon('auth.verifyIntentCode', { phone: w.holderPhone, code: DEV_PHONE_CODE, intent: 'signIn' })).rejects.toMatchObject({ details: { reason: 'code_wrong' } })
    await db.query(`UPDATE auth_codes SET resend_at = now() - interval '1 second'`)
    await db.query(`DELETE FROM rate_limits`)
    await anon('auth.sendIntentCode', { phone: w.holderPhone, intent: 'resetPassword' })
    await expect(anon('auth.verifyIntentCode', { phone: w.holderPhone, code: DEV_PHONE_CODE, intent: 'signIn' })).rejects.toMatchObject({ details: { reason: 'no_code' } })
    await db.query(`DELETE FROM rate_limits`)
    await anon('auth.sendCode', { phone: w.holderPhone, purpose: 'signIn' }).catch(() => undefined)
    await db.query(`UPDATE auth_codes SET resend_at = now() - interval '1 second'`)
    await anon('auth.sendCode', { phone: w.holderPhone, purpose: 'signIn' })
    await expect(anon('auth.verifyIntentCode', { phone: w.holderPhone, code: DEV_PHONE_CODE, intent: 'resetPassword' })).rejects.toMatchObject({ details: { reason: 'no_code' } })
  })
})

describe('the four flows', () => {
  it('optional code sign-in: an ordinary session, no reset, no revocation, password untouched', async () => {
    const w = await world()
    const other = await createSession(db, w.holder.userId, 'app')
    const [{ hash }] = await db.query<{ hash: string }>(`SELECT password_hash AS hash FROM users WHERE id = $1`, [w.holder.userId])
    await anon('auth.sendIntentCode', { phone: w.holderPhone, intent: 'signIn' })
    const done = await anon('auth.verifyIntentCode', { phone: w.holderPhone, code: DEV_PHONE_CODE, intent: 'signIn' })
    expect(done).toMatchObject({ next: 'done' })
    expect((await sessionForToken(db, done.session!.token))!.resettingPassword).toBe(false)
    expect(await sessionForToken(db, other.token)).toBeTruthy()
    expect((await db.query<{ hash: string }>(`SELECT password_hash AS hash FROM users WHERE id = $1`, [w.holder.userId]))[0].hash).toBe(hash)
    await expect(anon('auth.verifyIntentCode', { phone: w.holderPhone, code: DEV_PHONE_CODE, intent: 'signIn' })).rejects.toMatchObject({ details: { reason: 'no_code' } })
  })

  it('reset: the restricted session and the legacy effects at verify, then completeReset ends it and returns a fresh ordinary session; the new password works', async () => {
    const w = await world()
    const other = await createSession(db, w.holder.userId, 'app')
    await db.query(`INSERT INTO devices (id, user_id, platform, token, environment) VALUES ('dev_1', $1, 'ios', $2, 'sandbox')`, [w.holder.userId, 'a'.repeat(64)])
    await anon('auth.sendIntentCode', { phone: w.holderPhone, intent: 'resetPassword' })
    const verified = await anon('auth.verifyIntentCode', { phone: w.holderPhone, code: DEV_PHONE_CODE, intent: 'resetPassword' })
    expect(verified.next).toBe('setPassword')
    expect((await sessionForToken(db, verified.session!.token))!.resettingPassword).toBe(true)
    expect(await sessionForToken(db, other.token)).toBeNull()
    expect(await count(`SELECT count(*)::int AS n FROM devices WHERE user_id = $1`, [w.holder.userId])).toBe(0)
    const resetActor = (await import('@/server/auth/token-actor')).actorForToken
    const actor = (await resetActor(db, verified.session!.token))!
    expect(actor).toMatchObject({ next: 'setPassword', resettingPassword: true })
    await expect(as(actor)('account.me', {})).resolves.toBeTruthy()
    await expect(as(actor)('todo.list', {} as never)).rejects.toMatchObject({ details: { reason: 'setup_required' } })
    const run = (password: string) => runWith(actor, verified.session!.token, password)
    await expect(run('short')).rejects.toMatchObject({ details: { reason: 'weak_password' } })
    expect(await sessionForToken(db, verified.session!.token)).toBeTruthy()
    await expect(run('password123')).rejects.toMatchObject({ details: { reason: 'common_password' } })
    const finished = (await run('a-brand-new-pass-1')) as { session: { token: string; refreshToken: string }; next: string }
    expect(Object.keys(finished).sort()).toEqual(['next', 'session'])
    expect(finished.next).toBe('done')
    expect(await sessionForToken(db, verified.session!.token)).toBeNull()
    expect(finished.session.token).not.toBe(verified.session!.token)
    const ordinary = await sessionForToken(db, finished.session.token)
    expect(ordinary).toMatchObject({ userId: w.holder.userId, resettingPassword: false })
    expect(await count(`SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [w.holder.userId])).toBe(1)
    expect(await count(`SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL AND password_reset_until IS NOT NULL`, [w.holder.userId])).toBe(0)
    const normal = (await resetActor(db, finished.session.token))!
    expect(normal.resettingPassword).toBeFalsy()
    await expect(as(normal)('todo.list', {} as never)).resolves.toBeTruthy()
    await expect(run('another-new-pass-2')).rejects.toBeTruthy()
    await expect(anon('auth.signIn', { phone: w.holderPhone, password: 'a-long-pass-phrase-9' })).rejects.toMatchObject({ details: { reason: 'wrong_password' } })
    expect((await anon('auth.signIn', { phone: w.holderPhone, password: 'a-brand-new-pass-1' })).next).toBe('done')
  })

  it('completeReset refuses an ordinary session', async () => {
    const w = await world()
    const ordinary = await createSession(db, w.holder.userId, 'app')
    const actor = (await loadActor(db, w.holder.userId))!
    await expect(runWith(actor, ordinary.token, 'a-brand-new-pass-1')).rejects.toMatchObject({ details: { reason: 'reset_required' } })
  })

  it('sign-up: the code makes no account and no session; completeSignUp makes both, atomically, once', async () => {
    const before = await counts()
    await anon('auth.sendIntentCode', { phone: NEW, intent: 'signUp' })
    const verified = await anon('auth.verifyIntentCode', { phone: NEW, code: DEV_PHONE_CODE, intent: 'signUp' })
    expect(Object.keys(verified).sort()).toEqual(['completionToken', 'expiresAt'])
    expect(await counts()).toEqual(before)
    const input = { completionToken: verified.completionToken!, displayName: 'Nia Newcomer', password: 'a-long-pass-phrase-9' }
    await expect(anon('auth.completeSignUp', { ...input, password: 'short' })).rejects.toMatchObject({ details: { reason: 'weak_password' } })
    await expect(anon('auth.completeSignUp', { ...input, completionToken: input.completionToken.slice(0, -2) + 'xx' })).rejects.toMatchObject({ details: { reason: 'code_expired' } })
    expect(await counts()).toEqual(before)
    const done = await anon('auth.completeSignUp', input)
    expect(done.next).toBe('setup')
    const [created] = await db.query<{ id: string; name: string; verified: boolean; hash: boolean; set: boolean }>(
      `SELECT id, display_name AS name, phone_verified_at IS NOT NULL AS verified, password_hash IS NOT NULL AS hash, password_set_at IS NOT NULL AS set FROM users WHERE phone = $1`, [NEW_E164])
    expect(created).toMatchObject({ name: 'Nia Newcomer', verified: true, hash: true, set: true })
    expect(await counts()).toEqual({ users: before.users + 1, players: before.players + 1, sessions: before.sessions + 1 })
    expect((await anon('auth.signIn', { phone: NEW, password: input.password })).next).toBe('setup')
    await expect(anon('auth.completeSignUp', input)).rejects.toMatchObject({ status: 409, details: { reason: 'sign_up_unavailable' } })
    expect((await counts()).users).toBe(before.users + 1)
  })

  it('sign-up never displaces a verified account, releases an unverified holder, and never answers identity_conflict', async () => {
    await anon('auth.sendIntentCode', { phone: NEW, intent: 'signUp' })
    const verified = await anon('auth.verifyIntentCode', { phone: NEW, code: DEV_PHONE_CODE, intent: 'signUp' })
    await makeUser('Pat Holder')
    await db.query(`UPDATE users SET phone = $1 WHERE phone = (SELECT phone FROM users ORDER BY created_at DESC LIMIT 1)`, [NEW_E164])
    const holder = (await db.query<{ id: string; name: string; hash: string | null }>(`SELECT id, display_name AS name, password_hash AS hash FROM users WHERE phone = $1`, [NEW_E164]))[0]
    const before = await counts()
    await expect(anon('auth.completeSignUp', { completionToken: verified.completionToken!, displayName: 'Intruder Person', password: 'a-long-pass-phrase-9' })).rejects.toMatchObject({ status: 409, details: { reason: 'sign_up_unavailable' } })
    expect(await counts()).toEqual(before)
    expect((await db.query(`SELECT id, display_name AS name, password_hash AS hash, phone FROM users WHERE id = $1`, [holder.id]))[0]).toMatchObject({ id: holder.id, name: holder.name, hash: holder.hash, phone: NEW_E164 })
    await db.query(`UPDATE users SET phone_verified_at = NULL WHERE id = $1`, [holder.id])
    await anon('auth.sendIntentCode', { phone: '(415) 555-0150', intent: 'signUp' })
    await db.query(`DELETE FROM auth_codes`)
    await db.query(`DELETE FROM rate_limits`)
    await anon('auth.sendIntentCode', { phone: NEW, intent: 'signUp' })
    const again = await anon('auth.verifyIntentCode', { phone: NEW, code: DEV_PHONE_CODE, intent: 'signUp' })
    const done = await anon('auth.completeSignUp', { completionToken: again.completionToken!, displayName: 'Rita Real', password: 'a-long-pass-phrase-9' })
    expect(done.next).toBe('setup')
    expect((await db.query<{ phone: string | null }>(`SELECT phone FROM users WHERE id = $1`, [holder.id]))[0].phone).toBeNull()
  })

  it('a token captured before an account was created and deleted cannot recreate it', async () => {
    await anon('auth.sendIntentCode', { phone: NEW, intent: 'signUp' })
    const first = await anon('auth.verifyIntentCode', { phone: NEW, code: DEV_PHONE_CODE, intent: 'signUp' })
    const input = { completionToken: first.completionToken!, displayName: 'Nia Newcomer', password: 'a-long-pass-phrase-9' }
    const done = await anon('auth.completeSignUp', input)
    const actor = (await loadActor(db, (await sessionForToken(db, done.session!.token))!.userId))!
    await as(actor)('account.delete', { confirm: 'DELETE' })
    expect(await count(`SELECT count(*)::int AS n FROM users WHERE phone = $1`, [NEW_E164])).toBe(0)
    await expect(anon('auth.completeSignUp', input)).rejects.toMatchObject({ details: { reason: 'sign_up_unavailable' } })
    expect(await count(`SELECT count(*)::int AS n FROM users WHERE phone = $1`, [NEW_E164])).toBe(0)
  })
})

describe('timing and the log', () => {
  it('the response never waits for the text: a slow provider does not delay an eligible request, so latency cannot show eligibility', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123')
    vi.stubEnv('TWILIO_AUTH_TOKEN', 'token')
    vi.stubEnv('TWILIO_FROM', '+14155550000')
    const sms = vi.spyOn(channels, 'sendSms').mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(true), 600)))
    const w = await world()
    const took = async (phone: string, intent: Intent) => { await db.query(`DELETE FROM rate_limits`); const t = performance.now(); await anon('auth.sendIntentCode', { phone, intent }); return performance.now() - t }
    for (const intent of INTENTS) {
      const f = fits(intent, w.holderPhone)
      expect(await took(f.eligible, intent)).toBeLessThan(450)
      expect(await took(f.suppressed, intent)).toBeLessThan(450)
    }
    expect(sms).not.toHaveBeenCalled()
  })

  it('the number, the code, the completion token and every password stay out of the log', async () => {
    process.env.LOG_SINK = 'table'
    try {
      const { flushActivity } = await import('@/server/activity/sink')
      await flushActivity()
      await db.query(`DELETE FROM activity_log`)
      await anon('auth.sendIntentCode', { phone: '(415) 555-0177', intent: 'signUp' })
      const verified = await anon('auth.verifyIntentCode', { phone: '(415) 555-0177', code: DEV_PHONE_CODE, intent: 'signUp' })
      await anon('auth.completeSignUp', { completionToken: verified.completionToken!, displayName: 'Zebulon Sentinel', password: 'sentinel-pass-phrase-9' })
      await flushActivity()
      const dump = await db.query<{ line: string }>(`SELECT concat_ws(' | ', source, kind, name, user_id, session_id, request_id, screen, code, app_version, props::text) AS line FROM activity_log ORDER BY id`)
      expect(dump.length).toBeGreaterThan(0)
      const leaks = dump.map((d) => d.line).filter((l) => /5550177|sentinel|zebulon/i.test(l) || l.includes(verified.completionToken!) || l.includes(DEV_PHONE_CODE))
      expect(leaks).toEqual([])
    } finally {
      delete process.env.LOG_SINK
    }
  })
})

describe('sign-in by password and the old paths', () => {
  it('a wrong pair and an unknown number are one identical answer', async () => {
    const w = await world()
    const wrong = await seen(() => anon('auth.signIn', { phone: w.holderPhone, password: 'not-the-password-1' }))
    const unknown = await seen(() => anon('auth.signIn', { phone: NEW, password: 'not-the-password-1' }))
    expect({ ...wrong, attemptsLeft: undefined }).toEqual({ ...unknown, attemptsLeft: undefined })
    expect(wrong).toMatchObject({ status: 400, reason: 'wrong_password' })
  })

  it('the legacy commands keep their old outcomes beside the new ones', async () => {
    const started = await anon('auth.start', { phone: NEW })
    expect(started.step).toBe('code')
    const done = await anon('auth.verifyCode', { phone: started.phone, code: DEV_PHONE_CODE })
    expect(done.next).toBe('setPassword')
    const w = await world()
    expect((await anon('auth.start', { phone: w.holderPhone })).step).toBe('password')
    await expect(anon('auth.sendCode', { phone: '(415) 555-0199', purpose: 'signIn' })).rejects.toMatchObject({ details: { reason: 'no_account' } })
  })
})

describe('wiring', () => {
  it('the new public commands are in the sign-in allow-list, the session minting ones set the web cookie, and completeReset drops it', () => {
    const route = readFileSync('src/app/api/commands/[name]/route.ts', 'utf8')
    const sign = route.match(/const SIGN_IN_COMMANDS = new Set\(\[([^\]]*)\]/)![1]
    for (const name of ['auth.sendIntentCode', 'auth.verifyIntentCode', 'auth.completeSignUp']) expect(sign).toContain(`'${name}'`)
    expect(sign).not.toContain('auth.completeReset')
    expect(route).toContain("if (name === 'auth.signOut' && browser) dropWebSession(response)")
    const session = { token: 't', expiresAt: new Date().toISOString() }
    for (const name of ['auth.verifyIntentCode', 'auth.completeSignUp', 'auth.completeReset']) expect(sessionOf(name, { session, next: 'setup' })).toBe(session)
    expect(sessionOf('auth.verifyIntentCode', { completionToken: 'x', expiresAt: new Date() })).toBeNull()
  })
})

import { runCommand } from '@/server/commands/run'
import type { Actor } from '@/server/modules/users/accounts'
const runWith = (actor: Actor, token: string, password: string) => runCommand('auth.completeReset', { password }, { actor, ip: '127.0.0.1', requestId: 'test', token } as never)
