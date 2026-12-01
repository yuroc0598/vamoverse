import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import * as channels from '@/server/modules/notifications/channels'
import { loadActor } from '@/server/modules/users/accounts'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import { sessionForToken } from '@/server/auth/sessions'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { runAs } from '@/server/commands/run'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

const anon = as(null)
const userOf = async (token: string) => (await sessionForToken(db, token))?.userId

async function signUp(phone = '(415) 555-0100') {
  const started = await anon('auth.start', { phone })
  const done = await anon('auth.verifyCode', { phone: started.phone, code: DEV_PHONE_CODE })
  const actor = (await loadActor(db, (await userOf(done.session!.token))!))!
  return { started, done, actor }
}

describe('one front door: phone first', () => {
  it('a new number gets a sign-up code, then sets a password, then setup', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const { started, done, actor } = await signUp()
    expect(started).toMatchObject({ phone: '+14155550100', phoneText: '(415) 555-0100', step: 'code', code: { attemptsLeft: 5 } })
    expect(new Date(started.code!.expiresAt).getTime() - Date.now()).toBeGreaterThan(9 * 60_000)
    expect(new Date(started.code!.resendAt).getTime() - Date.now()).toBeLessThanOrEqual(30_000)
    expect(sms).not.toHaveBeenCalled()
    expect(done.next).toBe('setPassword')
    expect(actor).toMatchObject({ phone: '+14155550100', phoneVerified: true, next: 'setPassword', onboarded: false })
    await expect(as(actor)('account.setPassword', { password: 'short' })).rejects.toMatchObject({ details: { reason: 'weak_password', field: 'password' } })
    expect(await as(actor)('account.setPassword', { password: 'longenough' })).toEqual({ next: 'setup' })
    expect(await as((await loadActor(db, actor.userId))!)('account.me', {})).toMatchObject({ next: 'setup' })
  })

  it('a number with a password goes to the password step, and nothing is texted', async () => {
    const { actor } = await signUp()
    await as(actor)('account.setPassword', { password: 'longenough' })
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    expect(await anon('auth.start', { phone: '415-555-0100' })).toMatchObject({ step: 'password', code: null })
    expect(sms).not.toHaveBeenCalled()
    await expect(anon('auth.signIn', { phone: '+14155550100', password: 'wrongwrong' })).rejects.toMatchObject({ details: { reason: 'wrong_password' } })
    const signed = await anon('auth.signIn', { phone: '+14155550100', password: 'longenough' })
    expect(signed.next).toBe('setup')
    expect(await userOf(signed.session!.token)).toBe(actor.userId)
  })

  it('“Text me a code instead” signs in; “Forgot password” asks for a new one', async () => {
    const { actor } = await signUp()
    await as(actor)('account.setPassword', { password: 'longenough' })
    await db.query(`UPDATE auth_codes SET resend_at = now()`)
    await anon('auth.sendCode', { phone: '+14155550100', purpose: 'signIn' })
    expect((await anon('auth.verifyCode', { phone: '+14155550100', code: DEV_PHONE_CODE })).next).toBe('setup')
    await db.query(`UPDATE auth_codes SET resend_at = now()`)
    await anon('auth.sendCode', { phone: '+14155550100', purpose: 'resetPassword' })
    const reset = await anon('auth.verifyCode', { phone: '+14155550100', code: DEV_PHONE_CODE })
    expect(reset.next).toBe('setPassword')
    await runAs(actor, { token: reset.session!.token })('account.setPassword', { password: 'brandnew1' })
    await expect(anon('auth.signIn', { phone: '+14155550100', password: 'longenough' })).rejects.toMatchObject({ details: { reason: 'wrong_password' } })
    await expect(anon('auth.signIn', { phone: '+14155550100', password: 'brandnew1' })).resolves.toMatchObject({ next: 'setup' })
  })

  it('codes and resets need an account', async () => {
    await expect(anon('auth.sendCode', { phone: '+14155550199', purpose: 'resetPassword' })).rejects.toMatchObject({ details: { reason: 'no_account' } })
    await expect(anon('auth.start', { phone: '12' })).rejects.toMatchObject({ details: { reason: 'invalid_phone' } })
  })

  it('waits 30 seconds between codes, counts wrong tries, and expires codes', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    await anon('auth.start', { phone: '+14155550100' })
    await expect(anon('auth.start', { phone: '+14155550100' })).rejects.toMatchObject({ code: 'rate_limited', details: { reason: 'resend_too_soon' } })
    for (let i = 4; i >= 1; i--) {
      await expect(anon('auth.verifyCode', { phone: '+14155550100', code: '123456' })).rejects.toMatchObject({ details: { reason: 'code_wrong', attemptsLeft: i } })
    }
    await expect(anon('auth.verifyCode', { phone: '+14155550100', code: '123456' })).rejects.toMatchObject({ details: { reason: 'too_many_attempts' } })
    await expect(anon('auth.verifyCode', { phone: '+14155550100', code: DEV_PHONE_CODE })).rejects.toMatchObject({ details: { reason: 'too_many_attempts' } })
    await db.query(`UPDATE auth_codes SET resend_at = now()`)
    await anon('auth.start', { phone: '+14155550100' })
    await db.query(`UPDATE auth_codes SET expires_at = now() - interval '1 second'`)
    await expect(anon('auth.verifyCode', { phone: '+14155550100', code: DEV_PHONE_CODE })).rejects.toMatchObject({ details: { reason: 'code_expired' } })
    await expect(anon('auth.verifyCode', { phone: '+14155550111', code: DEV_PHONE_CODE })).rejects.toMatchObject({ details: { reason: 'no_code' } })
  })

  it('stores codes hashed and never returns them', async () => {
    const started = await anon('auth.start', { phone: '+14155550100' })
    expect(JSON.stringify(started)).not.toContain(DEV_PHONE_CODE)
    const [row] = await db.query<{ code_hash: string }>(`SELECT code_hash FROM auth_codes`)
    expect(row.code_hash).not.toContain(DEV_PHONE_CODE)
  })

  it('refresh swaps the token; an existing account keeps its id', async () => {
    const maya = await makeUser('Maya')
    await db.query(`UPDATE users SET password_set_at = NULL WHERE id = $1`, [maya.userId])
    const started = await anon('auth.start', { phone: maya.phone! })
    expect(started.step).toBe('code')
    const done = await anon('auth.verifyCode', { phone: maya.phone!, code: DEV_PHONE_CODE })
    expect(await userOf(done.session!.token)).toBe(maya.userId)
    expect(done.next).toBe('setPassword')
    const fresh = await anon('auth.refresh', { refreshToken: done.session!.refreshToken })
    expect(await userOf(fresh.session.token)).toBe(maya.userId)
    await expect(anon('auth.refresh', { refreshToken: 'junk' })).rejects.toMatchObject({ details: { reason: 'sign_in_required' } })
  })
})

