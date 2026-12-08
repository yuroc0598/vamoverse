import { describe, expect, it, vi, type Mock } from 'vitest'
import { CommandError } from '@/lib/client/api'
import { canRetryVerify, classifyFailure, codeDigits, createMobileChangeFlow, eligibleAt, initialMobileChangeState, mobileChangeReducer, toMs, type Changed, type CodeSent, type MobileChangeIo } from '@/lib/mobile-change'

const SENT: CodeSent = { phone: '+14155550100', phoneText: '(415) 555-0100', expiresAt: '2026-12-08T10:10:00.000Z', resendAt: '2026-12-08T10:00:30.000Z', attemptsLeft: 5 }
const CHANGED: Changed = { phone: '+14155550100', phoneText: '(415) 555-0100' }
const refusal = (status: number, reason: string, details: Record<string, unknown> = {}) => new CommandError('server text', 'bad_request', status, { reason, ...details })
const gate = <T,>() => {
  let ok: (value: T) => void = () => undefined
  let fail: (error: unknown) => void = () => undefined
  const promise = new Promise<T>((resolve, reject) => { ok = resolve; fail = reject })
  return { promise, ok, fail }
}
interface Fakes {
  start: Mock<MobileChangeIo['start']>
  verify: Mock<MobileChangeIo['verify']>
  readPhone: Mock<MobileChangeIo['readPhone']>
  resend: Mock<NonNullable<MobileChangeIo['resend']>>
}
const io = (over: Partial<MobileChangeIo> = {}): Fakes => ({
  start: vi.fn(async () => SENT),
  verify: vi.fn(async () => CHANGED),
  readPhone: vi.fn(async () => '+14155550199' as string | null),
  ...over,
}) as unknown as Fakes
const typed = async (flow: ReturnType<typeof createMobileChangeFlow>, number = '(415) 555-0100') => { flow.setDraft(number); return flow.start(null) }
const atCode = async (x = io()) => { const flow = createMobileChangeFlow(x); await typed(flow); flow.setCode('123456'); return { flow, x } }

describe('wire outcomes are classified from the server reason and status alone', () => {
  const cases: Array<[string, unknown, Record<string, unknown>]> = [
    ['invalid_phone', refusal(400, 'invalid_phone', { field: 'phone' }), { kind: 'number', field: 'phone' }],
    ['phone_not_supported', refusal(400, 'phone_not_supported', { field: 'phone' }), { kind: 'number', field: 'phone' }],
    ['current_password_required', refusal(400, 'current_password_required', { field: 'currentPassword' }), { kind: 'password', field: 'currentPassword' }],
    ['wrong_password carries attemptsLeft', refusal(400, 'wrong_password', { field: 'currentPassword', attemptsLeft: 2 }), { kind: 'password', attemptsLeft: 2 }],
    ['reauth_required', refusal(403, 'reauth_required'), { kind: 'reauth' }],
    ['rate_limited carries retryAt in ms', refusal(429, 'rate_limited', { retryAt: '2026-12-08T11:00:00.000Z' }), { kind: 'limited', retryAt: Date.parse('2026-12-08T11:00:00.000Z') }],
    ['resend_too_soon carries resendAt in ms', refusal(429, 'resend_too_soon', { resendAt: '2026-12-08T10:00:30.000Z' }), { kind: 'limited', resendAt: Date.parse('2026-12-08T10:00:30.000Z') }],
    ['code_locked carries retryAt', refusal(429, 'code_locked', { retryAt: '2026-12-09T00:00:00.000Z' }), { kind: 'locked', retryAt: Date.parse('2026-12-09T00:00:00.000Z') }],
    ['auth_unavailable', refusal(503, 'auth_unavailable'), { kind: 'unavailable', retryAt: null }],
    ['auth_unavailable carries the server retryAt', refusal(503, 'auth_unavailable', { retryAt: '2026-12-09T10:00:00.000Z' }), { kind: 'unavailable', retryAt: Date.parse('2026-12-09T10:00:00.000Z') }],
    ['code_wrong carries attemptsLeft', refusal(400, 'code_wrong', { field: 'code', attemptsLeft: 3 }), { kind: 'code', field: 'code', attemptsLeft: 3 }],
    ['too_many_attempts ends the code', refusal(400, 'too_many_attempts'), { kind: 'code_gone', attemptsLeft: 0 }],
    ['code_expired', refusal(400, 'code_expired'), { kind: 'code_gone' }],
    ['no_code', refusal(400, 'no_code'), { kind: 'code_gone' }],
    ['phone_changed', refusal(409, 'phone_changed'), { kind: 'changed' }],
    ['401 session_expired', refusal(401, 'session_expired'), { kind: 'session' }],
    ['a bare 401', new CommandError('x', 'unauthorized', 401), { kind: 'session' }],
    ['an unknown 4xx is a definite refusal, never an uncertain result', refusal(422, 'something_new'), { kind: 'refused', reason: 'something_new' }],
    ['an unexpected 5xx is uncertain', refusal(502, 'upstream'), { kind: 'unconfirmed' }],
    ['a network failure is uncertain', new TypeError('Failed to fetch'), { kind: 'unconfirmed' }],
  ]
  for (const [name, error, expected] of cases) it(name, () => expect(classifyFailure(error)).toMatchObject(expected))

  it('has no same-number or occupancy outcome at all: those reasons are just unknown refusals', () => {
    for (const reason of ['same_number', 'phone_taken', 'phone_in_use', 'occupied']) expect(classifyFailure(refusal(400, reason))).toMatchObject({ kind: 'refused', reason })
  })
})

