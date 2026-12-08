import { describe, expect, it, vi, type Mock } from 'vitest'
import { CommandError } from '@/lib/client/api'
import { classifyFailure, codeDigits, createMobileChangeFlow as createFlow, eligibleAt, initialMobileChangeState, mobileChangeReducer, toMs, type AccountRead, type Changed, type CodeSent, type MobileChangeIo, type MobileChangeOptions } from '@/lib/mobile-change'

const FIXTURE_NOW = Date.parse('2026-12-08T10:00:00.000Z')
const createMobileChangeFlow = (io: MobileChangeIo, options: MobileChangeOptions = {}) => createFlow(io, { now: () => FIXTURE_NOW, ...options })

const SENT: CodeSent = { phone: '+14155550100', phoneText: '(415) 555-0100', expiresAt: '2026-12-08T10:10:00.000Z', resendAt: '2026-12-08T10:00:30.000Z', attemptsLeft: 5 }
const CHANGED: Changed = { phone: '+14155550100', phoneText: '(415) 555-0100' }
const refusal = (status: number, reason: string, details: Record<string, unknown> = {}) => new CommandError('server text', 'bad_request', status, { reason, ...details })
const acct = (phone: string | null): AccountRead => ({ userId: 'usr_1', phone })
const gate = <T,>() => {
  let ok: (value: T) => void = () => undefined
  let fail: (error: unknown) => void = () => undefined
  const promise = new Promise<T>((resolve, reject) => { ok = resolve; fail = reject })
  return { promise, ok, fail }
}
interface Fakes {
  start: Mock<MobileChangeIo['start']>
  verify: Mock<MobileChangeIo['verify']>
  readAccount: Mock<MobileChangeIo['readAccount']>
  resend: Mock<NonNullable<MobileChangeIo['resend']>>
}
const io = (over: Partial<MobileChangeIo> = {}): Fakes => ({
  start: vi.fn(async () => SENT),
  verify: vi.fn(async () => CHANGED),
  readAccount: vi.fn(async () => acct('+14155550199')),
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
    expect(flow.state().resendGates).toEqual({ '+14155550100': Date.parse(SENT.resendAt as string) })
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
    expect(flow.state()).toMatchObject({ problem: { kind: 'limited' }, holdAt: Date.parse('2026-12-08T10:30:00.000Z') })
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
    expect(x.readAccount).not.toHaveBeenCalled()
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
    expect(x.readAccount).not.toHaveBeenCalled()
  })

  for (const reason of ['code_expired', 'no_code', 'too_many_attempts'] as const) {
    it(`${reason} returns to number entry with the draft kept and nothing about the old challenge left`, async () => {
      const x = io({ verify: vi.fn(async () => { throw refusal(400, reason) }) })
      const { flow } = await atCode(x)
      await flow.verify()
      expect(flow.state()).toMatchObject({ step: 'number', draft: '(415) 555-0100', code: '', phone: null, expiresAt: null, problem: { kind: 'code_gone' } })
    })
  }

  it('phone_changed restarts at number entry; reauth_required and code_locked keep their kind', async () => {
    const changed = await atCode(io({ verify: vi.fn(async () => { throw refusal(409, 'phone_changed') }) }))
    await changed.flow.verify()
    expect(changed.flow.state()).toMatchObject({ step: 'number', problem: { kind: 'changed' } })
    const reauth = await atCode(io({ verify: vi.fn(async () => { throw refusal(403, 'reauth_required') }) }))
    await reauth.flow.verify()
    expect(reauth.flow.state()).toMatchObject({ step: 'number', code: '', phone: null, problem: { kind: 'reauth' }, uncertain: null })
    const locked = await atCode(io({ verify: vi.fn(async () => { throw refusal(429, 'code_locked', { retryAt: '2026-12-09T00:00:00.000Z' }) }) }))
    await locked.flow.verify()
    expect(locked.flow.state()).toMatchObject({ problem: { kind: 'locked' }, lockAt: Date.parse('2026-12-09T00:00:00.000Z') })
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
    const x = io({ verify: flaky(1), readAccount: vi.fn(async () => acct('+14155550100')) })
    const { flow } = await atCode(x)
    expect(await flow.verify()).toBe(true)
    expect(flow.state()).toMatchObject({ done: { phone: '+14155550100', phoneText: '(415) 555-0100' }, uncertain: null, busy: null })
    expect(x.verify).toHaveBeenCalledTimes(1)
    expect(x.readAccount).toHaveBeenCalledTimes(1)
  })

  it('when the account still shows another number, nothing is claimed and nothing is re-sent or replayed', async () => {
    let calls = 0
    const x = io({ verify: vi.fn(async () => { calls += 1; if (calls === 1) return lost(); return CHANGED }), readAccount: vi.fn(async () => acct('+14155550199')) })
    const { flow } = await atCode(x)
    expect(await flow.verify()).toBe(false)
    expect(flow.state()).toMatchObject({ uncertain: 'verify', readback: 'different', done: null, busy: null })
    expect(x.verify).toHaveBeenCalledTimes(1)
    expect(x.start).toHaveBeenCalledTimes(1)
    expect(await flow.verify()).toBe(false)
    expect(x.verify).toHaveBeenCalledTimes(1)
  })

  it('an unreadable account claims nothing, and an explicit recheck can confirm success later', async () => {
    let reads = 0
    const x = io({ verify: flaky(1), readAccount: vi.fn(async () => { reads += 1; if (reads === 1) throw new Error('offline'); return acct('+14155550100') }) })
    const { flow } = await atCode(x)
    await flow.verify()
    expect(flow.state()).toMatchObject({ uncertain: 'verify', readback: 'unreadable' })
    expect(await flow.recheck()).toBe(true)
    expect(flow.state().done).toEqual(CHANGED)
    expect(x.verify).toHaveBeenCalledTimes(1)
  })

  it('a read of an account with no number is unreadable, not a confirmation', async () => {
    const x = io({ verify: flaky(1), readAccount: vi.fn(async () => acct(null)) })
    const { flow } = await atCode(x)
    await flow.verify()
    expect(flow.state()).toMatchObject({ readback: 'unreadable', done: null })
  })
})

