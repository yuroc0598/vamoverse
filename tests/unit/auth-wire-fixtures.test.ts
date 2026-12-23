import { afterEach, describe, expect, it, vi } from 'vitest'
import wire from '../fixtures/auth-intent-wire.json'
import { AUTH_FLOW_COPY as C } from '@/lib/format'
import { createAuthFlow, resendAvailableAt, type AuthFlow } from '@/lib/auth-flow'

vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'http://wire.test')
const { authIo } = await import('@/lib/client/auth-io')

type Scenario = keyof typeof wire
type Step = Scenario | 'network' | { status: number; body: unknown }

function transport(steps: Step[]) {
  const calls: { url: string; body: unknown }[] = []
  const queue = [...steps]
  vi.stubGlobal('fetch', vi.fn(async (input: string | Request, init?: { body?: string }) => {
    const request = input instanceof Request ? input : null
    const text = request ? await request.text() : init?.body
    calls.push({ url: String(request?.url ?? input).replace(/^.*(\/v1\/.*)$/, '$1'), body: text ? JSON.parse(text) : null })
    const next = queue.shift()
    if (next === undefined) throw new Error('unexpected request')
    if (next === 'network') throw new TypeError('Failed to fetch')
    const recorded = typeof next === 'string' ? wire[next] : { httpStatus: next.status, body: next.body }
    const raw = recorded.body as { data?: unknown; error?: unknown } | unknown
    const answer = typeof raw === 'object' && raw !== null && 'data' in (raw as object) && !('error' in (raw as object))
      ? (raw as { data: unknown }).data
      : raw
    return new Response(JSON.stringify(answer), { status: recorded.httpStatus })
  }))
  return calls
}
afterEach(() => { vi.unstubAllGlobals() })

const start = (intent: 'recover' | 'alternate' | 'signup', phone = '(415) 555-0142'): AuthFlow => {
  const f = createAuthFlow(authIo)
  f.go(intent)
  f.set('phone', phone)
  return f
}
const reasons = C.reasons

describe('recorded server answers drive the Sign in controller through the real client transport', () => {
  it('a sent code shows the challenge’s own destination and the server’s resend time', async () => {
    const calls = transport(['send_ok'])
    const f = start('signup')
    await f.submit()
    expect(calls[0]).toEqual({ url: '/v1/auth/codes', body: { phone: '+14155550142', intent: 'signUp' } })
    expect(f.view()).toMatchObject({ step: 'code', number: '+14155550142', phoneText: '(415) 555-0142', focus: 'code' })
    expect(f.view().resendAt).toBe(new Date(wire.send_ok.body.data!.resendAt).getTime())
  })

  it('a send that is too early keeps the countdown from the server time and shows no message', async () => {
    transport(['send_ok', 'send_resend_too_soon'])
    const f = start('signup')
    await f.submit()
    await f.resend(Number.MAX_SAFE_INTEGER)
    const details = wire.send_resend_too_soon.body.error!.details as { resendAt: string }
    expect(f.view()).toMatchObject({ message: null, focus: 'resend', resendAt: new Date(details.resendAt).getTime() })
  })

  it.each([['send_invalid_phone', reasons.invalid_phone], ['send_phone_not_supported', reasons.phone_not_supported]] as const)('%s keeps the phone step with neutral wording', async (scenario, line) => {
    transport([scenario])
    const f = start('alternate', '555')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'phone', message: line, focus: 'phone' })
  })

  it.each([['send_rate_limited', reasons.rate_limited], ['send_code_locked', reasons.code_locked]] as const)('%s honours the server retry time', async (scenario, line) => {
    transport(['send_ok', scenario])
    const f = start('alternate')
    await f.submit()
    await f.resend(Number.MAX_SAFE_INTEGER)
    const details = (wire[scenario].body.error as { details: { retryAt: string } }).details
    expect(f.view().message).toBe(line)
    expect(f.view().retryAt).toBe(new Date(details.retryAt).getTime())
    expect(resendAvailableAt(f.view())).toBeGreaterThanOrEqual(new Date(details.retryAt).getTime())
  })

  it('every wrong code keeps the flow, then the fifth asks for a new code', async () => {
    transport(['send_ok', 'verify_attempt_0', 'verify_attempt_1', 'verify_attempt_2', 'verify_attempt_3', 'verify_attempt_4'])
    const f = start('alternate')
    await f.submit()
    for (let i = 0; i < 4; i += 1) {
      f.set('code', '111111')
      await f.submit()
      expect(f.view()).toMatchObject({ step: 'code', message: reasons.code_wrong, code: '', focus: 'code' })
    }
    f.set('code', '111111')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'code', message: reasons.too_many_attempts, focus: 'resend', done: null })
  })

  it.each([['verify_wrong_intent_no_code', reasons.no_code], ['verify_code_expired', reasons.code_expired], ['signin_verify_replay_no_code', reasons.no_code]] as const)('%s asks to send a new code without switching verifier', async (scenario, line) => {
    const calls = transport(['send_signin_ok', scenario])
    const f = start('alternate', '(415) 555-0001')
    await f.submit()
    f.set('code', '000000')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'code', message: line, focus: 'resend' })
    expect(calls.map((c) => c.url)).toEqual(['/v1/auth/codes', '/v1/auth/codes/verify'])
    expect(calls[1].body).toEqual({ phone: '+14155550001', code: '000000', intent: 'signIn' })
  })

  it('Text me a sign-in code signs in on the recorded session answer', async () => {
    transport(['send_signin_ok', 'signin_verify_session'])
    const f = start('alternate', '(415) 555-0001')
    await f.submit()
    f.set('code', '000000')
    expect(await f.submit()).toBe(true)
    expect(f.view().done).toEqual({ next: 'done', reload: false })
  })
})