describe('starting a change', () => {
  it('sends the server-normalized number once, and the password only when one is given', async () => {
    const x = io()
    const flow = createMobileChangeFlow(x)
    flow.setDraft('(415) 555-0100')
    expect(await flow.start('a-long-pass-phrase-9')).toBe(true)
    expect(x.start).toHaveBeenCalledTimes(1)
    expect(x.start).toHaveBeenCalledWith({ phone: '+14155550100', currentPassword: 'a-long-pass-phrase-9' })
    const y = io()
    const other = createMobileChangeFlow(y)
    other.setDraft('415 555 0100')
    await other.start(null)
    expect(y.start).toHaveBeenCalledWith({ phone: '+14155550100' })
    expect(Object.keys(y.start.mock.calls[0][0])).toEqual(['phone'])
  })

  it('moves to the code step on the server numbers and timestamps, not on any local timer or claim', async () => {
    const { flow } = await atCode()
    expect(flow.state()).toMatchObject({ step: 'code', phone: '+14155550100', phoneText: '(415) 555-0100', attemptsLeft: 5, busy: null, problem: null, code: '123456' })
    expect(flow.state().expiresAt).toBe(Date.parse(SENT.expiresAt as string))
    expect(flow.state().resendAt).toBe(Date.parse(SENT.resendAt as string))
  })

  it('never keeps the password: it is neither in the state nor in anything retained by the flow', async () => {
    const secret = 'a-very-secret-current-password'
    const x = io()
    const flow = createMobileChangeFlow(x)
    flow.setDraft('4155550100')
    await flow.start(secret)
    expect(JSON.stringify(flow.state())).not.toContain(secret)
    await flow.start(secret)
    expect(JSON.stringify(flow.state())).not.toContain(secret)
  })

  it('an empty number sends nothing and reports the same input problem the server would', async () => {
    const x = io()
    const flow = createMobileChangeFlow(x)
    flow.setDraft('   ')
    expect(await flow.start(null)).toBe(false)
    expect(x.start).not.toHaveBeenCalled()
    expect(flow.state().problem).toMatchObject({ kind: 'number', reason: 'invalid_phone', field: 'phone' })
  })

  it('a second start while the first is in flight sends nothing and the first still completes', async () => {
    const g = gate<CodeSent>()
    const x = io({ start: vi.fn(() => g.promise) })
    const flow = createMobileChangeFlow(x)
    flow.setDraft('4155550100')
    const first = flow.start(null)
    expect(await flow.start(null)).toBe(false)
    expect(await flow.start(null)).toBe(false)
    expect(x.start).toHaveBeenCalledTimes(1)
    expect(flow.state().busy).toBe('start')
    g.ok(SENT)
    expect(await first).toBe(true)
    expect(flow.state().step).toBe('code')
  })

  it('a definite refusal keeps the number draft, clears nothing else it should keep, and offers no automatic repeat', async () => {
    const x = io({ start: vi.fn(async () => { throw refusal(400, 'wrong_password', { field: 'currentPassword', attemptsLeft: 4 }) }) })
    const flow = createMobileChangeFlow(x)
    flow.setDraft('(415) 555-0100')
    expect(await flow.start('wrong-guess-1')).toBe(false)
    expect(flow.state()).toMatchObject({ step: 'number', draft: '(415) 555-0100', busy: null, uncertain: null, problem: { kind: 'password', attemptsLeft: 4 } })
    expect(x.start).toHaveBeenCalledTimes(1)
  })

  it('an uncertain start is reported as uncertain and is never repeated by the flow', async () => {
    const x = io({ start: vi.fn(async () => { throw new TypeError('Failed to fetch') }) })
    const flow = createMobileChangeFlow(x)
    flow.setDraft('4155550100')
    expect(await flow.start(null)).toBe(false)
    expect(flow.state()).toMatchObject({ step: 'number', uncertain: 'start', busy: null, problem: { kind: 'unconfirmed' } })
    expect(x.start).toHaveBeenCalledTimes(1)
  })

  it('a malformed 200 is uncertain, not a code step', async () => {
    const x = io({ start: vi.fn(async () => { throw new Error('Unexpected response.') }) })
    const flow = createMobileChangeFlow(x)
    flow.setDraft('4155550100')
    await flow.start(null)
    expect(flow.state()).toMatchObject({ step: 'number', uncertain: 'start' })
  })

  it('holds sending until the server retryAt, then allows it', async () => {
    let clock = Date.parse('2026-12-08T10:00:00.000Z')
    const x = io({ start: vi.fn(async () => { throw refusal(429, 'rate_limited', { retryAt: '2026-12-08T10:30:00.000Z' }) }) })
    const flow = createMobileChangeFlow(x, { now: () => clock })
    flow.setDraft('4155550100')
    await flow.start(null)
    expect(flow.state()).toMatchObject({ problem: { kind: 'limited' }, retryAt: Date.parse('2026-12-08T10:30:00.000Z') })
    expect(eligibleAt(flow.state())).toBe(Date.parse('2026-12-08T10:30:00.000Z'))
    expect(await flow.start(null)).toBe(false)
    expect(x.start).toHaveBeenCalledTimes(1)
    clock = Date.parse('2026-12-08T10:30:01.000Z')
    await flow.start(null)
    expect(x.start).toHaveBeenCalledTimes(2)
  })
})

