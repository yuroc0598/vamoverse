import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import { AUTH_FLOW_COPY as C } from '@/lib/format'
import { createAuthFlow, resendAvailableAt, resendLabel, secondsLeft, type AuthIo, type CodeSent } from '@/lib/auth-flow'

const at = (ms: number) => new Date(1_000_000 + ms).toISOString()
const sent = (over: Partial<CodeSent> = {}): CodeSent => ({ phone: '+14155550101', phoneText: '(415) 555-0101', expiresAt: at(600_000), resendAt: at(30_000), attemptsLeft: 5, ...over })
const err = (reason: string, status = 400, details: Record<string, unknown> = {}, message = 'x') => new ApiError(message, status, status === 422 ? 'invalid_input' : 'bad_request', { reason, ...details })
const gate = <T,>() => {
  let release: (value: T) => void = () => undefined
  let fail: (error: unknown) => void = () => undefined
  const done = new Promise<T>((resolve, reject) => { release = resolve; fail = reject })
  return { done, release, fail }
}

function io(over: Partial<AuthIo> = {}) {
  const base = {
    signIn: vi.fn(async () => ({ next: 'done' as const })),
    sendCode: vi.fn(async () => sent()),
    verifyCode: vi.fn(async (_phone: string, _code: string, intent: string) => (intent === 'signUp' ? { kind: 'completion' as const, token: 'tok' } : intent === 'resetPassword' ? { kind: 'reset' as const, next: 'setPassword' as const } : { kind: 'session' as const, next: 'done' as const })),
    completeSignUp: vi.fn(async () => ({ next: 'setup' as const })),
    completeReset: vi.fn(async () => ({ next: 'done' as const })),
  }
  return { ...base, ...over } as AuthIo & typeof base
}

describe('one-page password sign-in', () => {
  it('signs in with the +1 number and the password and reports where to go next', async () => {
    const x = io()
    const f = createAuthFlow(x)
    f.set('phone', '(415) 555-0101')
    f.set('password', 'secret-pass-1')
    expect(await f.submit()).toBe(true)
    expect(x.signIn).toHaveBeenCalledWith('+14155550101', 'secret-pass-1')
    expect(f.view().done).toEqual({ next: 'done', reload: false })
    expect(f.view().password).toBe('')
  })

  it('does nothing until both fields are filled, and a double tap sends one request', async () => {
    const g = gate<{ next: 'done' }>()
    const x = io({ signIn: vi.fn(() => g.done) })
    const f = createAuthFlow(x)
    expect(await f.submit()).toBe(false)
    f.set('phone', '(415) 555-0101')
    expect(await f.submit()).toBe(false)
    f.set('password', 'secret-pass-1')
    const first = f.submit()
    expect(await f.submit()).toBe(false)
    g.release({ next: 'done' })
    await first
    expect(x.signIn).toHaveBeenCalledTimes(1)
  })

  it('a bad pair, whatever the reason behind it, shows only the neutral line, clears the password and focuses it', async () => {
    const x = io({ signIn: vi.fn(async () => { throw err('wrong_password', 400, {}, 'Wrong password. 3 tries left') }) })
    const f = createAuthFlow(x)
    f.set('phone', '(415) 555-0101')
    f.set('password', 'nope')
    await f.submit()
    expect(f.view()).toMatchObject({ message: C.wrongPair, messageField: 'password', password: '', focus: 'password', busy: false, done: null })
    expect(JSON.stringify(f.view())).not.toContain('tries left')
  })

  it('a limit shows the neutral limit line and any other failure the generic fallback, never raw server text', async () => {
    for (const [error, line] of [[err('rate_limited', 429, { retryAt: at(5000) }, 'Try again in 5 minutes'), C.reasons.rate_limited], [new TypeError('offline'), C.fallback], [err('internal', 500, {}, 'db exploded'), C.fallback]] as const) {
      const f = createAuthFlow(io({ signIn: vi.fn(async () => { throw error }) }))
      f.set('phone', '(415) 555-0101')
      f.set('password', 'x')
      await f.submit()
      expect(f.view().message).toBe(line)
    }
  })

  it('the three other screens are separate intents that start from the sign-in phone', () => {
    const f = createAuthFlow(io())
    f.set('phone', '(415) 555-0101')
    f.go('recover')
    expect(f.view()).toMatchObject({ intent: 'recover', step: 'phone', phone: '(415) 555-0101', password: '' })
    f.go('alternate')
    expect(f.view()).toMatchObject({ intent: 'alternate', phone: '(415) 555-0101' })
    f.go('signup')
    expect(f.view()).toMatchObject({ intent: 'signup', phone: '' })
    f.go('login')
    expect(f.view()).toMatchObject({ intent: 'login', step: 'phone', focus: 'phone' })
  })
})

