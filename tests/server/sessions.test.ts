import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'crypto'
import { db } from '@/server/db'
import { createSession, pruneSessions, rotateSession, sessionForToken } from '@/server/auth/sessions'
import { loadActor } from '@/server/modules/users/accounts'
import { DEV_PHONE_CODE, setPassword } from '@/server/modules/users/auth'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { runAs } from '@/server/commands/run'
import { actorForToken } from '@/server/auth/token-actor'
import * as channels from '@/server/modules/notifications/channels'
import { logger } from '@/lib/logger'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

const anon = as(null)
const alive = async (token: string) => Boolean(await sessionForToken(db, token))
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

async function withPassword(name = 'Maya') {
  const user = await makeUser(name)
  await setPassword(db, user, 'longenough')
  return (await loadActor(db, user.userId))!
}

describe('passwords', () => {
  it('are stored as salted scrypt hashes, never as text', async () => {
    const maya = await withPassword('Maya')
    const sam = await withPassword('Sam')
    const rows = await db.query<{ hash: string }>(`SELECT password_hash AS hash FROM users WHERE id = ANY($1) ORDER BY id`, [[maya.userId, sam.userId]])
    for (const { hash } of rows) {
      expect(hash).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/)
      expect(hash).not.toContain('longenough')
    }
    expect(rows[0].hash).not.toBe(rows[1].hash)
  })

  it('a wrong password and an unknown number get the same answer, and both do the slow hash', async () => {
    const maya = await withPassword()
    const timed = async (phone: string) => {
      const started = performance.now()
      const error = await anon('auth.signIn', { phone, password: 'wrongwrong' }).catch((e) => e)
      return { error: { status: error.status, message: error.message, details: error.details }, ms: performance.now() - started }
    }
    await timed('+14155550999')
    const wrong = await timed(maya.phone!)
    const unknown = await timed('+14155550998')
    expect(unknown.error).toEqual(wrong.error)
    expect(wrong.error.details).toEqual({ reason: 'wrong_password', attemptsLeft: 9 })
    expect(unknown.ms).toBeGreaterThan(wrong.ms * 0.3)
  })
})