describe('verifying the code', () => {
  it('sends the digits and the number the server normalized at Start, once, and finishes on the server answer', async () => {
    const { flow, x } = await atCode()
    expect(await flow.verify()).toBe(true)
    expect(x.verify).toHaveBeenCalledTimes(1)
    expect(x.verify).toHaveBeenCalledWith({ phone: '+14155550100', code: '123456' })
    expect(flow.state().done).toEqual(CHANGED)
    expect(x.readPhone).not.toHaveBeenCalled()
  })

  it('keeps only digits, at most six', () => {
    expect(codeDigits('12 34-56 78')).toBe('123456')
    expect(codeDigits('abc')).toBe('')
    const flow = createMobileChangeFlow(io())
    flow.setCode('999999')
    expect(flow.state().code).toBe('')
  })

  it('an incomplete code sends nothing', async () => {
    const x = io()
    const flow = createMobileChangeFlow(x)
    await typed(flow)
    flow.setCode('12345')
    expect(await flow.verify()).toBe(false)
    expect(x.verify).not.toHaveBeenCalled()
    expect(flow.state().problem).toMatchObject({ kind: 'code', reason: 'code_incomplete' })
  })

  it('a wrong code stays on the code step, clears the digits and keeps the server attemptsLeft', async () => {
    const x = io({ verify: vi.fn(async () => { throw refusal(400, 'code_wrong', { field: 'code', attemptsLeft: 3 }) }) })
    const { flow } = await atCode(x)
    expect(await flow.verify()).toBe(false)
    expect(flow.state()).toMatchObject({ step: 'code', code: '', attemptsLeft: 3, problem: { kind: 'code', attemptsLeft: 3 }, uncertain: null })
    expect(x.readPhone).not.toHaveBeenCalled()
  })

  for (const reason of ['code_expired', 'no_code', 'too_many_attempts'] as const) {
    it(`${reason} returns to number entry with the draft kept and nothing about the old challenge left`, async () => {
      const x = io({ verify: vi.fn(async () => { throw refusal(400, reason) }) })
      const { flow } = await atCode(x)
      await flow.verify()
      expect(flow.state()).toMatchObject({ step: 'number', draft: '(415) 555-0100', code: '', phone: null, expiresAt: null, resendAt: null, problem: { kind: 'code_gone' } })
    })
  }

  it('phone_changed restarts at number entry; reauth_required and code_locked keep their kind', async () => {
    const changed = await atCode(io({ verify: vi.fn(async () => { throw refusal(409, 'phone_changed') }) }))
    await changed.flow.verify()
    expect(changed.flow.state()).toMatchObject({ step: 'number', problem: { kind: 'changed' } })
    const reauth = await atCode(io({ verify: vi.fn(async () => { throw refusal(403, 'reauth_required') }) }))
    await reauth.flow.verify()
    expect(reauth.flow.state()).toMatchObject({ step: 'code', problem: { kind: 'reauth' }, uncertain: null })
    const locked = await atCode(io({ verify: vi.fn(async () => { throw refusal(429, 'code_locked', { retryAt: '2026-12-09T00:00:00.000Z' }) }) }))
    await locked.flow.verify()
    expect(locked.flow.state()).toMatchObject({ problem: { kind: 'locked' }, retryAt: Date.parse('2026-12-09T00:00:00.000Z') })
  })

  it('a second verify while one is in flight sends nothing', async () => {
    const g = gate<Changed>()
    const x = io({ verify: vi.fn(() => g.promise) })
    const { flow } = await atCode(x)
    const first = flow.verify()
    expect(await flow.verify()).toBe(false)
    expect(x.verify).toHaveBeenCalledTimes(1)
    g.ok(CHANGED)
    expect(await first).toBe(true)
  })

  it('there is no way to verify again after a confirmed change, not even with new digits typed', async () => {
    const { flow, x } = await atCode()
    await flow.verify()
    expect(await flow.verify()).toBe(false)
    flow.setCode('654321')
    expect(flow.state().code).toBe('')
    expect(await flow.verify()).toBe(false)
    expect(x.verify).toHaveBeenCalledTimes(1)
  })
})

