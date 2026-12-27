import { ApiError } from '@/lib/api'
import { reasonOf } from '@/lib/auth-flow'
import { DELETE_COPY as D, ERROR_REASONS, PASSWORD_VERIFY_COPY as C } from '@/lib/format'

export type DeleteStep = 'verify' | 'code'
export type DeleteBusy = 'send' | 'verify' | 'delete' | null

export interface DeleteProblem {
  message: string
  field: 'code' | 'confirm' | 'stale' | null
}

export interface DeleteVerifyState {
  step: DeleteStep
  code: string
  busy: DeleteBusy
  problem: DeleteProblem | null
  resendAt: number | null
  retryAt: number | null
  proof: string | null
  question: boolean
  confirm: string
  done: boolean
}

export interface DeleteVerifyIo {
  sendCode: () => Promise<{ resendAt: string | Date; expiresAt: string | Date }>
  verifyCode: (code: string) => Promise<string>
  remove: (proof: string) => Promise<void>
  recount: () => Promise<{ bookings: number; payments: number }>
}

export function staleDeleteMessage(bookings: number, payments: number): string {
  const parts: string[] = []
  if (bookings > 0) parts.push((bookings === 1 ? D.staleBooking : D.staleBookings).replace('{n}', String(bookings)))
  if (payments > 0) parts.push((payments === 1 ? D.stalePayment : D.stalePayments).replace('{n}', String(payments)))
  if (!parts.length) return D.staleBare
  return D.staleLead.replace('{parts}', parts.join(' and '))
}

export function blankDeleteVerify(): DeleteVerifyState {
  return { step: 'verify', code: '', busy: null, problem: null, resendAt: null, retryAt: null, proof: null, question: false, confirm: '', done: false }
}

const toMs = (value: unknown): number | null => {
  const at = typeof value === 'string' || value instanceof Date ? new Date(value).getTime() : NaN
  return Number.isFinite(at) ? at : null
}

export function deleteSecondsLeft(at: number | null, now: number): number {
  return at === null ? 0 : Math.max(0, Math.ceil((at - now) / 1000))
}

export function deleteWaitSeconds(state: Pick<DeleteVerifyState, 'resendAt' | 'retryAt'>, now: number): number {
  return Math.max(deleteSecondsLeft(state.resendAt, now), deleteSecondsLeft(state.retryAt, now))
}

export function deleteGates(state: DeleteVerifyState, now: number): { send: boolean; verify: boolean; resend: boolean; remove: boolean } {
  const busy = state.busy !== null
  return {
    send: busy || state.done,
    verify: busy || state.done || state.code.length !== 6,
    resend: busy || state.done || deleteWaitSeconds(state, now) > 0,
    remove: busy || state.done || state.confirm !== 'DELETE',
  }
}

const problemOf = (error: unknown, fallbackField: 'code' | 'confirm' | null): { message: string; field: 'code' | 'confirm' | null; resendAt: number | null; retryAt: number | null } => {
  const reason = reasonOf(error)
  const details = error instanceof ApiError ? (error.details ?? {}) : {}
  const resendAt = toMs(details.resendAt)
  const retryAt = toMs(details.retryAt)
  if (reason && ERROR_REASONS[reason]) return { message: ERROR_REASONS[reason], field: reason === 'code_wrong' ? 'code' : fallbackField, resendAt, retryAt }
  return { message: C.fallback, field: fallbackField, resendAt, retryAt }
}

export interface DeleteVerifyFlow {
  state: () => DeleteVerifyState
  subscribe: (listener: () => void) => () => void
  setCode: (value: string) => void
  setConfirm: (value: string) => void
  back: () => void
  closeQuestion: () => void
  send: () => Promise<boolean>
  resend: (now: number) => Promise<boolean>
  verify: () => Promise<boolean>
  remove: () => Promise<boolean>
  cancel: () => void
}

export function createDeleteVerifyFlow(io: DeleteVerifyIo): DeleteVerifyFlow {
  let current = blankDeleteVerify()
  let epoch = 0
  const listeners = new Set<() => void>()
  const set = (next: Partial<DeleteVerifyState>) => {
    current = { ...current, ...next }
    for (const listener of listeners) listener()
  }
  const edit = (patch: Partial<DeleteVerifyState>) => {
    if (current.busy || current.done) return
    set({ ...patch, problem: null })
  }

  async function sendCode(isResend: boolean): Promise<boolean> {
    if (current.busy || current.done) return false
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
    setConfirm: (value) => edit({ confirm: value }),
    back() {
      if (current.busy || current.done) return
      epoch += 1
      if (current.step === 'code') set({ step: 'verify', code: '', problem: null })
    },
    closeQuestion() {
      if (current.busy || current.done) return
      set({ question: false, confirm: '', problem: null })
    },
    send: () => sendCode(false),
    resend: (now) => (deleteWaitSeconds(current, now) > 0 ? Promise.resolve(false) : sendCode(true)),
    async verify() {
      if (current.busy || current.done || current.step !== 'code' || current.code.length !== 6) return false
      const mine = ++epoch
      set({ busy: 'verify', problem: null })
      try {
        const proof = await io.verifyCode(current.code)
        if (mine !== epoch) return false
        set({ code: '', busy: null, problem: null, proof, question: true, confirm: '' })
        return true
      } catch (error) {
        if (mine !== epoch) return false
        const out = problemOf(error, 'code')
        set({ busy: null, code: '', problem: { message: out.message, field: out.field }, resendAt: out.resendAt ?? current.resendAt, retryAt: out.retryAt ?? current.retryAt })
        return false
      }
    },
    async remove() {
      if (current.busy || current.done || !current.question || !current.proof || current.confirm !== 'DELETE') return false
      const mine = ++epoch
      set({ busy: 'delete', problem: null })
      try {
        await io.remove(current.proof)
        if (mine !== epoch) return false
        set({ busy: null, question: false, done: true })
        return true
      } catch (error) {
        if (mine !== epoch) return false
        const reason = reasonOf(error)
        if (reason === 'proof_invalid' || reason === 'proof_expired') {
          set({ step: 'verify', code: '', busy: null, resendAt: null, retryAt: null, proof: null, question: false, confirm: '', problem: { message: ERROR_REASONS[reason], field: null } })
          return false
        }
        if (error instanceof ApiError && error.status === 409) {
          const fresh = await io.recount().catch(() => null)
          if (mine !== epoch) return false
          set({ step: 'verify', code: '', busy: null, resendAt: null, retryAt: null, proof: null, question: false, confirm: '', problem: { message: staleDeleteMessage(fresh?.bookings ?? 0, fresh?.payments ?? 0), field: 'stale' } })
          return false
        }
        const out = problemOf(error, 'confirm')
        set({ busy: null, problem: { message: out.message, field: out.field } })
        return false
      }
    },
    cancel() {
      epoch += 1
    },
  }
}