describe('each code intent uses only its own purpose', () => {
  it.each([['recover', 'resetPassword'], ['alternate', 'signIn'], ['signup', 'signUp']] as const)('%s sends and verifies %s and nothing else', async (intent, purpose) => {
    const x = io()
    const f = createAuthFlow(x)
    f.go(intent)
    f.set('phone', '(415) 555-0101')
    expect(await f.submit()).toBe(true)
    expect(x.sendCode).toHaveBeenCalledWith('+14155550101', purpose)
    expect(f.view()).toMatchObject({ step: 'code', number: '+14155550101', phoneText: '(415) 555-0101', code: '', focus: 'code' })
    f.set('code', '123456')
    await f.submit()
    expect(x.verifyCode).toHaveBeenCalledWith('+14155550101', '123456', purpose)
    expect(x.signIn).not.toHaveBeenCalled()
  })

  it('the code field takes only six digits and Verify needs all six', async () => {
    const x = io()
    const f = createAuthFlow(x)
    f.go('alternate')
    f.set('phone', '4155550101')
    await f.submit()
    f.set('code', '12ab34 56789')
    expect(f.view().code).toBe('123456')
    f.set('code', '123')
    expect(await f.submit()).toBe(false)
    expect(x.verifyCode).not.toHaveBeenCalled()
  })

  it('a blank phone is not sent', async () => {
    const x = io()
    const f = createAuthFlow(x)
    f.go('signup')
    expect(await f.submit()).toBe(false)
    expect(f.view()).toMatchObject({ message: C.reasons.invalid_phone, focus: 'phone' })
    expect(x.sendCode).not.toHaveBeenCalled()
  })
})

describe('Text me a sign-in code', () => {
  it('signs into the existing account after the code and creates nothing, changes no password, asks for no password', async () => {
    const x = io()
    const f = createAuthFlow(x)
    f.go('alternate')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    f.set('code', '123456')
    expect(await f.submit()).toBe(true)
    expect(f.view()).toMatchObject({ done: { next: 'done', reload: false }, step: 'code' })
    expect(x.completeSignUp).not.toHaveBeenCalled()
    expect(x.completeReset).not.toHaveBeenCalled()
  })

  it('a verify answer that is not a session can never complete it', async () => {
    const x = io({ verifyCode: vi.fn(async () => ({ kind: 'reset' as const, next: 'setPassword' as const })) })
    const f = createAuthFlow(x)
    f.go('alternate')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    f.set('code', '123456')
    expect(await f.submit()).toBe(false)
    expect(f.view().done).toBeNull()
    expect(f.view().message).toBe(C.fallback)
  })
})