describe('an uncertain verify is resolved by reading the account, never by guessing', () => {
  const lost = () => { throw new TypeError('Failed to fetch') }
  const flaky = (failures: number) => { let calls = 0; return vi.fn(async () => { calls += 1; if (calls <= failures) return lost(); return CHANGED }) }

  it('when the account already shows the new number, that is success and the code is not sent again', async () => {
    const x = io({ verify: flaky(1), readPhone: vi.fn(async () => '+14155550100') })
    const { flow } = await atCode(x)
    expect(await flow.verify()).toBe(true)
    expect(flow.state()).toMatchObject({ done: { phone: '+14155550100', phoneText: '(415) 555-0100' }, uncertain: null, busy: null })
    expect(x.verify).toHaveBeenCalledTimes(1)
    expect(x.readPhone).toHaveBeenCalledTimes(1)
  })

  it('when the account still shows another number, nothing is claimed, nothing is re-sent, and one explicit retry of the same code is offered', async () => {
    let calls = 0
    const x = io({ verify: vi.fn(async () => { calls += 1; if (calls === 1) return lost(); return CHANGED }), readPhone: vi.fn(async () => '+14155550199') })
    const { flow } = await atCode(x)
    expect(await flow.verify()).toBe(false)
    expect(flow.state()).toMatchObject({ uncertain: 'verify', readback: 'different', done: null, busy: null })
    expect(x.verify).toHaveBeenCalledTimes(1)
    expect(x.start).toHaveBeenCalledTimes(1)
    expect(canRetryVerify(flow.state())).toBe(true)
    expect(await flow.verify()).toBe(false)
    expect(x.verify).toHaveBeenCalledTimes(1)
  })

  it('the single explicit retry sends the same code once and it can succeed', async () => {
    let calls = 0
    const x = io({ verify: vi.fn(async () => { calls += 1; if (calls === 1) return lost(); return CHANGED }), readPhone: vi.fn(async () => '+14155550199') })
    const { flow } = await atCode(x)
    await flow.verify()
    expect(await flow.retryVerify()).toBe(true)
    expect(x.verify).toHaveBeenCalledTimes(2)
    expect(x.verify.mock.calls[1][0]).toEqual({ phone: '+14155550100', code: '123456' })
    expect(flow.state().done).toEqual(CHANGED)
  })

  it('a repeat that answers no_code after a read-back is the confirmation path: it returns to entry, and no second retry is ever offered', async () => {
    let calls = 0
    const x = io({ verify: vi.fn(async () => { calls += 1; if (calls === 1) return lost(); throw refusal(400, 'no_code') }), readPhone: vi.fn(async () => '+14155550199') })
    const { flow } = await atCode(x)
    await flow.verify()
    await flow.retryVerify()
    expect(flow.state()).toMatchObject({ step: 'number', problem: { kind: 'code_gone' } })
    expect(canRetryVerify(flow.state())).toBe(false)
    expect(await flow.retryVerify()).toBe(false)
    expect(x.verify).toHaveBeenCalledTimes(2)
  })

  it('a second uncertain result after the retry offers no further retry', async () => {
    const x = io({ verify: flaky(2), readPhone: vi.fn(async () => '+14155550199') })
    const { flow } = await atCode(x)
    await flow.verify()
    await flow.retryVerify()
    expect(flow.state()).toMatchObject({ uncertain: 'verify', readback: 'different', retryUsed: true })
    expect(canRetryVerify(flow.state())).toBe(false)
    expect(await flow.retryVerify()).toBe(false)
    expect(x.verify).toHaveBeenCalledTimes(2)
  })

  it('an unreadable account offers no retry, and an explicit recheck can confirm success later', async () => {
    let reads = 0
    const x = io({ verify: flaky(1), readPhone: vi.fn(async () => { reads += 1; if (reads === 1) throw new Error('offline'); return '+14155550100' }) })
    const { flow } = await atCode(x)
    await flow.verify()
    expect(flow.state()).toMatchObject({ uncertain: 'verify', readback: 'unreadable' })
    expect(canRetryVerify(flow.state())).toBe(false)
    expect(await flow.retryVerify()).toBe(false)
    expect(await flow.recheck()).toBe(true)
    expect(flow.state().done).toEqual(CHANGED)
    expect(x.verify).toHaveBeenCalledTimes(1)
  })

  it('a read of an account with no number is unreadable, not a confirmation', async () => {
    const x = io({ verify: flaky(1), readPhone: vi.fn(async () => null) })
    const { flow } = await atCode(x)
    await flow.verify()
    expect(flow.state()).toMatchObject({ readback: 'unreadable', done: null })
  })
})

