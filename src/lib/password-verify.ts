import { ApiError } from '@/lib/api'
import { reasonOf } from '@/lib/auth-flow'
import { ERROR_REASONS, PASSWORD_VERIFY_COPY as C } from '@/lib/format'

export type PasswordStep = 'start' | 'code' | 'new'
export type PasswordBusy = 'send' | 'verify' | 'save' | null
export type PasswordField = 'code' | 'password' | 'confirm' | null

export interface PasswordProblem {
  message: string
  field: PasswordField
}

export interface PasswordVerifyState {
  step: PasswordStep
  code: string
  password: string
  confirm: string
  busy: PasswordBusy
  problem: PasswordProblem | null
  resendAt: number | null
  retryAt: number | null
  done: boolean
}

export interface CodeWindow {
  resendAt: string | Date
  expiresAt: string | Date
}

export interface PasswordVerifyIo {
  sendCode: () => Promise<CodeWindow>
  verifyCode: (code: string) => Promise<void>
  setPassword: (password: string) => Promise<void>
}

export function blankPasswordVerify(): PasswordVerifyState {
  return { step: 'start', code: '', password: '', confirm: '', busy: null, problem: null, resendAt: null, retryAt: null, done: false }
}

const toMs = (value: unknown): number | null => {
  const at = typeof value === 'string' || value instanceof Date ? new Date(value).getTime() : NaN
  return Number.isFinite(at) ? at : null
}

export function secondsLeft(at: number | null, now: number): number {
  return at === null ? 0 : Math.max(0, Math.ceil((at - now) / 1000))
}

export function resendLabel(seconds: number): string {
  return seconds > 0 ? C.resendIn.replace('{time}', `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`) : C.resend
}

export function waitSeconds(state: Pick<PasswordVerifyState, 'resendAt' | 'retryAt'>, now: number): number {
  return Math.max(secondsLeft(state.resendAt, now), secondsLeft(state.retryAt, now))
}

export function gates(state: PasswordVerifyState, now: number): { send: boolean; verify: boolean; resend: boolean; save: boolean } {
  const busy = state.busy !== null
  const waiting = waitSeconds(state, now) > 0
  return {
    send: busy || state.done,
    verify: busy || state.done || state.code.length !== 6,
    resend: busy || state.done || waiting,
    save: busy || state.done || !state.password || !state.confirm,
  }
}

const problemOf = (error: unknown, fallbackField: PasswordField): { message: string; field: PasswordField; resendAt: number | null; retryAt: number | null } => {
  const reason = reasonOf(error)
  const details = error instanceof ApiError ? (error.details ?? {}) : {}
  const resendAt = toMs(details.resendAt)
  const retryAt = toMs(details.retryAt)
  if (reason && ERROR_REASONS[reason]) return { message: ERROR_REASONS[reason], field: reason === 'code_wrong' ? 'code' : fallbackField, resendAt, retryAt }
  return { message: C.fallback, field: fallbackField, resendAt, retryAt }
}

export interface PasswordVerifyFlow {
  state: () => PasswordVerifyState
  subscribe: (listener: () => void) => () => void
  setCode: (value: string) => void
  setPassword: (value: string) => void
  setConfirm: (value: string) => void
  back: () => void
  send: () => Promise<boolean>
  resend: (now: number) => Promise<boolean>
  verify: () => Promise<boolean>
  save: () => Promise<boolean>
  cancel: () => void
}

export function createPasswordVerifyFlow(io: PasswordVerifyIo): PasswordVerifyFlow {
  let current = blankPasswordVerify()
  let epoch = 0
  const listeners = new Set<() => void>()
  const set = (next: Partial<PasswordVerifyState>) => {
    current = { ...current, ...next }
    for (const listener of listeners) listener()
  }
  const edit = (patch: Partial<PasswordVerifyState>) => {
    if (current.busy || current.done) return
    set({ ...patch, problem: null })
  }

  async function sendCode(isResend: boolean): Promise<boolean> {
    if (current.busy || current.done || current.step === 'new') return false
    const mine = ++epoch
    set({ busy: 'send', problem: null })
    try {
      const sent = await io.sendCode()
      if (mine !== epoch) return false
      set({ step: 'code', code: '', busy: null, problem: null, resendAt: toMs(sent.resendAt), retryAt: null })
      return true
    } catch (error) {
      if (mine !== epoch) return false
      const out = problemOf(error, null)
      const retryAt = out.retryAt ?? (isResend ? current.resendAt : null)
      set({ busy: null, problem: { message: out.message, field: out.field }, resendAt: out.resendAt ?? current.resendAt, retryAt })
      return false
    }
  }

  return {
    state: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setCode: (value) => edit({ code: value.replace(/\D/g, '').slice(0, 6) }),
    setPassword: (value) => edit({ password: value }),
    setConfirm: (value) => edit({ confirm: value }),
    back() {
      if (current.busy || current.done) return
      epoch += 1
      if (current.step === 'code') set({ step: 'start', code: '', problem: null })
      else if (current.step === 'new') set({ step: 'code', password: '', confirm: '', problem: null })
    },
    send: () => sendCode(false),
    resend: (now) => (waitSeconds(current, now) > 0 ? Promise.resolve(false) : sendCode(true)),
    async verify() {
      if (current.busy || current.done || current.step !== 'code' || current.code.length !== 6) return false
      const mine = ++epoch
      set({ busy: 'verify', problem: null })
      try {
        await io.verifyCode(current.code)
        if (mine !== epoch) return false
        set({ step: 'new', code: '', busy: null, problem: null })
        return true
      } catch (error) {
        if (mine !== epoch) return false
        const out = problemOf(error, 'code')
        set({ busy: null, code: '', problem: { message: out.message, field: out.field }, resendAt: out.resendAt ?? current.resendAt, retryAt: out.retryAt ?? current.retryAt })
        return false
      }
    },
    async save() {
      if (current.busy || current.done || current.step !== 'new') return false
      if (current.password.length < 8) { set({ problem: { message: C.short, field: 'password' } }); return false }
      if (current.password !== current.confirm) { set({ problem: { message: C.mismatch, field: 'confirm' } }); return false }
      const mine = ++epoch
      set({ busy: 'save', problem: null })
      try {
        await io.setPassword(current.password)
        if (mine !== epoch) return false
        set({ busy: null, password: '', confirm: '', done: true })
        return true
      } catch (error) {
        if (mine !== epoch) return false
        const reason = reasonOf(error)
        if (reason === 'proof_invalid' || reason === 'proof_expired') {
          set({ step: 'start', code: '', password: '', confirm: '', busy: null, resendAt: null, retryAt: null, problem: { message: ERROR_REASONS[reason], field: null } })
          return false
        }
        const out = problemOf(error, 'password')
        set({ busy: null, problem: { message: out.message, field: out.field } })
        return false
      }
    },
    cancel() {
      epoch += 1
    },
  }
}