describe('Reset password', () => {
  it('verifies, then asks for one new password (no confirmation), and finishes signed in with a reload', async () => {
    const x = io()
    const f = createAuthFlow(x)
    f.go('recover')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    f.set('code', '123456')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'details', focus: 'new', done: null })
    f.set('newPassword', 'short')
    expect(await f.submit()).toBe(false)
    expect(f.view()).toMatchObject({ message: C.passwordShort, messageField: 'new', focus: 'new' })
    expect(x.completeReset).not.toHaveBeenCalled()
    f.set('newPassword', 'a-brand-new-pass-1')
    expect(await f.submit()).toBe(true)
    expect(x.completeReset).toHaveBeenCalledWith({ password: 'a-brand-new-pass-1' })
    expect(f.view().done).toEqual({ next: 'done', reload: true })
    expect(f.view().newPassword).toBe('')
  })

  it('a weak or common password keeps the person on the field with the server’s reason, and the window is still open to retry', async () => {
    const x = io({ completeReset: vi.fn(async () => { throw err('weak_password', 422, { field: 'password' }, 'auth.completeReset: Use at least 8 characters.') }) })
    const f = createAuthFlow(x)
    f.go('recover')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    f.set('code', '123456')
    await f.submit()
    f.set('newPassword', 'abcdefgh')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'details', message: 'Use at least 8 characters.', messageField: 'new', focus: 'new', done: null })
    x.completeReset.mockResolvedValueOnce({ next: 'done' })
    expect(await f.submit()).toBe(true)
  })

  it('a definite refusal of the first attempt (not a reset session, or the reset session is gone) returns to Sign in with the phone kept and the generic line, never the may-have-gone-through line', async () => {
    for (const [error, line] of [[err('reset_required', 403), C.fallback], [new ApiError('Sign in', 401, 'unauthorized', { reason: 'session_expired' }), C.fallback]] as const) {
      const f = createAuthFlow(io({ completeReset: vi.fn(async () => { throw error }) }))
      f.go('recover')
      f.set('phone', '(415) 555-0101')
      await f.submit()
      f.set('code', '123456')
      await f.submit()
      f.set('newPassword', 'a-brand-new-pass-1')
      await f.submit()
      expect(f.view()).toMatchObject({ intent: 'login', step: 'phone', phone: '(415) 555-0101', password: '', newPassword: '', message: line })
    }
  })

  it('an unanswered finish (no response, timeout or 5xx) says it may have gone through, offers Sign in with the phone kept, and never resends or claims the window lapsed', async () => {
    for (const error of [new TypeError('Failed to fetch'), new ApiError('x', 500, 'internal', {}), new ApiError('x', 503, 'unavailable', {}), new ApiError('x', 408, 'timeout', {})]) {
      const x = io({ completeReset: vi.fn(async () => { throw error }) })
      const f = createAuthFlow(x)
      f.go('recover')
      f.set('phone', '(415) 555-0101')
      await f.submit()
      f.set('code', '123456')
      await f.submit()
      f.set('newPassword', 'a-brand-new-pass-1')
      expect(await f.submit()).toBe(false)
      expect(f.view()).toMatchObject({ intent: 'login', step: 'phone', phone: '(415) 555-0101', password: '', newPassword: '', message: C.maybeDone, done: null })
      expect(f.view().message).not.toBe(C.fallback)
      expect(await f.submit()).toBe(false)
      expect(x.completeReset).toHaveBeenCalledTimes(1)
    }
  })

  it('a sign-up code can never open the reset password screen', async () => {
    const x = io({ verifyCode: vi.fn(async () => ({ kind: 'completion' as const, token: 'tok' })) })
    const f = createAuthFlow(x)
    f.go('recover')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    f.set('code', '123456')
    expect(await f.submit()).toBe(false)
    expect(f.view().step).toBe('code')
  })
})

