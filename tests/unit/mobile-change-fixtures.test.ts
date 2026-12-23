import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { ApiError } from '@/lib/api'
import { finishPhoneChange, startPhoneChange } from '@/api/sdk.gen'
import { createMobileChangeIo, type Post } from '@/lib/client/mobile-change-io'
import { classifyFailure, createMobileChangeFlow, type MobileChangeProblemKind } from '@/lib/mobile-change'

const DIR = process.env.CHANGE_MOBILE_FIXTURES ?? 'ios-native/VamoKit/Tests/VamoKitTests/Fixtures'
const have = existsSync(join(DIR, 'account.changePhoneStart.player.json'))
const load = (name: string) => JSON.parse(readFileSync(join(DIR, `account.changePhone${name}.json`), 'utf8')) as { data?: Record<string, unknown>; error?: { code: string; message: string; details?: Record<string, unknown> } }
const STATUS: Record<string, number> = { bad_request: 400, unauthorized: 401, forbidden: 403, conflict: 409, rate_limited: 429, unavailable: 503 }
const failure = (name: string): ApiError => {
  const e = load(name).error
  if (!e) throw new Error(`${name} is not an error fixture`)
  return new ApiError(e.message, STATUS[e.code], e.code, e.details)
}
const replies = (name: string): Post => (async () => { const f = load(name); if (f.error) throw failure(name); return f.data }) as unknown as Post

describe.skipIf(!have)('the recorded Change mobile fixtures drive the real parsers and classifier', () => {
  it('Start and Resend successes parse as the same code shape and drive the code step', async () => {
    for (const name of ['Start.player', 'Start.coach', 'Resend.player']) {
      const io = createMobileChangeIo(replies(name))
      const sent = await (name.startsWith('Resend') ? io.resend?.({ phone: '+14155550142' }) : io.start({ phone: '+14155550142' }))
      expect(sent, name).toMatchObject({ phone: expect.stringMatching(/^\+1\d{10}$/), phoneText: expect.stringMatching(/^\(\d{3}\) \d{3}-\d{4}$/), attemptsLeft: 5 })
      expect(Date.parse(String(sent?.expiresAt)), name).toBeGreaterThan(Date.parse(String(sent?.resendAt)))
    }
    const flow = createMobileChangeFlow(createMobileChangeIo(replies('Start.player')))
    flow.setDraft('(415) 555-0142')
    expect(await flow.start(null)).toBe(true)
    expect(flow.state()).toMatchObject({ step: 'code', phone: '+14155550142', phoneText: '(415) 555-0142' })
  })

  it('Verify success returns the number, its text and the actor id the flow checks', async () => {
    const out = await createMobileChangeIo(replies('Verify.coach')).verify({ phone: '+14155550143', code: '000000' })
    const actor = load('Verify.coach').data?.actor as { userId: string; phone: string }
    expect(out).toEqual({ phone: actor.phone, phoneText: '(415) 555-0143', userId: actor.userId, actorPhone: actor.phone })
  })

  it('a recorded Verify success finishes the flow for the same number and account, and not for another account', async () => {
    const actor = load('Verify.coach').data?.actor as { userId: string }
    const run = async (accountId: string) => {
      const flow = createMobileChangeFlow(createMobileChangeIo((async (name: unknown) => (name === startPhoneChange ? load('Start.coach').data : name === finishPhoneChange ? load('Verify.coach').data : { phone: null })) as unknown as Post), { accountId, originalPhone: '+14155550101', now: () => Date.parse('2026-12-08T01:58:00.000Z') })
      flow.setDraft('(415) 555-0143')
      await flow.start(null)
      flow.setCode('000000')
      return { ok: await flow.verify(), flow }
    }
    expect((await run(actor.userId)).ok).toBe(true)
    expect((await run('usr_someone_else')).ok).toBe(false)
  })

  const cases: Array<[string, MobileChangeProblemKind, Record<string, unknown>]> = [
    ['Start.player.error-invalid-phone', 'number', { field: 'phone' }],
    ['Start.player.error-phone-not-supported', 'number', { field: 'phone' }],
    ['Start.player.error-current-password-required', 'password', { field: 'currentPassword' }],
    ['Start.player.error-wrong-password', 'password', { field: 'currentPassword', attemptsLeft: 9 }],
    ['Start.player.error-rate-limited', 'limited', { reason: 'rate_limited' }],
    ['Start.player.error-auth-unavailable', 'unavailable', { reason: 'auth_unavailable' }],
    ['Start.guest.error-unauthorized', 'session', {}],
    ['Start.lee.error-reauth-required', 'reauth', {}],
    ['Resend.player.error-resend-too-soon', 'limited', { reason: 'resend_too_soon' }],
    ['Resend.player.error-no-code', 'code_gone', { reason: 'no_code' }],
    ['Verify.player.error-code-wrong', 'code', { field: 'code', attemptsLeft: 4 }],
    ['Verify.player.error-code-expired', 'code_gone', { reason: 'code_expired' }],
    ['Verify.player.error-no-code', 'code_gone', { reason: 'no_code' }],
    ['Verify.player.error-too-many-attempts', 'code_gone', { reason: 'too_many_attempts', attemptsLeft: 0 }],
    ['Verify.player.error-code-locked', 'locked', { reason: 'code_locked' }],
    ['Verify.coach.error-phone-changed', 'changed', { reason: 'phone_changed' }],
  ]
  for (const [name, kind, extra] of cases) {
    it(`${name} is a ${kind}`, () => expect(classifyFailure(failure(name), false)).toMatchObject({ kind, ...extra }))
  }

  it('every recorded server timestamp becomes the matching hold, and only that one', () => {
    const at = (name: string, key: string) => Date.parse(String(load(name).error?.details?.[key]))
    expect(classifyFailure(failure('Start.player.error-rate-limited'))).toMatchObject({ retryAt: at('Start.player.error-rate-limited', 'retryAt'), resendAt: null })
    expect(classifyFailure(failure('Start.player.error-auth-unavailable'))).toMatchObject({ retryAt: at('Start.player.error-auth-unavailable', 'retryAt') })
    expect(classifyFailure(failure('Verify.player.error-code-locked'))).toMatchObject({ retryAt: at('Verify.player.error-code-locked', 'retryAt') })
    expect(classifyFailure(failure('Resend.player.error-resend-too-soon'))).toMatchObject({ resendAt: at('Resend.player.error-resend-too-soon', 'resendAt'), retryAt: null })
  })

  it('a password account restarts on a recorded reauth_required instead of signing out', () => {
    expect(classifyFailure(failure('Start.lee.error-reauth-required'), true)).toMatchObject({ kind: 'restart', field: 'currentPassword' })
  })

  it('no recorded error envelope contains a destination-specific reason', () => {
    for (const [name] of cases) expect(String(load(name).error?.details?.reason ?? '')).not.toMatch(/same_number|taken|in_use|occupied/)
  })
})
