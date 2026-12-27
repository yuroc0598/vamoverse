import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import { ERROR_REASONS, PASSWORD_VERIFY_COPY as C } from '@/lib/format'
import { blankPasswordVerify, createPasswordVerifyFlow, gates, resendLabel, waitSeconds, type PasswordVerifyIo } from '@/lib/password-verify'
import { maskPhone } from '@/lib/phone'

const refused = (reason: string, details: Record<string, unknown> = {}) => new ApiError('refused', 400, 'refused', { reason, ...details })

function setup(io: Partial<PasswordVerifyIo> = {}) {
  const full: PasswordVerifyIo = {
    sendCode: vi.fn(async () => ({ resendAt: new Date(Date.now() + 30_000), expiresAt: new Date(Date.now() + 300_000) })),
    verifyCode: vi.fn(async () => {}),
    setPassword: vi.fn(async () => {}),
    ...io,
  }
  return { flow: createPasswordVerifyFlow(full), io: full }
}

describe('blankPasswordVerify', () => {
  it('opens on the start step with nothing sent and nothing typed', () => {
    expect(blankPasswordVerify()).toEqual({ step: 'start', code: '', password: '', confirm: '', busy: null, problem: null, resendAt: null, retryAt: null, done: false })
  })
})

describe('send', () => {
  it('moves to the code step and arms the resend wait', async () => {
    const { flow, io } = setup()
    expect(await flow.send()).toBe(true)
    expect(io.sendCode).toHaveBeenCalledTimes(1)
    expect(flow.state().step).toBe('code')
    expect(flow.state().resendAt).not.toBeNull()
  })
  it('shows the server reason when sending fails', async () => {
    const { flow } = setup({ sendCode: vi.fn(async () => { throw refused('rate_limited') }) })
    expect(await flow.send()).toBe(false)
    expect(flow.state().step).toBe('start')
    expect(flow.state().problem?.message).toBe(ERROR_REASONS.rate_limited)
  })
  it('blocks a second send while the first is in flight', async () => {
    let release!: () => void
    const gate = new Promise<{ resendAt: Date; expiresAt: Date }>((resolve) => { release = () => resolve({ resendAt: new Date(), expiresAt: new Date() }) })
    const { flow, io } = setup({ sendCode: vi.fn(() => gate) })
    const first = flow.send()
    expect(await flow.send()).toBe(false)
    release()
    expect(await first).toBe(true)
    expect(io.sendCode).toHaveBeenCalledTimes(1)
  })
})

describe('resend', () => {
  it('stays quiet while the wait runs, then sends again', async () => {
    const { flow, io } = setup()
    expect(await flow.send()).toBe(true)
    expect(await flow.resend(Date.now())).toBe(false)
    expect(io.sendCode).toHaveBeenCalledTimes(1)
    expect(await flow.resend(Date.now() + 31_000)).toBe(true)
    expect(io.sendCode).toHaveBeenCalledTimes(2)
  })
})

describe('verify', () => {
  it('needs six digits before it calls', async () => {
    const { flow, io } = setup()
    await flow.send()
    flow.setCode('123')
    expect(await flow.verify()).toBe(false)
    expect(io.verifyCode).not.toHaveBeenCalled()
  })
  it('moves to the new-password step on a right code', async () => {
    const { flow } = setup()
    await flow.send()
    flow.setCode('042731')
    expect(await flow.verify()).toBe(true)
    expect(flow.state().step).toBe('new')
  })
  it('clears a wrong code and says so', async () => {
    const { flow } = setup({ verifyCode: vi.fn(async () => { throw refused('code_wrong') }) })
    await flow.send()
    flow.setCode('000000')
    expect(await flow.verify()).toBe(false)
    expect(flow.state().step).toBe('code')
    expect(flow.state().code).toBe('')
    expect(flow.state().problem).toEqual({ message: ERROR_REASONS.code_wrong, field: 'code' })
  })
  it('keeps an unknown failure on the code step with the fallback', async () => {
    const { flow } = setup({ verifyCode: vi.fn(async () => { throw new Error('down') }) })
    await flow.send()
    flow.setCode('042731')
    expect(await flow.verify()).toBe(false)
    expect(flow.state().problem?.message).toBe(C.fallback)
  })
})