describe('Sign up', () => {
  it('creates nothing until Name and Password are submitted, then signs in and continues to onboarding', async () => {
    const x = io()
    const f = createAuthFlow(x)
    f.go('signup')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    f.set('code', '123456')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'details', focus: 'name' })
    expect(x.completeSignUp).not.toHaveBeenCalled()
    f.set('newPassword', 'a-brand-new-pass-1')
    expect(await f.submit()).toBe(false)
    expect(f.view()).toMatchObject({ message: C.nameNeeded, messageField: 'name', focus: 'name' })
    f.set('name', '  Maya Chen ')
    expect(await f.submit()).toBe(true)
    expect(x.completeSignUp).toHaveBeenCalledWith({ token: 'tok', displayName: 'Maya Chen', password: 'a-brand-new-pass-1' })
    expect(f.view().done).toEqual({ next: 'setup', reload: false })
  })

  it('a double tap on Create account sends one request', async () => {
    const g = gate<{ next: 'setup' }>()
    const x = io({ completeSignUp: vi.fn(() => g.done) })
    const f = createAuthFlow(x)
    f.go('signup')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    f.set('code', '123456')
    await f.submit()
    f.set('name', 'Maya')
    f.set('newPassword', 'a-brand-new-pass-1')
    const first = f.submit()
    expect(await f.submit()).toBe(false)
    g.release({ next: 'setup' })
    await first
    expect(x.completeSignUp).toHaveBeenCalledTimes(1)
  })

  it('an expired completion token returns to the phone step; a sign-up that is no longer available returns to Sign in with the generic line, not the may-have-gone-through line; neither resends', async () => {
    const expired = io({ completeSignUp: vi.fn(async () => { throw err('code_expired') }) })
    const a = createAuthFlow(expired)
    a.go('signup')
    a.set('phone', '(415) 555-0101')
    await a.submit()
    a.set('code', '123456')
    await a.submit()
    a.set('name', 'Maya')
    a.set('newPassword', 'a-brand-new-pass-1')
    await a.submit()
    expect(a.view()).toMatchObject({ intent: 'signup', step: 'phone', message: C.reasons.code_expired, focus: 'phone', phone: '(415) 555-0101', newPassword: '' })
    const gone = io({ completeSignUp: vi.fn(async () => { throw err('sign_up_unavailable', 409) }) })
    const b = createAuthFlow(gone)
    b.go('signup')
    b.set('phone', '(415) 555-0101')
    await b.submit()
    b.set('code', '123456')
    await b.submit()
    b.set('name', 'Maya')
    b.set('newPassword', 'a-brand-new-pass-1')
    await b.submit()
    expect(b.view()).toMatchObject({ intent: 'login', step: 'phone', message: C.fallback })
    expect(gone.completeSignUp).toHaveBeenCalledTimes(1)
    const weak = io({ completeSignUp: vi.fn(async () => { throw err('common_password', 422, { field: 'password' }, 'auth.completeSignUp: Pick a less common password.') }) })
    const c = createAuthFlow(weak)
    c.go('signup')
    c.set('phone', '(415) 555-0101')
    await c.submit()
    c.set('code', '123456')
    await c.submit()
    c.set('name', 'Maya')
    c.set('newPassword', 'password123')
    await c.submit()
    expect(c.view()).toMatchObject({ step: 'details', message: 'Pick a less common password.', messageField: 'new', focus: 'new' })
  })

  it('an unanswered Create account says it may have gone through, offers Sign in with the phone kept, and never resends the token', async () => {
    for (const error of [new TypeError('Failed to fetch'), new ApiError('x', 502, 'internal', {})]) {
      const x = io({ completeSignUp: vi.fn(async () => { throw error }) })
      const f = createAuthFlow(x)
      f.go('signup')
      f.set('phone', '(415) 555-0101')
      await f.submit()
      f.set('code', '123456')
      await f.submit()
      f.set('name', 'Maya')
      f.set('newPassword', 'a-brand-new-pass-1')
      expect(await f.submit()).toBe(false)
      expect(f.view()).toMatchObject({ intent: 'login', step: 'phone', phone: '(415) 555-0101', message: C.maybeDone, newPassword: '', name: '' })
      expect(await f.submit()).toBe(false)
      expect(x.completeSignUp).toHaveBeenCalledTimes(1)
    }
  })

  it('a sign-in or reset answer can never create the account', async () => {
    const x = io({ verifyCode: vi.fn(async () => ({ kind: 'session' as const, next: 'done' as const })) })
    const f = createAuthFlow(x)
    f.go('signup')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    f.set('code', '123456')
    expect(await f.submit()).toBe(false)
    expect(f.view().step).toBe('code')
    expect(x.completeSignUp).not.toHaveBeenCalled()
  })
})