describe('resend stays provisional behind one switch', () => {
  it('by default resend sends nothing and returns to number entry with the draft, so Start (and the password) is required again', async () => {
    const x = io({ resend: vi.fn(async () => SENT) })
    const flow = createMobileChangeFlow(x, { now: () => Date.parse('2026-12-08T11:00:00.000Z') })
    await typed(flow)
    expect(await flow.resend()).toBe(false)
    expect(x.resend).not.toHaveBeenCalled()
    expect(flow.state()).toMatchObject({ step: 'number', draft: '(415) 555-0100', phone: null })
    expect(x.start).toHaveBeenCalledTimes(1)
  })

  it('with the switch on it resends in place to the same number and replaces the code state, only after the server gate opens', async () => {
    let clock = Date.parse('2026-12-08T10:00:00.000Z')
    const x = io({ resend: vi.fn(async () => ({ ...SENT, resendAt: '2026-12-08T10:01:00.000Z' })) })
    const flow = createMobileChangeFlow(x, { inPlaceResend: true, now: () => clock })
    await typed(flow)
    flow.setCode('123456')
    expect(await flow.resend()).toBe(false)
    expect(x.resend).not.toHaveBeenCalled()
    clock = Date.parse('2026-12-08T10:00:31.000Z')
    expect(await flow.resend()).toBe(true)
    expect(x.resend).toHaveBeenCalledWith({ phone: '+14155550100' })
    expect(flow.state()).toMatchObject({ step: 'code', code: '', resendAt: Date.parse('2026-12-08T10:01:00.000Z') })
    expect(x.start).toHaveBeenCalledTimes(1)
  })

  it('the shipped switch is off', async () => {
    const { IN_PLACE_RESEND } = await import('@/lib/mobile-change')
    expect(IN_PLACE_RESEND).toBe(false)
  })
})