describe('the setup page', () => {
  async function newAccount() {
    const { actor } = await signUp()
    await as(actor)('account.setPassword', { password: 'longenough' })
    return (await loadActor(db, actor.userId))!
  }

  it('needs 18+, at least one box, a level when you play, and a consent tick per kid', async () => {
    const me = await newAccount()
    const run = as(me)
    await expect(run('onboarding.complete', { displayName: 'Dave Kim', adult: false, playsTennis: true, level: { ntrp: '4.0' } })).rejects.toMatchObject({ details: { reason: 'not_adult', field: 'adult' } })
    await expect(run('onboarding.complete', { displayName: 'Dave Kim', adult: true, playsTennis: false })).rejects.toMatchObject({ details: { reason: 'nothing_picked' } })
    await expect(run('onboarding.complete', { displayName: 'Dave Kim', adult: true, playsTennis: true })).rejects.toMatchObject({ details: { reason: 'level_required', field: 'level' } })
    await expect(run('onboarding.complete', { displayName: 'Dave Kim', adult: true, playsTennis: false, booksForKids: true })).rejects.toMatchObject({ details: { reason: 'kids_required' } })
    const kid = { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 10}-05-01`, level: { tier: 'green_ball' as const } }
    await expect(run('onboarding.complete', { displayName: 'Dave Kim', adult: true, playsTennis: false, booksForKids: true, kids: [{ ...kid, guardianConsent: false }] }))
      .rejects.toMatchObject({ details: { reason: 'guardian_consent_required', field: 'kids.0.guardianConsent' } })
    expect((await loadActor(db, me.userId))!.onboarded).toBe(false)
  })

  it('a parent who doesn’t play adds two kids in one step and is sent back to the link', async () => {
    const me = await newAccount()
    const y = new Date().getUTCFullYear()
    const done = await as(me)('onboarding.complete', {
      displayName: 'Dave Kim', adult: true, playsTennis: false, booksForKids: true,
      kids: [
        { displayName: 'Mia Kim', birthDate: `${y - 10}-05-01`, level: { tier: 'green_ball' }, guardianConsent: true },
        { displayName: 'Leo Kim', birthDate: `${y - 8}-02-01`, level: { tier: 'orange_ball' }, guardianConsent: true },
      ],
    })
    expect(done.next).toBe('return')
    expect(done.kids.map((k) => k.displayName)).toEqual(['Mia Kim', 'Leo Kim'])
    expect(done.actor).toMatchObject({ onboarded: true, next: 'done', needsRatingOrTier: false })
    const consents = await db.query<{ name: string }>(`SELECT signature_name AS name FROM guardian_consents WHERE guardian_user_id = $1`, [me.userId])
    expect(consents).toEqual([{ name: 'Dave Kim' }, { name: 'Dave Kim' }])
  })

  it('a kid who fails saves nothing', async () => {
    const me = await newAccount()
    await expect(as(me)('onboarding.complete', {
      displayName: 'Dave Kim', adult: true, playsTennis: false, booksForKids: true,
      kids: [{ displayName: 'Mia Kim', birthDate: '2001-05-01', level: { tier: 'green_ball' }, guardianConsent: true }],
    })).rejects.toMatchObject({ details: { reason: 'birth_date_adult', field: 'kids.0.birthDate' } })
    expect(await db.query(`SELECT 1 FROM players WHERE guardian_user_id = $1`, [me.userId])).toEqual([])
    expect((await loadActor(db, me.userId))!.onboarded).toBe(false)
  })

  it('a new coach goes to the business page and gets the checklist', async () => {
    const me = await newAccount()
    const done = await as(me)('onboarding.complete', { displayName: 'Alex Rivera', adult: true, playsTennis: false, offersCoaching: true })
    expect(done.next).toBe('business')
    const coach = done.actor as typeof done.actor & { providerId: string }
    expect(coach.next).toBe('done')
    expect((await as(coach)('provider.settings', {})).slug).toEqual(expect.any(String))
    const setup = await as(coach)('coach.setup', {})
    expect(setup!.items.map((i) => [i.key, i.done])).toEqual([['getPaid', false], ['firstLesson', false], ['share', false]])
    expect(setup!.items[0].options!.map((o) => o.label)).toEqual(['Card', 'Venmo', 'Zelle', 'Cash'])
    expect(setup!.share.url).toMatch(/\/p\/[a-z0-9-]+$/)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    expect((await as(coach)('coach.setup', {}))!.items[0]).toMatchObject({ done: true, text: 'You take Venmo.' })
    await as(coach)('coach.dismissSetup', {})
    expect(await as(coach)('coach.setup', {})).toBeNull()
  })
})

describe('limits', () => {
  const from = (ip: string) => runAs(null, { ip, requestId: 'test' })

  it('a busy hour across the app doesn’t stop a new number getting a code', async () => {
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('phone-code:all', now(), 100000)`)
    expect(await anon('auth.start', { phone: '(415) 555-0177' })).toMatchObject({ step: 'code' })
  })

  it('a number can start sign-in any number of times; only wrong passwords count against it', async () => {
    const { actor } = await signUp()
    await as(actor)('account.setPassword', { password: 'longenough' })
    for (let i = 0; i < 20; i++) expect((await from(`10.0.1.${i}`)('auth.start', { phone: '+14155550100' })).step).toBe('password')
    for (let i = 0; i < 15; i++) await from(`10.0.2.${i}`)('auth.signIn', { phone: '+14155550100', password: 'longenough' })
    for (let i = 0; i < 9; i++) await expect(from(`10.0.3.${i}`)('auth.signIn', { phone: '+14155550100', password: 'wrongwrong' })).rejects.toMatchObject({ details: { reason: 'wrong_password' } })
    await from('10.0.4.1')('auth.signIn', { phone: '+14155550100', password: 'longenough' })
    for (let i = 0; i < 10; i++) await expect(from(`10.0.5.${i}`)('auth.signIn', { phone: '+14155550100', password: 'wrongwrong' })).rejects.toMatchObject({ details: { reason: 'wrong_password' } })
    await expect(from('10.0.6.1')('auth.signIn', { phone: '+14155550100', password: 'longenough' })).rejects.toMatchObject({ details: { reason: 'rate_limited' } })
  })

  it('still limits one IP, but high enough for a household or club, and says how long to wait', async () => {
    for (let i = 0; i < 40; i++) await from('10.9.9.9')('auth.start', { phone: `+1415555${String(2000 + i)}` })
    for (let i = 40; i < 120; i++) await from('10.9.9.9')('auth.start', { phone: `+1415555${String(2000 + i)}` }).catch(() => undefined)
    const error = await from('10.9.9.9')('auth.start', { phone: '+14155553999' }).catch((e) => e)
    expect(error).toMatchObject({ code: 'rate_limited', details: { reason: 'rate_limited', retryAt: expect.any(Date) }, message: expect.stringMatching(/^Too many tries\. Try again in (\d+ minutes?|1 hour)\.$/) })
  })

  it('on this machine in development, the per-IP limits don’t apply', async () => {
    for (let i = 0; i < 70; i++) await from('127.0.0.1')('auth.start', { phone: `+1415556${String(2000 + i)}` })
    expect(await from('::1')('auth.start', { phone: '+14155569999' })).toMatchObject({ step: 'code' })
  })

  it('warns before the password pause, then says how long it lasts', async () => {
    const { actor } = await signUp()
    await as(actor)('account.setPassword', { password: 'longenough' })
    for (let i = 0; i < 6; i++) await anon('auth.signIn', { phone: '+14155550100', password: 'wrongwrong' }).catch(() => undefined)
    await expect(anon('auth.signIn', { phone: '+14155550100', password: 'wrongwrong' }))
      .rejects.toMatchObject({ details: { reason: 'wrong_password', attemptsLeft: 3 }, message: 'That number and password don’t match. 3 tries left before a 1-hour pause.' })
    for (let i = 0; i < 3; i++) await anon('auth.signIn', { phone: '+14155550100', password: 'wrongwrong' }).catch(() => undefined)
    await expect(anon('auth.signIn', { phone: '+14155550100', password: 'longenough' })).rejects.toMatchObject({ message: expect.stringMatching(/^Too many tries\. Try again in (60 minutes|1 hour)\.$/) })
  })

  it('with Twilio set up, texts a random code and stores only its hash', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123')
    vi.stubEnv('TWILIO_AUTH_TOKEN', 'token')
    vi.stubEnv('TWILIO_FROM', '+14155550000')
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    try {
      await anon('auth.start', { phone: '(415) 555-0188' })
      const code = sms.mock.calls[0][1].match(/\d{6}/)![0]
      const [row] = await db.query<{ code_hash: string }>(`SELECT code_hash FROM auth_codes`)
      expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/)
      expect(row.code_hash).not.toContain(code)
      if (code !== DEV_PHONE_CODE) await expect(anon('auth.verifyCode', { phone: '+14155550188', code: DEV_PHONE_CODE })).rejects.toMatchObject({ details: { reason: 'code_wrong' } })
      expect((await anon('auth.verifyCode', { phone: '+14155550188', code })).next).toBe('setPassword')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('when texts can’t be sent, says so and saves no code', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC123')
    vi.stubEnv('TWILIO_AUTH_TOKEN', 'token')
    vi.stubEnv('TWILIO_FROM', '+14155550000')
    try {
      for (const fails of [() => Promise.reject(new Error('Twilio 500')), () => Promise.resolve(false)]) {
        vi.spyOn(channels, 'sendSms').mockImplementation(fails)
        await expect(anon('auth.start', { phone: '(415) 555-0188' })).rejects.toMatchObject({ status: 503, details: { reason: 'auth_unavailable' } })
        expect(await db.query(`SELECT 1 FROM auth_codes`)).toEqual([])
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('finish setup first', () => {
  async function halfway(step: 'setPassword' | 'setup') {
    const { actor } = await signUp()
    if (step === 'setup') await as(actor)('account.setPassword', { password: 'longenough' })
    return (await loadActor(db, actor.userId))!
  }

  it('someone who hasn’t set a password can’t book or sign up, but can finish setup and set a password', async () => {
    const me = await halfway('setPassword')
    expect(me.next).toBe('setPassword')
    await expect(as(me)('bookings.create', { sessionId: 'ses_x', playerIds: [me.playerId!], requestId: 'req-setup-1' })).rejects.toMatchObject({ status: 403, details: { reason: 'setup_required' } })
    await expect(as(me)('events.register', { eventId: 'evt_x', photoConsent: true, entries: [{ playerId: me.playerId!, optionId: 'opt_x' }], requestId: 'req-setup-2' })).rejects.toMatchObject({ status: 403, details: { reason: 'setup_required' } })
    await expect(as(me)('family.list', {})).rejects.toMatchObject({ details: { reason: 'setup_required' } })
    expect(await as(me)('account.me', {})).toMatchObject({ next: 'setPassword' })
    await as(me)('onboarding.complete', { displayName: 'Maya Chen', adult: true, playsTennis: true, level: { tier: 'intermediate' } })
    expect((await loadActor(db, me.userId))!.next).toBe('setPassword')
    expect(await as(me)('account.setPassword', { password: 'longenough' })).toEqual({ next: 'done' })
    expect(await as((await loadActor(db, me.userId))!)('family.list', {})).toBeTruthy()
  })

  it('a new account has an empty name until setup', async () => {
    const me = await halfway('setup')
    expect(me.displayName).toBe('')
    expect((await as(me)('account.get', {})).displayName).toBe('')
    await as(me)('onboarding.complete', { displayName: 'Maya Chen', adult: true, playsTennis: true, level: { tier: 'intermediate' } })
    expect((await loadActor(db, me.userId))!.displayName).toBe('Maya Chen')
  })

  it('two setup requests at once: one wins, the other is told it’s already done', async () => {
    const me = await halfway('setup')
    const y = new Date().getUTCFullYear()
    const input = { displayName: 'Dave Kim', adult: true, playsTennis: false, booksForKids: true, kids: [{ displayName: 'Mia Kim', birthDate: `${y - 10}-05-01`, level: { tier: 'green_ball' as const }, guardianConsent: true }] }
    const results = await Promise.allSettled([as(me)('onboarding.complete', input), as(me)('onboarding.complete', input)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { details: { reason: 'already_onboarded' } } })
    expect(await db.query(`SELECT 1 FROM players WHERE guardian_user_id = $1`, [me.userId])).toHaveLength(1)
  })
})