describe('recorded sign-up answers', () => {
  it('a verified code only unlocks Name and Password, and Create account signs in and goes to setup', async () => {
    const calls = transport(['send_ok', 'signup_verify_token', 'complete_ok'])
    const f = start('signup')
    await f.submit()
    f.set('code', '000000')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'details', focus: 'name', done: null })
    expect(calls.map((c) => c.url)).toEqual(['/v1/auth/codes', '/v1/auth/codes/verify'])
    f.set('name', 'Pat Newcomer')
    f.set('newPassword', 'a-brand-new-pass-1')
    expect(await f.submit()).toBe(true)
    expect(calls[2].url).toBe('/v1/auth/sign-up')
    expect(calls[2].body).toMatchObject({ displayName: 'Pat Newcomer', password: 'a-brand-new-pass-1' })
    expect(typeof (calls[2].body as { completionToken: string }).completionToken).toBe('string')
    expect(f.view().done).toEqual({ next: 'setup', reload: false })
  })

  it('a weak password stays on the field with the server wording', async () => {
    transport(['send_ok', 'signup_verify_token', 'complete_weak_password'])
    const f = start('signup')
    await f.submit()
    f.set('code', '000000')
    await f.submit()
    f.set('name', 'Pat')
    f.set('newPassword', 'abcdefgh')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'details', message: wire.complete_weak_password.body.error!.message, messageField: 'new', focus: 'new', done: null })
  })

  it('a tampered or expired token goes back to the phone step asking for a new code', async () => {
    transport(['send_ok', 'signup_verify_token', 'complete_bad_token_code_expired'])
    const f = start('signup')
    await f.submit()
    f.set('code', '000000')
    await f.submit()
    f.set('name', 'Pat')
    f.set('newPassword', 'a-brand-new-pass-1')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'phone', message: reasons.code_expired, phone: '(415) 555-0142' })
  })

  it('a taken or already-used sign-up is a definite refusal of this attempt: Sign in with the phone kept and the generic line, never may-have-gone-through and never start again', async () => {
    transport(['send_ok', 'signup_verify_token', 'complete_replay_sign_up_unavailable'])
    const f = start('signup')
    await f.submit()
    f.set('code', '000000')
    await f.submit()
    f.set('name', 'Pat')
    f.set('newPassword', 'a-brand-new-pass-1')
    await f.submit()
    expect(f.view()).toMatchObject({ intent: 'login', step: 'phone', phone: '(415) 555-0142', message: C.fallback })
    expect(f.view().message).not.toMatch(/start again|may have/i)
  })

  it('no response, a timeout or a server error on Create account never resends and says it may have gone through', async () => {
    for (const unanswered of ['network', { status: 504, body: { error: { code: 'internal', message: 'timeout', details: {} } } }, { status: 200, body: 'not json at all' }] as Step[]) {
      const calls = transport(['send_ok', 'signup_verify_token', unanswered])
      const f = start('signup')
      await f.submit()
      f.set('code', '000000')
      await f.submit()
      f.set('name', 'Pat')
      f.set('newPassword', 'a-brand-new-pass-1')
      await f.submit()
      expect(f.view(), JSON.stringify(unanswered)).toMatchObject({ intent: 'login', step: 'phone', message: C.maybeDone })
      expect(calls.filter((c) => c.url === '/v1/auth/sign-up')).toHaveLength(1)
    }
  })
})

describe('recorded password answers', () => {
  it('a wrong pair and an unknown number give the identical neutral screen', async () => {
    const seen: unknown[] = []
    for (const scenario of ['password_wrong_pair', 'password_unknown_number'] as const) {
      transport([scenario])
      const f = createAuthFlow(authIo)
      f.set('phone', '(415) 555-0001')
      f.set('password', 'definitely-not-it')
      await f.submit()
      const v = f.view()
      seen.push({ message: v.message, field: v.messageField, focus: v.focus, password: v.password, done: v.done })
    }
    expect(seen[0]).toEqual(seen[1])
    expect(seen[0]).toMatchObject({ message: C.wrongPair, field: 'password' })
  })
})