describe('late answers never change a view that has been left', () => {
  it('cancel before the start answers: the answer is ignored and the state is the empty initial state', async () => {
    const g = gate<CodeSent>()
    const x = io({ start: vi.fn(() => g.promise) })
    const flow = createMobileChangeFlow(x)
    flow.setDraft('4155550100')
    const pending = flow.start(null)
    flow.cancel()
    g.ok(SENT)
    expect(await pending).toBe(false)
    expect(flow.state()).toEqual(initialMobileChangeState())
  })

  it('a refusal that arrives after cancel changes nothing', async () => {
    const g = gate<CodeSent>()
    const x = io({ start: vi.fn(() => g.promise) })
    const flow = createMobileChangeFlow(x)
    flow.setDraft('4155550100')
    const pending = flow.start(null)
    flow.cancel()
    g.fail(refusal(429, 'rate_limited', { retryAt: '2030-01-01T00:00:00.000Z' }))
    await pending
    expect(flow.state()).toEqual(initialMobileChangeState())
  })

  it('edit number is refused while a verify is in flight, so the answer still lands in the view that sent it', async () => {
    const g = gate<Changed>()
    const x = io({ verify: vi.fn(() => g.promise) })
    const { flow } = await atCode(x)
    const pending = flow.verify()
    flow.editNumber()
    expect(flow.state()).toMatchObject({ busy: 'verify', step: 'code' })
    g.ok(CHANGED)
    expect(await pending).toBe(true)
    expect(flow.state().done).toEqual(CHANGED)
  })

  it('cancel while a verify is in flight resets the view, and the late success changes nothing in it', async () => {
    const g = gate<Changed>()
    const x = io({ verify: vi.fn(() => g.promise) })
    const { flow } = await atCode(x)
    const pending = flow.verify()
    flow.cancel()
    g.ok(CHANGED)
    expect(await pending).toBe(false)
    expect(flow.state()).toEqual(initialMobileChangeState())
  })

  it('a flow that was disposed ignores a late success and a late read-back', async () => {
    const g = gate<Changed>()
    const x = io({ verify: vi.fn(() => g.promise) })
    const { flow } = await atCode(x)
    const listener = vi.fn()
    flow.subscribe(listener)
    const pending = flow.verify()
    flow.dispose()
    g.ok(CHANGED)
    await pending
    expect(flow.state().done).toBeNull()
    const calls = listener.mock.calls.length
    g.ok(CHANGED)
    expect(listener.mock.calls.length).toBe(calls)
  })

  it('a late read-back after cancel does not mark success', async () => {
    const read = gate<string | null>()
    const x = io({ verify: vi.fn(async () => { throw new TypeError('Failed to fetch') }), readPhone: vi.fn(() => read.promise) })
    const { flow } = await atCode(x)
    const pending = flow.verify()
    await Promise.resolve()
    await Promise.resolve()
    flow.cancel()
    read.ok('+14155550100')
    await pending
    expect(flow.state()).toEqual(initialMobileChangeState())
  })
})

describe('state transitions are pure', () => {
  it('editing the draft or the code clears an old problem, except a server hold', () => {
    const base = { ...initialMobileChangeState(), step: 'code' as const }
    const wrong = mobileChangeReducer(base, { type: 'failed', problem: classifyFailure(refusal(400, 'code_wrong', { attemptsLeft: 2 })) })
    expect(mobileChangeReducer(wrong, { type: 'code', value: '1' }).problem).toBeNull()
    const locked = mobileChangeReducer(base, { type: 'failed', problem: classifyFailure(refusal(429, 'code_locked', { retryAt: '2030-01-01T00:00:00.000Z' })) })
    expect(mobileChangeReducer(locked, { type: 'code', value: '1' }).problem?.kind).toBe('locked')
  })

  it('toMs reads server timestamps as strings, dates or numbers and refuses anything else', () => {
    expect(toMs('2026-12-08T10:00:00.000Z')).toBe(Date.parse('2026-12-08T10:00:00.000Z'))
    expect(toMs(new Date('2026-12-08T10:00:00.000Z'))).toBe(Date.parse('2026-12-08T10:00:00.000Z'))
    expect(toMs(1234)).toBe(1234)
    expect(toMs('not a date')).toBeNull()
    expect(toMs(undefined)).toBeNull()
  })
})