describe('the code screen', () => {
  it('shows the challenge’s own destination and keeps Edit and Resend honest', async () => {
    const x = io()
    const f = createAuthFlow(x)
    f.go('alternate')
    f.set('phone', '415 555 0101')
    await f.submit()
    expect(f.view().phoneText).toBe('(415) 555-0101')
    f.editNumber()
    expect(f.view()).toMatchObject({ step: 'phone', phone: '415 555 0101', code: '', phoneText: '', focus: 'phone', done: null })
  })

  it('Resend is available only when the server says so, never fires itself, announces Code sent, and clears the old digits', async () => {
    const x = io()
    const f = createAuthFlow(x)
    f.go('alternate')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    const eligible = f.view().resendAt!
    f.set('code', '123456')
    expect(await f.resend(eligible - 1000)).toBe(false)
    expect(x.sendCode).toHaveBeenCalledTimes(1)
    x.sendCode.mockResolvedValueOnce(sent({ resendAt: at(90_000) }))
    expect(await f.resend(eligible)).toBe(true)
    expect(x.sendCode).toHaveBeenCalledTimes(2)
    expect(f.view()).toMatchObject({ code: '', notice: C.codeSent, focus: 'code', resendAt: new Date(at(90_000)).getTime() })
  })

  it('the Resend label counts down from the server time as m:ss and is plain when eligible', () => {
    expect(resendLabel(30)).toBe('Resend in 0:30')
    expect(resendLabel(5)).toBe('Resend in 0:05')
    expect(resendLabel(75)).toBe('Resend in 1:15')
    expect(resendLabel(0)).toBe('Resend code')
    expect(secondsLeft(10_000, 9_001)).toBe(1)
    expect(secondsLeft(10_000, 10_000)).toBe(0)
    expect(secondsLeft(null, 5)).toBe(0)
    expect(resendAvailableAt({ resendAt: 5, retryAt: 9 })).toBe(9)
    expect(resendAvailableAt({ resendAt: 7, retryAt: null })).toBe(7)
    expect(resendAvailableAt({ resendAt: null, retryAt: null })).toBeNull()
  })

  it('a too-early resend uses the server time instead of a message, and a lock or limit time is honoured', async () => {
    const x = io()
    const f = createAuthFlow(x)
    f.go('alternate')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    x.sendCode.mockRejectedValueOnce(err('resend_too_soon', 429, { resendAt: at(45_000) }))
    await f.resend(Number.MAX_SAFE_INTEGER)
    expect(f.view()).toMatchObject({ message: null, resendAt: new Date(at(45_000)).getTime(), focus: 'resend' })
    x.sendCode.mockRejectedValueOnce(err('rate_limited', 429, { retryAt: at(120_000) }))
    await f.resend(Number.MAX_SAFE_INTEGER)
    expect(f.view()).toMatchObject({ message: C.reasons.rate_limited, retryAt: new Date(at(120_000)).getTime() })
    expect(resendAvailableAt(f.view())).toBe(new Date(at(120_000)).getTime())
  })

  it.each([
    ['code_wrong', C.reasons.code_wrong, 'code', ''],
    ['code_expired', C.reasons.code_expired, 'resend', '123456'],
    ['too_many_attempts', C.reasons.too_many_attempts, 'resend', '123456'],
    ['no_code', C.reasons.no_code, 'resend', '123456'],
    ['code_locked', C.reasons.code_locked, 'resend', '123456'],
  ] as const)('%s keeps the person in this flow with neutral wording and no other verifier', async (reason, line, focus, code) => {
    const x = io({ verifyCode: vi.fn(async () => { throw err(reason, 400, {}, 'raw server wording') }) })
    const f = createAuthFlow(x)
    f.go('alternate')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    f.set('code', '123456')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'code', message: line, focus, code, intent: 'alternate' })
    expect(JSON.stringify(f.view())).not.toContain('raw server wording')
    expect(x.verifyCode).toHaveBeenCalledTimes(1)
    expect(x.signIn).not.toHaveBeenCalled()
  })

  it('send errors for a bad or unsupported number keep the phone step and focus the phone', async () => {
    for (const reason of ['invalid_phone', 'phone_not_supported'] as const) {
      const f = createAuthFlow(io({ sendCode: vi.fn(async () => { throw err(reason) }) }))
      f.go('recover')
      f.set('phone', '(415) 555')
      await f.submit()
      expect(f.view()).toMatchObject({ step: 'phone', message: C.reasons[reason], focus: 'phone', messageField: 'phone' })
    }
    const f = createAuthFlow(io({ sendCode: vi.fn(async () => { throw err('auth_unavailable', 503) }) }))
    f.go('signup')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    expect(f.view().message).toBe(C.reasons.auth_unavailable)
  })

  it('an unknown reason or a transport failure gets the generic fallback', async () => {
    for (const error of [err('something_new'), new TypeError('offline'), new ApiError('x', 500, 'internal', {})]) {
      const f = createAuthFlow(io({ sendCode: vi.fn(async () => { throw error }) }))
      f.go('alternate')
      f.set('phone', '(415) 555-0101')
      await f.submit()
      expect(f.view()).toMatchObject({ step: 'phone', message: C.fallback, focus: 'error' })
    }
  })
})