describe('save', () => {
  async function verified(io: Partial<PasswordVerifyIo> = {}) {
    const s = setup(io)
    await s.flow.send()
    s.flow.setCode('042731')
    expect(await s.flow.verify()).toBe(true)
    return s
  }
  it('refuses a short password without calling', async () => {
    const { flow, io } = await verified()
    flow.setPassword('short')
    flow.setConfirm('short')
    expect(await flow.save()).toBe(false)
    expect(io.setPassword).not.toHaveBeenCalled()
    expect(flow.state().problem).toEqual({ message: C.short, field: 'password' })
  })
  it('refuses a mismatch without calling', async () => {
    const { flow, io } = await verified()
    flow.setPassword('long-enough-1')
    flow.setConfirm('long-enough-2')
    expect(await flow.save()).toBe(false)
    expect(io.setPassword).not.toHaveBeenCalled()
    expect(flow.state().problem).toEqual({ message: C.mismatch, field: 'confirm' })
  })
  it('saves a matching password and finishes', async () => {
    const { flow, io } = await verified()
    flow.setPassword('long-enough-1')
    flow.setConfirm('long-enough-1')
    expect(await flow.save()).toBe(true)
    expect(io.setPassword).toHaveBeenCalledWith('long-enough-1')
    expect(flow.state().done).toBe(true)
  })
  it('sends an expired proof back to the start', async () => {
    const { flow } = await verified({ setPassword: vi.fn(async () => { throw refused('proof_expired') }) })
    flow.setPassword('long-enough-1')
    flow.setConfirm('long-enough-1')
    expect(await flow.save()).toBe(false)
    expect(flow.state().step).toBe('start')
    expect(flow.state().problem?.message).toBe(ERROR_REASONS.proof_expired)
  })
  it('does nothing after finishing', async () => {
    const { flow, io } = await verified()
    flow.setPassword('long-enough-1')
    flow.setConfirm('long-enough-1')
    expect(await flow.save()).toBe(true)
    expect(await flow.save()).toBe(false)
    expect(await flow.send()).toBe(false)
    expect(io.setPassword).toHaveBeenCalledTimes(1)
  })
})

describe('back', () => {
  it('walks back one step and clears what was typed there', async () => {
    const { flow } = setup()
    await flow.send()
    flow.setCode('042731')
    await flow.verify()
    flow.setPassword('long-enough-1')
    flow.setConfirm('long-enough-1')
    flow.back()
    expect(flow.state().step).toBe('code')
    expect(flow.state().password).toBe('')
    flow.back()
    expect(flow.state().step).toBe('start')
    expect(flow.state().code).toBe('')
  })
})

describe('gates and labels', () => {
  it('Save stays off while a field is empty', () => {
    const base = { ...blankPasswordVerify(), step: 'new' as const }
    expect(gates(base, Date.now()).save).toBe(true)
    expect(gates({ ...base, password: 'long-enough-1' }, Date.now()).save).toBe(true)
    expect(gates({ ...base, password: 'long-enough-1', confirm: 'long-enough-1' }, Date.now()).save).toBe(false)
  })
  it('Continue needs six digits', () => {
    const base = { ...blankPasswordVerify(), step: 'code' as const }
    expect(gates(base, Date.now()).verify).toBe(true)
    expect(gates({ ...base, code: '042731' }, Date.now()).verify).toBe(false)
  })
  it('counts the resend wait down as m:ss', () => {
    expect(resendLabel(30)).toBe('Resend in 0:30')
    expect(resendLabel(0)).toBe('Resend code')
    const at = Date.now() + 30_000
    expect(waitSeconds({ resendAt: at, retryAt: null }, Date.now())).toBeLessThanOrEqual(30)
    expect(waitSeconds({ resendAt: at, retryAt: null }, at + 1000)).toBe(0)
  })
})

describe('maskPhone', () => {
  it('keeps the area code and last four', () => {
    expect(maskPhone('+14155550103')).toBe('(415) •••-0103')
    expect(maskPhone(null)).toBeNull()
  })
  it('falls back to the raw value when it is not a +1 number', () => {
    expect(maskPhone('+442071234567')).toBe('+442071234567')
  })
})