describe('resend is in place behind one switch', () => {
  it('with the switch off resend sends nothing and returns to number entry with the draft, so Start (and the password) is required again', async () => {
    const x = io({ resend: vi.fn(async () => SENT) })
    const flow = createMobileChangeFlow(x, { now: () => Date.parse('2026-12-08T11:00:00.000Z'), inPlaceResend: false })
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
    expect(flow.state()).toMatchObject({ step: 'code', code: '', resendGates: { '+14155550100': Date.parse('2026-12-08T10:01:00.000Z') } })
    expect(x.start).toHaveBeenCalledTimes(1)
  })

  it('the shipped switch is on: Resend stays on the same live challenge', async () => {
    const { IN_PLACE_RESEND } = await import('@/lib/mobile-change')
    expect(IN_PLACE_RESEND).toBe(true)
    const x = io({ resend: vi.fn(async () => SENT) })
    const flow = createMobileChangeFlow(x, { now: () => Date.parse('2026-12-08T10:00:31.000Z') })
    await typed(flow)
    expect(await flow.resend()).toBe(true)
    expect(x.resend).toHaveBeenCalledTimes(1)
    expect(flow.state().step).toBe('code')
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
    const read = gate<AccountRead | null>()
    const x = io({ verify: vi.fn(async () => { throw new TypeError('Failed to fetch') }), readAccount: vi.fn(() => read.promise) })
    const { flow } = await atCode(x)
    const pending = flow.verify()
    await Promise.resolve()
    await Promise.resolve()
    flow.cancel()
    read.ok(acct('+14155550100'))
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

describe('readback proves a real change: right number, different from the original, same account', () => {
  const lost = () => { throw new TypeError('Failed to fetch') }
  const run = async (read: () => Promise<AccountRead | null>, options: Parameters<typeof createMobileChangeFlow>[1], to = '(415) 555-0100') => {
    const x = io({ verify: vi.fn(async () => lost()), readAccount: vi.fn(read) })
    const flow = createMobileChangeFlow(x, options)
    flow.setDraft(to)
    await flow.start(null)
    flow.setCode('123456')
    await flow.verify()
    return { flow, x }
  }

  it('a neutral same-number Start followed by an unknown Verify is never reported as a success', async () => {
    const { flow, x } = await run(async () => acct('+14155550100'), { originalPhone: '+14155550100', accountId: 'usr_1' })
    expect(flow.state().done).toBeNull()
    expect(flow.state()).toMatchObject({ uncertain: 'verify', readback: 'unreadable' })
    expect(x.verify).toHaveBeenCalledTimes(1)
  })

  it('a different number than the original that the account now shows is a success', async () => {
    const { flow } = await run(async () => acct('+14155550100'), { originalPhone: '+14155550199', accountId: 'usr_1' })
    expect(flow.state().done).toEqual({ phone: '+14155550100', phoneText: '(415) 555-0100' })
  })

  it('a read of another account never proves anything, even when its number matches', async () => {
    const { flow } = await run(async () => ({ userId: 'usr_2', phone: '+14155550100' }), { originalPhone: '+14155550199', accountId: 'usr_1' })
    expect(flow.state().done).toBeNull()
    expect(flow.state()).toMatchObject({ uncertain: 'verify', readback: 'unreadable' })
  })

  it('a signed-out read proves nothing', async () => {
    const { flow } = await run(async () => null, { originalPhone: '+14155550199', accountId: 'usr_1' })
    expect(flow.state()).toMatchObject({ done: null, readback: 'unreadable' })
  })

  it('an account that still shows the original number, with a different number intended, reads back as different', async () => {
    const { flow } = await run(async () => acct('+14155550199'), { originalPhone: '+14155550199', accountId: 'usr_1' })
    expect(flow.state()).toMatchObject({ uncertain: 'verify', readback: 'different' })
  })
})

describe('holds gate only what they cover', () => {
  const T0 = Date.parse('2026-12-08T10:00:00.000Z')
  const SENT_AT = (resendAt: string): CodeSent => ({ ...SENT, resendAt, expiresAt: '2026-12-08T10:10:00.000Z' })

  it('the resend cooldown after a send does not block Verify', async () => {
    const x = io()
    const flow = createMobileChangeFlow(x, { now: () => T0 })
    await typed(flow)
    flow.setCode('123456')
    expect(flow.state().resendGates['+14155550100']).toBeGreaterThan(T0)
    expect(await flow.verify()).toBe(true)
    expect(x.verify).toHaveBeenCalledTimes(1)
  })

  it('the resend cooldown gates a send to the same number only: a different number is sent at once', async () => {
    const x = io({ start: vi.fn(async (input: { phone: string }) => ({ ...SENT_AT('2026-12-08T10:00:30.000Z'), phone: input.phone, phoneText: input.phone })) })
    const flow = createMobileChangeFlow(x, { now: () => T0 })
    flow.setDraft('(415) 555-0100')
    await flow.start(null)
    flow.editNumber()
    flow.setDraft('(415) 555-0100')
    expect(await flow.start(null)).toBe(false)
    expect(x.start).toHaveBeenCalledTimes(1)
    flow.setDraft('(415) 555-0123')
    expect(await flow.start(null)).toBe(true)
    expect(x.start).toHaveBeenCalledTimes(2)
    expect(x.start.mock.calls[1][0]).toEqual({ phone: '+14155550123' })
  })

  it('a refusal for sending too soon (a 429 with resendAt) also gates only that number', async () => {
    const x = io({ start: vi.fn(async () => { throw refusal(429, 'resend_too_soon', { resendAt: '2026-12-08T10:00:30.000Z' }) }) })
    const flow = createMobileChangeFlow(x, { now: () => T0 })
    flow.setDraft('(415) 555-0100')
    await flow.start(null)
    expect(flow.state()).toMatchObject({ resendGates: { '+14155550100': Date.parse('2026-12-08T10:00:30.000Z') } })
    expect(await flow.start(null)).toBe(false)
    flow.setDraft('(415) 555-0123')
    await flow.start(null)
    expect(x.start).toHaveBeenCalledTimes(2)
  })

  it('a rate limit or unavailable answer (retryAt) holds sends to every number, but never a valid Verify', async () => {
    const clock = T0
    const x = io({ start: vi.fn(async () => SENT_AT('2026-12-08T09:59:00.000Z')) })
    const flow = createMobileChangeFlow(x, { now: () => clock, inPlaceResend: true })
    ;(x as unknown as { resend: unknown }).resend = vi.fn(async () => { throw refusal(429, 'rate_limited', { retryAt: '2026-12-08T10:05:00.000Z' }) })
    await typed(flow)
    flow.setCode('123456')
    await flow.resend()
    expect(flow.state().holdAt).toBe(Date.parse('2026-12-08T10:05:00.000Z'))
    expect(await flow.resend()).toBe(false)
    expect(await flow.verify()).toBe(true)
    expect(x.verify).toHaveBeenCalledTimes(1)
  })

  it('a rate limit holds a start to another number until the server time, then allows it', async () => {
    let clock = T0
    const x = io({ start: vi.fn(async () => { throw refusal(503, 'auth_unavailable', { retryAt: '2026-12-08T10:05:00.000Z' }) }) })
    const flow = createMobileChangeFlow(x, { now: () => clock })
    flow.setDraft('(415) 555-0100')
    await flow.start(null)
    flow.setDraft('(415) 555-0123')
    expect(await flow.start(null)).toBe(false)
    clock = Date.parse('2026-12-08T10:05:00.000Z')
    await flow.start(null)
    expect(x.start).toHaveBeenCalledTimes(2)
  })

  it('a code lock holds Verify, Resend and every send until the server time', async () => {
    const clock = T0
    const x = io({ verify: vi.fn(async () => { throw refusal(429, 'code_locked', { retryAt: '2026-12-08T10:08:00.000Z' }) }) })
    const flow = createMobileChangeFlow(x, { now: () => clock })
    await typed(flow)
    flow.setCode('123456')
    await flow.verify()
    expect(flow.state().lockAt).toBe(Date.parse('2026-12-08T10:08:00.000Z'))
    flow.setCode('123456')
    expect(await flow.verify()).toBe(false)
    expect(await flow.resend()).toBe(false)
    expect(x.verify).toHaveBeenCalledTimes(1)
    flow.editNumber()
    flow.setDraft('(415) 555-0123')
    expect(await flow.start(null)).toBe(false)
    expect(x.start).toHaveBeenCalledTimes(1)
  })

  it('holds survive editing the number and leaving by an expired code', async () => {
    const x = io({ start: vi.fn(async () => { throw refusal(429, 'rate_limited', { retryAt: '2026-12-08T10:05:00.000Z' }) }) })
    const flow = createMobileChangeFlow(x, { now: () => T0 })
    flow.setDraft('(415) 555-0100')
    await flow.start(null)
    flow.editNumber()
    expect(flow.state().holdAt).toBe(Date.parse('2026-12-08T10:05:00.000Z'))
  })
})

describe('the code’s own expiry stops Verify and Resend and returns to an eligible Start', () => {
  const T0 = Date.parse('2026-12-08T10:00:00.000Z')
  const EXPIRES = Date.parse('2026-12-08T10:10:00.000Z')

  it('before expiry Verify is sent; at the server expiresAt nothing is sent and the flow returns to number entry with Code expired', async () => {
    let clock = T0
    const x = io()
    const flow = createMobileChangeFlow(x, { now: () => clock })
    await typed(flow)
    flow.setCode('123456')
    clock = EXPIRES
    expect(await flow.verify()).toBe(false)
    expect(x.verify).not.toHaveBeenCalled()
    expect(flow.state()).toMatchObject({ step: 'number', phone: null, expiresAt: null, draft: '(415) 555-0100', problem: { kind: 'code_gone', reason: 'code_expired' } })
  })

  it('Resend after expiry returns to number entry instead of resending, and sends nothing', async () => {
    let clock = T0
    const x = io({ resend: vi.fn(async () => SENT) })
    const flow = createMobileChangeFlow(x, { now: () => clock, inPlaceResend: true })
    await typed(flow)
    clock = EXPIRES + 1
    expect(await flow.resend()).toBe(false)
    expect(x.resend).not.toHaveBeenCalled()
    expect(flow.state().step).toBe('number')
  })

  it('a lock or hold that ends after the code expired does not bring Verify or Resend back', async () => {
    let clock = T0
    const x = io({ verify: vi.fn(async () => { throw refusal(429, 'code_locked', { retryAt: '2026-12-08T10:12:00.000Z' }) }) })
    const flow = createMobileChangeFlow(x, { now: () => clock })
    await typed(flow)
    flow.setCode('123456')
    await flow.verify()
    clock = Date.parse('2026-12-08T10:12:01.000Z')
    expect(await flow.verify()).toBe(false)
    expect(await flow.resend()).toBe(false)
    expect(x.verify).toHaveBeenCalledTimes(1)
    expect(flow.state()).toMatchObject({ step: 'number', problem: { kind: 'code_gone' } })
  })

  it('expire is a no-op before the time, while busy, after a confirmed change, and on the number step', async () => {
    let clock = T0
    const g = gate<Changed>()
    const x = io({ verify: vi.fn(() => g.promise) })
    const flow = createMobileChangeFlow(x, { now: () => clock })
    expect(flow.expire()).toBe(false)
    await typed(flow)
    expect(flow.expire()).toBe(false)
    flow.setCode('123456')
    const pending = flow.verify()
    clock = EXPIRES + 5
    expect(flow.expire()).toBe(false)
    g.ok(CHANGED)
    await pending
    expect(flow.expire()).toBe(false)
    expect(flow.state().done).toEqual(CHANGED)
  })

  it('expire keeps the holds and a later Start to the same number is still gated by the resend cooldown', async () => {
    let clock = T0
    const x = io({ start: vi.fn(async () => ({ ...SENT, resendAt: '2026-12-08T10:10:20.000Z' })) })
    const flow = createMobileChangeFlow(x, { now: () => clock })
    await typed(flow)
    clock = EXPIRES
    expect(flow.expire()).toBe(true)
    expect(flow.state()).toMatchObject({ resendGates: { '+14155550100': Date.parse('2026-12-08T10:10:20.000Z') } })
    expect(await flow.start(null)).toBe(false)
    clock = Date.parse('2026-12-08T10:10:20.000Z')
    expect(await flow.start(null)).toBe(true)
  })
})

describe('re-authentication follows the account type', () => {
  it('a password account restarts at number entry for the current password, with no sign-in prompt', async () => {
    const x = io({ verify: vi.fn(async () => { throw refusal(403, 'reauth_required') }) })
    const flow = createMobileChangeFlow(x, { hasPassword: true })
    await typed(flow)
    flow.setCode('123456')
    await flow.verify()
    expect(flow.state()).toMatchObject({ step: 'number', draft: '(415) 555-0100', code: '', phone: null, problem: { kind: 'restart', field: 'currentPassword' } })
  })

  it('a passwordless account keeps the sign-in-again state', async () => {
    const x = io({ start: vi.fn(async () => { throw refusal(403, 'reauth_required') }) })
    const flow = createMobileChangeFlow(x, { hasPassword: false })
    flow.setDraft('4155550100')
    await flow.start(null)
    expect(flow.state().problem).toMatchObject({ kind: 'reauth' })
    expect(classifyFailure(refusal(403, 'reauth_required'), true)).toMatchObject({ kind: 'restart' })
    expect(classifyFailure(refusal(403, 'reauth_required'), false)).toMatchObject({ kind: 'reauth' })
  })
})

describe('direct Verify success is checked against the pending number, the original and the account', () => {
  const GOOD = { ...CHANGED, userId: 'usr_1', actorPhone: '+14155550100' }
  const run = async (verified: Partial<Changed>, options: { originalPhone?: string | null; read?: string | null } = {}) => {
    const x = io({ verify: vi.fn(async () => ({ ...GOOD, ...verified })), readAccount: vi.fn(async () => acct(options.read ?? null)) })
    const flow = createMobileChangeFlow(x, { accountId: 'usr_1', originalPhone: options.originalPhone ?? '+14155550199' })
    await typed(flow)
    flow.setCode('123456')
    return { ok: await flow.verify(), flow, x }
  }

  it('the pending number, this account, and an actor on that number is the success, with no extra read', async () => {
    const { ok, x } = await run({})
    expect(ok).toBe(true)
    expect(x.readAccount).not.toHaveBeenCalled()
  })
  it('a 200 for a different number than the pending one is not a success: the account is read instead', async () => {
    const { ok, flow, x } = await run({ phone: '+14155550123', actorPhone: '+14155550123' }, { read: '+14155550199' })
    expect(ok).toBe(false)
    expect(flow.state().done).toBeNull()
    expect(x.readAccount).toHaveBeenCalledTimes(1)
    expect(flow.state()).toMatchObject({ uncertain: 'verify', readback: 'different' })
  })
  it('a 200 that equals the original number is not a change: the account is read instead', async () => {
    const { ok, flow, x } = await run({}, { originalPhone: '+14155550100', read: '+14155550100' })
    expect(ok).toBe(false)
    expect(flow.state()).toMatchObject({ done: null, uncertain: 'verify', readback: 'unreadable' })
    expect(x.readAccount).toHaveBeenCalledTimes(1)
  })
  it('a 200 whose actor is another account, or has no id, is not a success', async () => {
    for (const userId of ['usr_2', null, undefined]) {
      const { ok, flow, x } = await run({ userId })
      expect(ok, String(userId)).toBe(false)
      expect(flow.state().done).toBeNull()
      expect(x.readAccount).toHaveBeenCalledTimes(1)
    }
  })
  it('a 200 whose actor number differs from the pending number, or is missing, is not a success', async () => {
    for (const actorPhone of ['+14155550123', null, undefined]) {
      const { ok, flow } = await run({ actorPhone })
      expect(ok, String(actorPhone)).toBe(false)
      expect(flow.state().done).toBeNull()
    }
  })
  it('when the read then proves the change on this session, that is the success', async () => {
    const { ok, flow } = await run({ userId: null }, { read: '+14155550100' })
    expect(ok).toBe(true)
    expect(flow.state().done).toEqual({ phone: '+14155550100', phoneText: '(415) 555-0100' })
  })
})

describe('expiry never clears an unresolved verify', () => {
  const T0 = Date.parse('2026-12-08T10:00:00.000Z')
  it('after an unknown Verify the code stays on the verify step past expiresAt: expire is refused and Check Profile is still the only way forward', async () => {
    let clock = T0
    const x = io({ verify: vi.fn(async () => { throw new TypeError('Failed to fetch') }), readAccount: vi.fn(async () => acct('+14155550199')) })
    const flow = createMobileChangeFlow(x, { now: () => clock, originalPhone: '+14155550199' })
    await typed(flow)
    flow.setCode('123456')
    await flow.verify()
    expect(flow.state()).toMatchObject({ uncertain: 'verify', readback: 'different' })
    clock = Date.parse('2026-12-08T10:20:00.000Z')
    expect(flow.expire()).toBe(false)
    expect(flow.state()).toMatchObject({ step: 'code', uncertain: 'verify', problem: { kind: 'unconfirmed' } })
    expect(await flow.verify()).toBe(false)
    expect(await flow.resend()).toBe(false)
    expect(x.verify).toHaveBeenCalledTimes(1)
  })
  it('a recheck after expiry can still confirm the change', async () => {
    let clock = T0
    let reads = 0
    const x = io({ verify: vi.fn(async () => { throw new TypeError('Failed to fetch') }), readAccount: vi.fn(async () => { reads += 1; return acct(reads === 1 ? '+14155550199' : '+14155550100') }) })
    const flow = createMobileChangeFlow(x, { now: () => clock, originalPhone: '+14155550199' })
    await typed(flow)
    flow.setCode('123456')
    await flow.verify()
    clock = Date.parse('2026-12-08T10:20:00.000Z')
    expect(await flow.recheck()).toBe(true)
    expect(flow.state().done).toEqual({ phone: '+14155550100', phoneText: '(415) 555-0100' })
  })
  it('expire is allowed again once the unknown result is resolved by leaving the step', async () => {
    let clock = T0
    const flow = createMobileChangeFlow(io(), { now: () => clock })
    await typed(flow)
    clock = Date.parse('2026-12-08T10:20:00.000Z')
    expect(flow.expire()).toBe(true)
  })
})

describe('in-place resend, once switched on, stays on the live challenge', () => {
  const T0 = Date.parse('2026-12-08T10:00:00.000Z')
  it('acknowledges a confirmed resend, replaces the code state and the timers, and never claims delivery', async () => {
    let clock = T0
    const x = io({ resend: vi.fn(async () => ({ ...SENT, expiresAt: '2026-12-08T10:25:00.000Z', resendAt: '2026-12-08T10:15:30.000Z' })) })
    const flow = createMobileChangeFlow(x, { now: () => clock, inPlaceResend: true })
    await typed(flow)
    flow.setCode('123456')
    clock = Date.parse('2026-12-08T10:00:31.000Z')
    expect(await flow.resend()).toBe(true)
    expect(flow.state()).toMatchObject({ step: 'code', code: '', acknowledged: true, expiresAt: Date.parse('2026-12-08T10:25:00.000Z'), resendGates: { '+14155550100': Date.parse('2026-12-08T10:15:30.000Z') }, problem: null })
    flow.setCode('1')
    expect(flow.state().acknowledged).toBe(true)
    flow.setCode('123456')
    await flow.verify()
    expect(flow.state().acknowledged).toBe(false)
  })
  it('a plain Start is not an acknowledged resend', async () => {
    const { flow } = await atCode()
    expect(flow.state().acknowledged).toBe(false)
  })
  it('an ambiguous resend goes back to number entry and explicit Start; it is never left on the code step', async () => {
    let clock = T0
    const x = io({ resend: vi.fn(async () => { throw new TypeError('Failed to fetch') }) })
    const flow = createMobileChangeFlow(x, { now: () => clock, inPlaceResend: true })
    await typed(flow)
    clock = Date.parse('2026-12-08T10:00:31.000Z')
    expect(await flow.resend()).toBe(false)
    expect(flow.state()).toMatchObject({ step: 'number', code: '', phone: null, uncertain: 'start', draft: '(415) 555-0100', problem: { kind: 'unconfirmed' } })
    expect(x.resend).toHaveBeenCalledTimes(1)
  })
  it('a resend that is too soon gates the number it was sent for, not the mutable draft', async () => {
    let clock = T0
    const x = io({ resend: vi.fn(async () => { throw refusal(429, 'resend_too_soon', { resendAt: '2026-12-08T10:01:00.000Z' }) }) })
    const flow = createMobileChangeFlow(x, { now: () => clock, inPlaceResend: true })
    await typed(flow)
    clock = Date.parse('2026-12-08T10:00:31.000Z')
    await flow.resend()
    expect(flow.state()).toMatchObject({ resendGates: { '+14155550100': Date.parse('2026-12-08T10:01:00.000Z') } })
    flow.editNumber()
    flow.setDraft('(415) 555-0123')
    expect(await flow.start(null)).toBe(true)
  })
})

describe('a code lock from Start or Resend keeps the whole flow locked until the server time', () => {
  const T0 = Date.parse('2026-12-08T10:00:00.000Z')
  const RETRY = '2026-12-08T10:30:00.000Z'
  const lock = () => refusal(429, 'code_locked', { retryAt: RETRY })

  it('from Start: every send, to the same or another number, is refused until retryAt, then Start works again with no automatic send', async () => {
    let clock = T0
    let starts = 0
    const x = io({ start: vi.fn(async () => { starts += 1; if (starts === 1) throw lock(); return SENT }) })
    const flow = createMobileChangeFlow(x, { now: () => clock })
    flow.setDraft('(415) 555-0100')
    await flow.start(null)
    expect(flow.state()).toMatchObject({ step: 'number', problem: { kind: 'locked', retryAt: Date.parse(RETRY) }, lockAt: Date.parse(RETRY) })
    for (const at of ['10:00:01', '10:15:00', '10:29:59']) {
      clock = Date.parse(`2026-12-08T${at}.000Z`)
      expect(await flow.start(null), at).toBe(false)
      flow.setDraft('(415) 555-0123')
      expect(await flow.start(null), at).toBe(false)
      flow.setDraft('(415) 555-0100')
    }
    expect(x.start).toHaveBeenCalledTimes(1)
    clock = Date.parse(RETRY)
    expect(await flow.start(null)).toBe(true)
    expect(x.start).toHaveBeenCalledTimes(2)
    expect(x.verify).not.toHaveBeenCalled()
  })

  it('from Resend: Verify, Resend and every send stay refused until retryAt, then Verify is eligible again while the code is live', async () => {
    let clock = T0
    const x = io({ resend: vi.fn(async () => { throw lock() }), start: vi.fn(async () => ({ ...SENT, expiresAt: '2026-12-08T10:45:00.000Z', resendAt: '2026-12-08T10:00:30.000Z' })) })
    const flow = createMobileChangeFlow(x, { now: () => clock, inPlaceResend: true })
    await typed(flow)
    flow.setCode('123456')
    clock = Date.parse('2026-12-08T10:00:31.000Z')
    await flow.resend()
    expect(flow.state()).toMatchObject({ step: 'code', lockAt: Date.parse(RETRY), problem: { kind: 'locked' } })
    for (const at of ['10:00:32', '10:20:00', '10:29:59']) {
      clock = Date.parse(`2026-12-08T${at}.000Z`)
      flow.setCode('123456')
      expect(await flow.verify(), at).toBe(false)
      expect(await flow.resend(), at).toBe(false)
    }
    expect(x.verify).not.toHaveBeenCalled()
    expect(x.resend).toHaveBeenCalledTimes(1)
    clock = Date.parse(RETRY)
    flow.setCode('123456')
    expect(await flow.verify()).toBe(true)
    expect(x.verify).toHaveBeenCalledTimes(1)
  })

  it('a code lock without a server time holds nothing and invents no deadline', async () => {
    const x = io({ start: vi.fn(async () => { throw refusal(429, 'code_locked') }) })
    const flow = createMobileChangeFlow(x, { now: () => T0 })
    flow.setDraft('(415) 555-0100')
    await flow.start(null)
    expect(flow.state()).toMatchObject({ problem: { kind: 'locked', retryAt: null }, lockAt: null })
    await flow.start(null)
    expect(x.start).toHaveBeenCalledTimes(2)
  })
})

describe('a code lock is recognized from every command', () => {
  const T0 = Date.parse('2026-12-08T10:00:00.000Z')
  const lock = () => refusal(429, 'code_locked', { retryAt: '2026-12-08T10:30:00.000Z' })
  it('from Start: it holds Start, and after a later send it holds Verify and Resend too', async () => {
    const x = io({ start: vi.fn(async () => { throw lock() }) })
    const flow = createMobileChangeFlow(x, { now: () => T0 })
    flow.setDraft('(415) 555-0100')
    await flow.start(null)
    expect(flow.state()).toMatchObject({ problem: { kind: 'locked' }, lockAt: Date.parse('2026-12-08T10:30:00.000Z') })
    expect(await flow.start(null)).toBe(false)
    expect(x.start).toHaveBeenCalledTimes(1)
  })
  it('from Resend: it holds Verify, Resend and every send', async () => {
    let clock = T0
    const x = io({ resend: vi.fn(async () => { throw lock() }) })
    const flow = createMobileChangeFlow(x, { now: () => clock, inPlaceResend: true })
    await typed(flow)
    flow.setCode('123456')
    clock = Date.parse('2026-12-08T10:00:31.000Z')
    await flow.resend()
    expect(flow.state().lockAt).toBe(Date.parse('2026-12-08T10:30:00.000Z'))
    flow.setCode('123456')
    expect(await flow.verify()).toBe(false)
    expect(await flow.resend()).toBe(false)
    expect(x.verify).not.toHaveBeenCalled()
  })
})

describe('cooldowns are kept for each number', () => {
  const T0 = Date.parse('2026-12-08T10:00:00.000Z')
  it('A then B then A: B’s send does not erase A’s active cooldown', async () => {
    let clock = T0
    const x = io({ start: vi.fn(async (input: { phone: string }) => ({ ...SENT, phone: input.phone, phoneText: input.phone, resendAt: input.phone === '+14155550100' ? '2026-12-08T10:00:30.000Z' : '2026-12-08T10:00:45.000Z' })) })
    const flow = createMobileChangeFlow(x, { now: () => clock })
    flow.setDraft('(415) 555-0100')
    await flow.start(null)
    flow.editNumber()
    flow.setDraft('(415) 555-0123')
    expect(await flow.start(null)).toBe(true)
    flow.editNumber()
    expect(flow.state().resendGates).toEqual({ '+14155550100': Date.parse('2026-12-08T10:00:30.000Z'), '+14155550123': Date.parse('2026-12-08T10:00:45.000Z') })
    flow.setDraft('(415) 555-0100')
    clock = Date.parse('2026-12-08T10:00:20.000Z')
    expect(await flow.start(null)).toBe(false)
    expect(x.start).toHaveBeenCalledTimes(2)
    clock = Date.parse('2026-12-08T10:00:30.000Z')
    expect(await flow.start(null)).toBe(true)
    expect(x.start).toHaveBeenCalledTimes(3)
  })
  it('Resend on the code step is gated by the cooldown of the number it was sent to', async () => {
    let clock = T0
    const x = io({ resend: vi.fn(async () => SENT) })
    const flow = createMobileChangeFlow(x, { now: () => clock, inPlaceResend: true })
    await typed(flow)
    clock = Date.parse('2026-12-08T10:00:29.000Z')
    expect(await flow.resend()).toBe(false)
    clock = Date.parse('2026-12-08T10:00:30.000Z')
    expect(await flow.resend()).toBe(true)
  })
})