describe('late results from an abandoned step are ignored', () => {
  it('a code sent for the number the person already edited away from does not move the screen', async () => {
    const g = gate<CodeSent>()
    const x = io({ sendCode: vi.fn(() => g.done) })
    const f = createAuthFlow(x)
    f.go('alternate')
    f.set('phone', '(415) 555-0101')
    const sending = f.submit()
    f.go('login')
    g.release(sent())
    expect(await sending).toBe(false)
    expect(f.view()).toMatchObject({ intent: 'login', step: 'phone' })
  })

  it('a verify result that arrives after Change number or another intent is dropped', async () => {
    const g = gate<{ kind: 'session'; next: 'done' }>()
    const x = io({ verifyCode: vi.fn(() => g.done) })
    const f = createAuthFlow(x)
    f.go('alternate')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    f.set('code', '123456')
    const verifying = f.submit()
    f.editNumber()
    g.release({ kind: 'session', next: 'done' })
    expect(await verifying).toBe(false)
    expect(f.view()).toMatchObject({ step: 'phone', done: null })
  })

  it('a sign-in answer after the person left for another intent is dropped', async () => {
    const g = gate<{ next: 'done' }>()
    const x = io({ signIn: vi.fn(() => g.done) })
    const f = createAuthFlow(x)
    f.set('phone', '(415) 555-0101')
    f.set('password', 'x')
    const signing = f.submit()
    f.go('signup')
    g.release({ next: 'done' })
    expect(await signing).toBe(false)
    expect(f.view()).toMatchObject({ intent: 'signup', done: null })
  })

  it('a completion token never survives leaving the flow', async () => {
    const x = io()
    const f = createAuthFlow(x)
    f.go('signup')
    f.set('phone', '(415) 555-0101')
    await f.submit()
    f.set('code', '123456')
    await f.submit()
    f.go('login')
    f.go('signup')
    f.set('phone', '(415) 555-0101')
    expect(f.view().step).toBe('phone')
    await f.submit()
    expect(f.view().step).toBe('code')
    expect(x.completeSignUp).not.toHaveBeenCalled()
    expect(x.sendCode).toHaveBeenCalledTimes(2)
  })

  it('notifies subscribers and stops after unsubscribe', async () => {
    const f = createAuthFlow(io())
    const seen: number[] = []
    const off = f.subscribe(() => seen.push(1))
    f.go('recover')
    off()
    f.go('login')
    expect(seen).toEqual([1])
  })
})