describe('recorded Forgot password answers', () => {
  async function toDetails() {
    const calls = transport(['send_reset_ok', 'reset_verify_session'])
    const f = start('recover', '(415) 555-0001')
    await f.submit()
    f.set('code', '000000')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'details', focus: 'new', done: null })
    return { f, calls }
  }
  const finish = async (f: AuthFlow, password = 'a-brand-new-pass-1') => { f.set('newPassword', password); return f.submit() }

  it('verifies as the reset intent, asks for one New password, and finishes signed in with a reload', async () => {
    const { f, calls } = await toDetails()
    expect(calls[1].body).toEqual({ phone: '+14155550001', code: '000000', intent: 'resetPassword' })
    transport(['reset_complete_ok'])
    expect(await finish(f)).toBe(true)
    expect(f.view().done).toEqual({ next: 'done', reload: true })
  })

  it.each([['reset_complete_weak_password'], ['reset_complete_common_password']] as const)('%s stays on the field with the server wording and the window stays open', async (scenario) => {
    const { f } = await toDetails()
    transport([scenario, 'reset_complete_ok'])
    await finish(f, 'abcdefgh')
    expect(f.view()).toMatchObject({ step: 'details', message: wire[scenario].body.error!.message, messageField: 'new', focus: 'new', done: null })
    expect(await f.submit()).toBe(true)
  })

  it('the reset session being gone (401 session_expired) on the first attempt is a definite refusal: Sign in with the phone kept and the generic line, no claim that it ran out or may have gone through', async () => {
    const { f } = await toDetails()
    transport(['reset_complete_replay_with_old_token'])
    await finish(f)
    expect(f.view()).toMatchObject({ intent: 'login', step: 'phone', phone: '(415) 555-0001', password: '', message: C.fallback })
    expect(f.view().message).not.toMatch(/ran out|expired|start again|may have/i)
  })

  it('a session that is not a reset session (403 reset_required) goes to Sign in with the generic line', async () => {
    const { f } = await toDetails()
    transport(['reset_required_ordinary'])
    await finish(f)
    expect(f.view()).toMatchObject({ intent: 'login', message: C.fallback })
  })

  it('no response on Set new password never resends and says it may have gone through', async () => {
    const { f } = await toDetails()
    const calls = transport(['network'])
    await finish(f)
    expect(f.view()).toMatchObject({ intent: 'login', phone: '(415) 555-0001', message: C.maybeDone })
    expect(calls.filter((c) => c.url === '/v1/auth/password-reset')).toHaveLength(1)
  })
})

describe('the browser shape: the same answers with session null and the cookie carried by the response', () => {
  const browser = (scenario: Scenario): Step => {
    const recorded = wire[scenario]
    const body = JSON.parse(JSON.stringify(recorded.body)) as { data?: { session?: unknown } }
    if (body.data && 'session' in body.data) body.data.session = null
    return { status: recorded.httpStatus, body }
  }

  it('sign-in by code, sign-in by password, reset verify, Create account and Set new password all read only next and the token', async () => {
    transport(['send_signin_ok', browser('signin_verify_session')])
    const a = start('alternate', '(415) 555-0001')
    await a.submit()
    a.set('code', '000000')
    expect(await a.submit()).toBe(true)
    expect(a.view().done).toEqual({ next: 'done', reload: false })

    transport(['send_ok', 'signup_verify_token', browser('complete_ok')])
    const b = start('signup')
    await b.submit()
    b.set('code', '000000')
    await b.submit()
    b.set('name', 'Pat')
    b.set('newPassword', 'a-brand-new-pass-1')
    expect(await b.submit()).toBe(true)
    expect(b.view().done).toEqual({ next: 'setup', reload: false })

    transport(['send_reset_ok', browser('reset_verify_session'), browser('reset_complete_ok')])
    const c = start('recover', '(415) 555-0001')
    await c.submit()
    c.set('code', '000000')
    await c.submit()
    expect(c.view().step).toBe('details')
    c.set('newPassword', 'a-brand-new-pass-1')
    expect(await c.submit()).toBe(true)
    expect(c.view().done).toEqual({ next: 'done', reload: true })
  })

  it('the sign-up verify answer carries a completion token and no session in either shape', () => {
    const body = wire.signup_verify_token.body.data as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['completionToken', 'expiresAt'])
  })

  it('after Set new password the page is loaded fresh, so the account is read with the cookie the response set and never from a retained body', async () => {
    const form = (await import('fs')).readFileSync('src/app/login/login-form.tsx', 'utf8')
    expect(form).toContain('window.location.assign(to)')
    expect(form.indexOf('window.location.assign(to)')).toBeLessThan(form.indexOf('router.replace(to)'))
    expect(form).not.toMatch(/account\.me|localStorage|sessionStorage/)
  })
})