describe('app sessions', () => {
  it('stores only hashes of the tokens', async () => {
    const maya = await withPassword()
    const { session } = await anon('auth.signIn', { phone: maya.phone!, password: 'longenough' })
    const [row] = await db.query<Record<string, unknown>>(`SELECT * FROM auth_sessions`)
    const [id, refreshSecret] = session.refreshToken.split('.')
    expect(row).toMatchObject({ id, kind: 'app', access_hash: sha256(session.token), refresh_hash: sha256(refreshSecret) })
    expect(JSON.stringify(row)).not.toContain(session.token)
    expect(JSON.stringify(row)).not.toContain(refreshSecret)
    expect(new Date(session.expiresAt).getTime() - Date.now()).toBeGreaterThan(59 * 60_000)
    expect(new Date(session.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(60 * 60_000)
  })

  it('each refresh gives a new pair; the old access token stops working', async () => {
    const maya = await makeUser('Maya')
    const first = await createSession(db, maya.userId, 'app')
    const second = (await rotateSession(first.refreshToken))!
    expect(second.userId).toBe(maya.userId)
    expect(second.session.token).not.toBe(first.token)
    expect(second.session.refreshToken).not.toBe(first.refreshToken)
    expect(second.session.refreshToken.split('.')[0]).toBe(first.refreshToken.split('.')[0])
    expect(await alive(first.token)).toBe(false)
    expect(await alive(second.session.token)).toBe(true)
    const [row] = await db.query<{ days: number }>(`SELECT round(extract(epoch FROM refresh_expires_at - now()) / 86400)::int AS days FROM auth_sessions`)
    expect(row.days).toBe(90)
  })

  it('an old refresh token used again signs that device out', async () => {
    const maya = await makeUser('Maya')
    const other = await createSession(db, maya.userId, 'app')
    const first = await createSession(db, maya.userId, 'app')
    const second = (await rotateSession(first.refreshToken))!
    await db.query(`UPDATE auth_sessions SET rotated_at = now() - interval '11 seconds'`)
    expect(await rotateSession(first.refreshToken)).toBeNull()
    expect(await alive(second.session.token)).toBe(false)
    expect(await rotateSession(second.session.refreshToken)).toBeNull()
    expect(await alive(other.token)).toBe(true)
    await expect(anon('auth.refresh', { refreshToken: second.session.refreshToken })).rejects.toMatchObject({ status: 401, details: { reason: 'sign_in_required' } })
  })

  it('two refreshes with the same token within 10 seconds both work', async () => {
    const maya = await makeUser('Maya')
    const first = await createSession(db, maya.userId, 'app')
    const a = (await rotateSession(first.refreshToken))!
    const b = (await rotateSession(first.refreshToken))!
    expect(b.session.token).not.toBe(a.session.token)
    expect(await alive(b.session.token)).toBe(true)
    expect(await rotateSession(b.session.refreshToken)).not.toBeNull()
  })

  it('an expired refresh token or a made-up one is refused without touching other sessions', async () => {
    const maya = await makeUser('Maya')
    const s = await createSession(db, maya.userId, 'app')
    expect(await rotateSession(`${s.refreshToken.split('.')[0]}.made-up`)).toBeNull()
    expect(await alive(s.token)).toBe(false)
    const t = await createSession(db, maya.userId, 'app')
    await db.query(`UPDATE auth_sessions SET refresh_expires_at = now() - interval '1 second' WHERE revoked_at IS NULL`)
    expect(await rotateSession(t.refreshToken)).toBeNull()
    expect(await rotateSession('no-dot-here')).toBeNull()
  })
})

describe('signing out and revoking', () => {
  it('signing out on one device leaves the others signed in', async () => {
    const maya = await makeUser('Maya')
    const phone = await createSession(db, maya.userId, 'app')
    const laptop = await createSession(db, maya.userId, 'web')
    const tablet = await createSession(db, maya.userId, 'app')
    await as(maya)('auth.signOut', { token: phone.token })
    expect(await alive(phone.token)).toBe(false)
    expect(await rotateSession(phone.refreshToken)).toBeNull()
    expect(await alive(laptop.token)).toBe(true)
    expect(await alive(tablet.token)).toBe(true)
  })

  it('a password reset by code signs out every other device', async () => {
    const maya = await withPassword()
    const phone = await createSession(db, maya.userId, 'app')
    const laptop = await createSession(db, maya.userId, 'web')
    await anon('auth.sendCode', { phone: maya.phone!, purpose: 'resetPassword' })
    const reset = await anon('auth.verifyCode', { phone: maya.phone!, code: DEV_PHONE_CODE })
    expect(reset.next).toBe('setPassword')
    expect(await alive(phone.token)).toBe(false)
    expect(await alive(laptop.token)).toBe(false)
    expect(await alive(reset.session.token)).toBe(true)
  })

  it('changing the password keeps this device and signs out the rest', async () => {
    const maya = await withPassword()
    const here = await createSession(db, maya.userId, 'app')
    const there = await createSession(db, maya.userId, 'app')
    await setPassword(db, maya, 'brandnew1', here.token, 'longenough')
    expect(await alive(here.token)).toBe(true)
    expect(await alive(there.token)).toBe(false)
  })

  it('changing a password you already have needs the current one; a wrong one counts like a wrong sign-in', async () => {
    const maya = await withPassword()
    const here = await createSession(db, maya.userId, 'app')
    const run = runAs(maya, { token: here.token })
    await expect(run('account.setPassword', { password: 'brandnew1' })).rejects.toMatchObject({ details: { reason: 'current_password_required', field: 'currentPassword' }, message: 'Enter your current password.' })
    await expect(run('account.setPassword', { password: 'brandnew1', currentPassword: 'wrongwrong' })).rejects.toMatchObject({ message: 'That password isn’t right.', details: { reason: 'wrong_password', field: 'currentPassword' } })
    expect(await db.query(`SELECT count FROM rate_limits WHERE key = $1`, [`auth-password:wrong:${maya.phone}`])).toEqual([{ count: 1 }])
    expect(await run('account.setPassword', { password: 'brandnew1', currentPassword: 'longenough' })).toEqual({ next: 'done' })
    await expect(anon('auth.signIn', { phone: maya.phone!, password: 'brandnew1' })).resolves.toMatchObject({ next: 'done' })
  })

  it('right after a reset code, a new password needs no current one, once', async () => {
    const maya = await withPassword()
    await anon('auth.sendCode', { phone: maya.phone!, purpose: 'resetPassword' })
    const reset = await anon('auth.verifyCode', { phone: maya.phone!, code: DEV_PHONE_CODE })
    const run = runAs((await loadActor(db, maya.userId))!, { token: reset.session.token })
    expect(await run('account.setPassword', { password: 'brandnew1' })).toEqual({ next: 'done' })
    await expect(run('account.setPassword', { password: 'brandnew2' })).rejects.toMatchObject({ details: { reason: 'current_password_required' } })
    const other = await createSession(db, maya.userId, 'app')
    await db.query(`UPDATE auth_sessions SET password_reset_until = now() - interval '1 second' WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [other.token])
    await expect(runAs(maya, { token: other.token })('account.setPassword', { password: 'brandnew3' })).rejects.toMatchObject({ details: { reason: 'current_password_required' } })
  })

  it('after a reset code, only the new password step works until a password is saved', async () => {
    const maya = await withPassword()
    await db.query(`UPDATE users SET onboarded_at = now(), adult_confirmed_at = now() WHERE id = $1`, [maya.userId])
    await anon('auth.sendCode', { phone: maya.phone!, purpose: 'resetPassword' })
    const reset = await anon('auth.verifyCode', { phone: maya.phone!, code: DEV_PHONE_CODE })
    const signedIn = (await actorForToken(db, reset.session.token))!
    expect(signedIn.next).toBe('setPassword')
    const run = runAs(signedIn, { token: reset.session.token })
    await expect(run('calendar.list', { from: '2026-01-01', to: '2026-01-07' })).rejects.toMatchObject({ details: { reason: 'setup_required' } })
    await expect(run('todo.list', {})).rejects.toMatchObject({ details: { reason: 'setup_required' } })
    await expect(run('account.setPassword', { password: 'short' })).rejects.toMatchObject({ details: { reason: 'weak_password' } })
    expect((await actorForToken(db, reset.session.token))!.next).toBe('setPassword')
    expect(await run('account.setPassword', { password: 'brandnew1' })).toEqual({ next: 'done' })
    const after = (await actorForToken(db, reset.session.token))!
    expect(after.next).toBe('done')
    await expect(runAs(after, { token: reset.session.token })('todo.list', {})).resolves.toMatchObject({ cards: [] })
    await expect(anon('auth.signIn', { phone: maya.phone!, password: 'brandnew1' })).resolves.toMatchObject({ next: 'done' })
  })

  it('a reset left unfinished past its 15 minutes signs that device out', async () => {
    const maya = await withPassword()
    await anon('auth.sendCode', { phone: maya.phone!, purpose: 'resetPassword' })
    const reset = await anon('auth.verifyCode', { phone: maya.phone!, code: DEV_PHONE_CODE })
    await db.query(`UPDATE auth_sessions SET password_reset_until = now() - interval '1 second'`)
    expect(await actorForToken(db, reset.session.token)).toBeNull()
    expect(await sessionForToken(db, reset.session.token)).toBeNull()
  })

  it('a reset session can only set a password, see who it is, sign out or unregister', async () => {
    const maya = await withPassword()
    await db.query(`UPDATE users SET onboarded_at = now(), adult_confirmed_at = now() WHERE id = $1`, [maya.userId])
    await anon('auth.sendCode', { phone: maya.phone!, purpose: 'resetPassword' })
    const reset = await anon('auth.verifyCode', { phone: maya.phone!, code: DEV_PHONE_CODE })
    const actor = (await actorForToken(db, reset.session.token))!
    expect(actor.resettingPassword).toBe(true)
    const run = runAs(actor, { token: reset.session.token })
    const token = 'ab'.repeat(32)
    for (const [name, input] of [['devices.register', { token, environment: 'sandbox' }], ['account.delete', { confirm: 'DELETE' }], ['account.get', {}], ['notifications.list', {}]] as const) {
      await expect(run(name as 'account.get', input as never)).rejects.toMatchObject({ details: { reason: 'setup_required' } })
    }
    expect(await db.query(`SELECT 1 FROM devices`)).toEqual([])
    expect(await run('account.me', {})).toMatchObject({ userId: maya.userId, next: 'setPassword', hasPassword: true, resettingPassword: true })
    await run('devices.unregister', { token })
  })

  it('public commands run as nobody for a reset session', async () => {
    const maya = await withPassword()
    await anon('auth.sendCode', { phone: maya.phone!, purpose: 'resetPassword' })
    const reset = await anon('auth.verifyCode', { phone: maya.phone!, code: DEV_PHONE_CODE })
    const actor = (await actorForToken(db, reset.session.token))!
    const seen: (string | null)[] = []
    const { commands } = await import('@/server/commands/registry')
    const def = (commands as unknown as Record<string, { run: (ctx: { actor: { userId: string } | null }, input: unknown) => unknown }>)['sessions.view']
    const original = def.run
    def.run = (ctx) => { seen.push(ctx.actor?.userId ?? null); throw new Error('stop') }
    try {
      await runAs(actor, { token: reset.session.token })('sessions.view', { sessionId: 'ses_x' }).catch(() => null)
      await runAs((await loadActor(db, maya.userId))!)('sessions.view', { sessionId: 'ses_x' }).catch(() => null)
    } finally { def.run = original }
    expect(seen).toEqual([null, maya.userId])
  })

  it('signing other devices out also stops push to them', async () => {
    const maya = await withPassword()
    const here = await createSession(db, maya.userId, 'app')
    await runAs(maya, { token: here.token })('devices.register', { token: 'cd'.repeat(32), environment: 'sandbox' })
    expect(await db.query(`SELECT 1 FROM devices WHERE user_id = $1`, [maya.userId])).toHaveLength(1)
    await anon('auth.sendCode', { phone: maya.phone!, purpose: 'resetPassword' })
    await anon('auth.verifyCode', { phone: maya.phone!, code: DEV_PHONE_CODE })
    expect(await db.query(`SELECT 1 FROM devices WHERE user_id = $1`, [maya.userId])).toEqual([])
  })

  it('two new passwords sent at once on one reset: only one is saved', async () => {
    const maya = await withPassword()
    await anon('auth.sendCode', { phone: maya.phone!, purpose: 'resetPassword' })
    const reset = await anon('auth.verifyCode', { phone: maya.phone!, code: DEV_PHONE_CODE })
    const actor = (await actorForToken(db, reset.session.token))!
    const run = runAs(actor, { token: reset.session.token })
    const results = await Promise.allSettled([run('account.setPassword', { password: 'firstnew1' }), run('account.setPassword', { password: 'secondnew2' })])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const won = results[0].status === 'fulfilled' ? 'firstnew1' : 'secondnew2'
    await expect(anon('auth.signIn', { phone: maya.phone!, password: won })).resolves.toBeTruthy()
  })

  it('changing a password needs the current one even before setup is finished', async () => {
    const maya = await withPassword()
    await db.query(`UPDATE users SET onboarded_at = NULL WHERE id = $1`, [maya.userId])
    const here = await createSession(db, maya.userId, 'app')
    await expect(runAs((await loadActor(db, maya.userId))!, { token: here.token })('account.setPassword', { password: 'brandnew1' }))
      .rejects.toMatchObject({ details: { reason: 'current_password_required' } })
  })

  it('deleting the account signs out everywhere', async () => {
    const maya = await withPassword()
    const phone = await createSession(db, maya.userId, 'app')
    const laptop = await createSession(db, maya.userId, 'web')
    await as(maya)('account.delete', { confirm: 'DELETE' })
    expect(await alive(phone.token)).toBe(false)
    expect(await alive(laptop.token)).toBe(false)
    expect(await rotateSession(phone.refreshToken)).toBeNull()
    expect((await db.query<{ hash: string | null }>(`SELECT password_hash AS hash FROM users WHERE id = $1`, [maya.userId]))[0].hash).toBeNull()
  })

  it('the hourly job clears out ended sessions and old codes', async () => {
    const maya = await makeUser('Maya')
    const kept = await createSession(db, maya.userId, 'app')
    await createSession(db, maya.userId, 'app')
    await createSession(db, maya.userId, 'web')
    await db.query(`UPDATE auth_sessions SET revoked_at = now() - interval '2 days' WHERE kind = 'web'`)
    await db.query(`UPDATE auth_sessions SET refresh_expires_at = now() - interval '1 second' WHERE kind = 'app' AND access_hash <> $1`, [sha256(kept.token)])
    await anon('auth.start', { phone: '+14155550123' })
    await db.query(`UPDATE auth_codes SET expires_at = now() - interval '2 days'`)
    expect(await pruneSessions(db)).toBe(2)
    expect(await alive(kept.token)).toBe(true)
    expect(await db.query(`SELECT 1 FROM auth_codes`)).toEqual([])
  })
})

describe('code limits', () => {
  it('five codes per number per hour', async () => {
    for (let i = 0; i < 5; i++) {
      await anon('auth.start', { phone: '+14155550124' })
      await db.query(`UPDATE auth_codes SET resend_at = now()`)
    }
    await expect(anon('auth.start', { phone: '+14155550124' })).rejects.toMatchObject({ details: { reason: 'rate_limited' } })
  })
})

describe('security limits', () => {
  const from = (ip: string) => runAs(null, { ip, requestId: 'test' })
  const fresh = () => db.query(`UPDATE auth_codes SET resend_at = now()`)

  it('ten wrong codes in a day lock the number for a day, even with new codes', async () => {
    await anon('auth.start', { phone: '+14155550131' })
    for (let i = 0; i < 4; i++) await expect(anon('auth.verifyCode', { phone: '+14155550131', code: '111111' })).rejects.toMatchObject({ details: { reason: 'code_wrong' } })
    await expect(anon('auth.verifyCode', { phone: '+14155550131', code: '111111' })).rejects.toMatchObject({ details: { reason: 'too_many_attempts' } })
    await fresh()
    await anon('auth.start', { phone: '+14155550131' })
    for (let i = 0; i < 4; i++) await expect(anon('auth.verifyCode', { phone: '+14155550131', code: '111111' })).rejects.toMatchObject({ details: { reason: 'code_wrong' } })
    await expect(anon('auth.verifyCode', { phone: '+14155550131', code: '111111' })).rejects.toMatchObject({ status: 429, details: { reason: 'code_locked' }, message: 'Too many wrong codes for this number. Try again tomorrow.' })
    await fresh()
    await expect(anon('auth.start', { phone: '+14155550131' })).rejects.toMatchObject({ details: { reason: 'code_locked' } })
    await expect(anon('auth.verifyCode', { phone: '+14155550131', code: DEV_PHONE_CODE })).rejects.toMatchObject({ details: { reason: 'code_locked' } })
    await db.query(`UPDATE rate_limits SET window_start = now() - interval '25 hours' WHERE key = 'auth-code:wrong:+14155550131'`)
    await anon('auth.start', { phone: '+14155550131' })
    expect((await anon('auth.verifyCode', { phone: '+14155550131', code: DEV_PHONE_CODE })).next).toBe('setPassword')
  })

  it('the right code clears the wrong-code count', async () => {
    await anon('auth.start', { phone: '+14155550132' })
    for (let i = 0; i < 3; i++) await anon('auth.verifyCode', { phone: '+14155550132', code: '111111' }).catch(() => undefined)
    await anon('auth.verifyCode', { phone: '+14155550132', code: DEV_PHONE_CODE })
    expect(await db.query(`SELECT 1 FROM rate_limits WHERE key = 'auth-code:wrong:+14155550132'`)).toEqual([])
  })

  it('at most ten codes per number per day', async () => {
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('phone-code:day:+14155550133', now(), 10)`)
    await expect(anon('auth.start', { phone: '+14155550133' })).rejects.toMatchObject({ details: { reason: 'rate_limited' } })
  })

  it('stops texting codes once the daily budget is used, with an alert at 80%', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123')
    vi.stubEnv('TWILIO_AUTH_TOKEN', 'token')
    vi.stubEnv('TWILIO_FROM', '+14155550000')
    vi.stubEnv('SMS_DAILY_BUDGET', '5')
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const alert = vi.spyOn(logger, 'error')
    try {
      for (let i = 0; i < 5; i++) await from(`10.7.0.${i}`)('auth.start', { phone: `+1415555014${i}` })
      expect(alert).toHaveBeenCalledWith('auth.sms_budget_80', { used: 4, budget: 5 })
      await expect(from('10.7.0.9')('auth.start', { phone: '+14155550149' })).rejects.toMatchObject({ status: 503, details: { reason: 'auth_unavailable' } })
      expect(sms).toHaveBeenCalledTimes(5)
      expect(alert).toHaveBeenCalledWith('auth.sms_budget_reached', { budget: 5 })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('development codes don’t use the text budget', async () => {
    vi.stubEnv('SMS_DAILY_BUDGET', '1')
    try {
      for (let i = 0; i < 3; i++) await from(`10.8.0.${i}`)('auth.start', { phone: `+1415555015${i}` })
      expect(await db.query(`SELECT 1 FROM rate_limits WHERE key = 'sms-budget:day'`)).toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('counts a wrong password before checking it, so a burst can’t get past ten', async () => {
    const maya = await withPassword()
    const results = await Promise.allSettled(Array.from({ length: 25 }, (_, i) => from(`10.6.0.${i}`)('auth.signIn', { phone: maya.phone!, password: 'wrongwrong' })))
    const reasons = results.map((r) => (r.status === 'rejected' ? (r.reason as { details: { reason: string } }).details.reason : 'signed_in'))
    expect(reasons.filter((r) => r === 'wrong_password')).toHaveLength(10)
    expect(reasons.filter((r) => r === 'rate_limited')).toHaveLength(15)
    await expect(from('10.6.1.1')('auth.signIn', { phone: maya.phone!, password: 'longenough' })).rejects.toMatchObject({ details: { reason: 'rate_limited' } })
  })

  it('at most thirty wrong passwords per number per day', async () => {
    const maya = await withPassword()
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 10; i++) await expect(from(`10.5.${round}.${i}`)('auth.signIn', { phone: maya.phone!, password: 'wrongwrong' })).rejects.toMatchObject({ details: { reason: 'wrong_password' } })
      await db.query(`UPDATE rate_limits SET window_start = now() - interval '2 hours' WHERE key = $1`, [`auth-password:wrong:${maya.phone}`])
    }
    await expect(from('10.5.9.1')('auth.signIn', { phone: maya.phone!, password: 'longenough' })).rejects.toMatchObject({ details: { reason: 'rate_limited' } })
  })

  it('refuses the most common passwords', async () => {
    const maya = await makeUser('Maya')
    for (const password of ['password123', 'Password1', '12345678', 'qwertyuiop', 'aaaaaaaaaa', 'tennis123']) {
      await expect(setPassword(db, maya, password)).rejects.toMatchObject({ details: { reason: 'common_password', field: 'password' }, message: 'That password is too easy to guess. Pick another one.' })
    }
    await expect(setPassword(db, maya, 'short')).rejects.toMatchObject({ details: { reason: 'weak_password', field: 'password' } })
    await expect(setPassword(db, maya, 'clay court sunsets')).resolves.toMatchObject({ next: expect.any(String) })
  })

  it('every session ends 90 days after sign-in, however much it is used', async () => {
    const maya = await makeUser('Maya')
    const web = await createSession(db, maya.userId, 'web')
    const app = await createSession(db, maya.userId, 'app')
    await db.query(`UPDATE auth_sessions SET created_at = now() - interval '89 days 23 hours', last_used_at = now() - interval '2 hours'`)
    expect(await alive(web.token)).toBe(true)
    const [slid] = await db.query<{ left: number }>(`SELECT extract(epoch FROM access_expires_at - now())::int AS left FROM auth_sessions WHERE kind = 'web'`)
    expect(slid.left).toBeLessThanOrEqual(3600)
    const rotated = (await rotateSession(app.refreshToken))!
    expect(new Date(rotated.session.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(3600_000)
    const [capped] = await db.query<{ ok: boolean }>(
      `SELECT bool_and(access_expires_at <= created_at + interval '90 days' AND COALESCE(refresh_expires_at, access_expires_at) <= created_at + interval '90 days') AS ok FROM auth_sessions`)
    expect(capped.ok).toBe(true)
  })
})
