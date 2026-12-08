import { CommandError } from '@/lib/client/api'
import { phoneForServer } from '@/lib/phone-input'

export type MobileChangeStep = 'number' | 'code'
export type MobileChangeBusy = 'start' | 'verify' | 'check' | null
export type MobileChangeField = 'phone' | 'currentPassword' | 'code'
export type MobileChangeProblemKind = 'number' | 'password' | 'reauth' | 'restart' | 'limited' | 'unavailable' | 'session' | 'code' | 'code_gone' | 'locked' | 'changed' | 'refused' | 'unconfirmed'

export interface MobileChangeProblem {
  kind: MobileChangeProblemKind
  reason: string | null
  field: MobileChangeField | null
  attemptsLeft: number | null
  retryAt: number | null
  resendAt: number | null
}

export interface CodeSent { phone: string; phoneText: string; expiresAt: string | Date; resendAt: string | Date; attemptsLeft: number }
export interface Changed { phone: string; phoneText: string; userId?: string | null }

export interface AccountRead { userId: string | null; phone: string | null }

export interface MobileChangeIo {
  start: (input: { phone: string; currentPassword?: string }) => Promise<CodeSent>
  verify: (input: { phone: string; code: string }) => Promise<Changed>
  readAccount: () => Promise<AccountRead | null>
  resend?: (input: { phone: string }) => Promise<CodeSent>
}

export interface MobileChangeOptions {
  inPlaceResend?: boolean
  now?: () => number
  hasPassword?: boolean
  originalPhone?: string | null
  accountId?: string | null
}

export const IN_PLACE_RESEND = false

export interface MobileChangeState {
  step: MobileChangeStep
  draft: string
  code: string
  phone: string | null
  phoneText: string | null
  expiresAt: number | null
  resendAt: number | null
  resendFor: string | null
  holdAt: number | null
  lockAt: number | null
  attemptsLeft: number | null
  busy: MobileChangeBusy
  problem: MobileChangeProblem | null
  uncertain: 'start' | 'verify' | null
  readback: 'different' | 'unreadable' | null
  retryUsed: boolean
  acknowledged: boolean
  done: Changed | null
}

export type MobileChangeAction =
  | { type: 'draft'; value: string }
  | { type: 'code'; value: string }
  | { type: 'begin'; op: 'start' | 'verify' | 'check' }
  | { type: 'started'; sent: CodeSent; acknowledged?: boolean }
  | { type: 'failed'; problem: MobileChangeProblem; forPhone?: string | null }
  | { type: 'expired' }
  | { type: 'unconfirmed'; op: 'start' | 'verify'; fromResend?: boolean }
  | { type: 'readback'; result: 'matched' | 'different' | 'unreadable'; changed: Changed | null }
  | { type: 'verified'; changed: Changed }
  | { type: 'editNumber' }
  | { type: 'cancel' }

export const initialMobileChangeState = (): MobileChangeState => ({
  step: 'number', draft: '', code: '', phone: null, phoneText: null, expiresAt: null, resendAt: null, resendFor: null, holdAt: null, lockAt: null, attemptsLeft: null,
  busy: null, problem: null, uncertain: null, readback: null, retryUsed: false, acknowledged: false, done: null,
})

export const toMs = (value: unknown): number | null => {
  const at = typeof value === 'string' || value instanceof Date ? new Date(value).getTime() : typeof value === 'number' ? value : NaN
  return Number.isFinite(at) ? at : null
}

export const codeDigits = (text: string): string => text.replace(/\D/g, '').slice(0, 6)

const problem = (kind: MobileChangeProblemKind, extra: Partial<MobileChangeProblem> = {}): MobileChangeProblem => ({ kind, reason: null, field: null, attemptsLeft: null, retryAt: null, resendAt: null, ...extra })

export function classifyFailure(error: unknown, hasPassword = false): MobileChangeProblem {
  if (!(error instanceof CommandError)) return problem('unconfirmed')
  const reason = typeof error.reason === 'string' ? error.reason : null
  const details = error.details ?? {}
  const attemptsLeft = typeof details.attemptsLeft === 'number' ? details.attemptsLeft : null
  const retryAt = toMs(details.retryAt)
  const resendAt = toMs(details.resendAt)
  if (error.status === 401 || reason === 'session_expired') return problem('session', { reason })
  switch (reason) {
    case 'invalid_phone':
    case 'phone_not_supported': return problem('number', { reason, field: 'phone' })
    case 'current_password_required':
    case 'wrong_password': return problem('password', { reason, field: 'currentPassword', attemptsLeft })
    case 'reauth_required': return hasPassword ? problem('restart', { reason, field: 'currentPassword' }) : problem('reauth', { reason })
    case 'rate_limited': return problem('limited', { reason, retryAt })
    case 'resend_too_soon': return problem('limited', { reason, resendAt })
    case 'code_locked': return problem('locked', { reason, retryAt })
    case 'auth_unavailable': return problem('unavailable', { reason, retryAt })
    case 'code_wrong': return problem('code', { reason, field: 'code', attemptsLeft })
    case 'too_many_attempts': return problem('code_gone', { reason, field: 'code', attemptsLeft: 0 })
    case 'code_expired':
    case 'no_code': return problem('code_gone', { reason })
    case 'phone_changed': return problem('changed', { reason })
    default: return error.status >= 500 ? problem('unconfirmed', { reason }) : problem('refused', { reason })
  }
}

export function mobileChangeReducer(state: MobileChangeState, action: MobileChangeAction): MobileChangeState {
  switch (action.type) {
    case 'draft': return { ...state, draft: action.value, problem: state.problem && state.problem.kind !== 'limited' && state.problem.kind !== 'unavailable' ? null : state.problem, uncertain: null }
    case 'code': return { ...state, code: codeDigits(action.value), acknowledged: false, problem: state.problem && state.problem.kind !== 'locked' ? null : state.problem }
    case 'begin': return { ...state, busy: action.op, problem: null, acknowledged: false }
    case 'started': return {
      ...state, step: 'code', phone: action.sent.phone, phoneText: action.sent.phoneText, expiresAt: toMs(action.sent.expiresAt), resendAt: toMs(action.sent.resendAt), resendFor: action.sent.phone, holdAt: null,
      attemptsLeft: action.sent.attemptsLeft, code: '', busy: null, problem: null, uncertain: null, readback: null, retryUsed: false, acknowledged: action.acknowledged === true,
    }
    case 'failed': {
      const p = action.problem
      const base = {
        ...state, busy: null, problem: p, uncertain: null, readback: null,
        holdAt: p.kind === 'unavailable' || (p.kind === 'limited' && p.reason !== 'resend_too_soon') ? p.retryAt ?? state.holdAt : state.holdAt,
        lockAt: p.kind === 'locked' ? p.retryAt ?? state.lockAt : state.lockAt,
        resendAt: p.kind === 'limited' && p.reason === 'resend_too_soon' ? p.resendAt ?? state.resendAt : state.resendAt,
        resendFor: p.kind === 'limited' && p.reason === 'resend_too_soon' ? action.forPhone ?? state.resendFor : state.resendFor,
      }
      if (p.kind === 'code') return { ...base, code: '', attemptsLeft: p.attemptsLeft ?? state.attemptsLeft }
      if (p.kind === 'code_gone' || p.kind === 'changed' || p.kind === 'restart' || p.kind === 'reauth') return { ...base, step: 'number', code: '', phone: null, phoneText: null, expiresAt: null, attemptsLeft: null }
      return base
    }
    case 'expired': return { ...state, step: 'number', code: '', phone: null, phoneText: null, expiresAt: null, attemptsLeft: null, busy: null, uncertain: null, readback: null, problem: problem('code_gone', { reason: 'code_expired' }) }
    case 'unconfirmed':
      if (action.fromResend) return { ...state, step: 'number', code: '', phone: null, phoneText: null, expiresAt: null, attemptsLeft: null, busy: null, problem: problem('unconfirmed'), uncertain: 'start', readback: null, acknowledged: false }
      return { ...state, busy: null, problem: problem('unconfirmed'), uncertain: action.op, readback: null }
    case 'readback':
      if (action.result === 'matched' && action.changed) return { ...state, busy: null, problem: null, uncertain: null, readback: null, done: action.changed, code: '' }
      return { ...state, busy: null, uncertain: 'verify', readback: action.result === 'matched' ? 'unreadable' : action.result, problem: problem('unconfirmed') }
    case 'verified': return { ...state, busy: null, problem: null, uncertain: null, readback: null, done: action.changed, code: '' }
    case 'editNumber': return { ...initialMobileChangeState(), draft: state.draft, resendAt: state.resendAt, resendFor: state.resendFor, holdAt: state.holdAt, lockAt: state.lockAt }
    case 'cancel': return initialMobileChangeState()
  }
}

export interface MobileChangeFlow {
  state: () => MobileChangeState
  subscribe: (listener: () => void) => () => void
  setDraft: (value: string) => void
  setCode: (value: string) => void
  start: (password: string | null) => Promise<boolean>
  verify: () => Promise<boolean>
  recheck: () => Promise<boolean>
  retryVerify: () => Promise<boolean>
  resend: () => Promise<boolean>
  editNumber: () => void
  expire: () => boolean
  cancel: () => void
  dispose: () => void
}

export function canRetryVerify(state: MobileChangeState): boolean {
  return state.uncertain === 'verify' && state.readback === 'different' && !state.retryUsed && state.busy === null && state.done === null
}

export function eligibleAt(state: MobileChangeState): number | null {
  const times = [state.holdAt, state.lockAt, state.resendAt].filter((t): t is number => t !== null)
  return times.length ? Math.max(...times) : null
}

export function createMobileChangeFlow(io: MobileChangeIo, options: MobileChangeOptions = {}): MobileChangeFlow {
  const inPlace = options.inPlaceResend ?? IN_PLACE_RESEND
  const now = options.now ?? (() => Date.now())
  const hasPassword = options.hasPassword ?? false
  const originalPhone = options.originalPhone ?? null
  const accountId = options.accountId ?? null
  let current = initialMobileChangeState()
  let epoch = 0
  let disposed = false
  const listeners = new Set<() => void>()
  const dispatch = (action: MobileChangeAction) => {
    current = mobileChangeReducer(current, action)
    for (const listener of listeners) listener()
  }
  const left = (at: number | null): boolean => at !== null && at > now()

  const sendBlocked = (phone: string): boolean => left(current.holdAt) || left(current.lockAt) || (left(current.resendAt) && current.resendFor === phone)

  const expire = (): boolean => {
    if (current.step !== 'code' || current.expiresAt === null || now() < current.expiresAt || current.busy !== null || current.done !== null || current.uncertain !== null) return false
    epoch += 1
    dispatch({ type: 'expired' })
    return true
  }

  async function send(phone: string, call: () => Promise<CodeSent>, resend = false): Promise<boolean> {
    const mine = ++epoch
    dispatch({ type: 'begin', op: 'start' })
    try {
      const sent = await call()
      if (mine !== epoch || disposed) return false
      dispatch({ type: 'started', sent, acknowledged: resend })
      return true
    } catch (failure) {
      if (mine !== epoch || disposed) return false
      const outcome = classifyFailure(failure, hasPassword)
      dispatch(outcome.kind === 'unconfirmed' ? { type: 'unconfirmed', op: 'start', fromResend: resend } : { type: 'failed', problem: outcome, forPhone: phone })
      return false
    }
  }

  async function check(mine: number): Promise<boolean> {
    dispatch({ type: 'begin', op: 'check' })
    const expected = current.phone
    let result: 'matched' | 'different' | 'unreadable'
    let changed: Changed | null = null
    try {
      const account = await io.readAccount()
      if (account === null || account.phone === null || (accountId !== null && account.userId !== null && account.userId !== accountId)) result = 'unreadable'
      else if (account.phone === expected && expected !== originalPhone) result = 'matched'
      else if (account.phone === expected) result = 'unreadable'
      else result = 'different'
      if (result === 'matched') changed = { phone: expected as string, phoneText: current.phoneText ?? '' }
    } catch {
      result = 'unreadable'
    }
    if (mine !== epoch || disposed) return false
    dispatch({ type: 'readback', result, changed })
    return result === 'matched'
  }

  async function sendVerify(): Promise<boolean> {
    const phone = current.phone
    if (phone === null || current.code.length !== 6) {
      dispatch({ type: 'failed', problem: problem('code', { reason: 'code_incomplete', field: 'code', attemptsLeft: current.attemptsLeft }) })
      return false
    }
    const mine = ++epoch
    dispatch({ type: 'begin', op: 'verify' })
    try {
      const changed = await io.verify({ phone, code: current.code })
      if (mine !== epoch || disposed) return false
      if (changed.phone !== phone || (accountId !== null && changed.userId !== undefined && changed.userId !== null && changed.userId !== accountId)) return check(mine)
      dispatch({ type: 'verified', changed: { phone: changed.phone, phoneText: changed.phoneText } })
      return true
    } catch (failure) {
      if (mine !== epoch || disposed) return false
      const outcome = classifyFailure(failure, hasPassword)
      if (outcome.kind !== 'unconfirmed') {
        dispatch({ type: 'failed', problem: outcome })
        return false
      }
      return check(mine)
    }
  }

  return {
    state: () => current,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    setDraft: (value) => { if (current.busy === null) dispatch({ type: 'draft', value }) },
    setCode: (value) => { if (current.busy === null && current.step === 'code' && current.done === null) dispatch({ type: 'code', value }) },
    start: async (password) => {
      if (current.busy !== null || current.step !== 'number') return false
      if (!current.draft.trim()) {
        dispatch({ type: 'failed', problem: problem('number', { reason: 'invalid_phone', field: 'phone' }) })
        return false
      }
      const phone = phoneForServer(current.draft)
      if (sendBlocked(phone)) return false
      return send(phone, () => io.start(password ? { phone, currentPassword: password } : { phone }))
    },
    verify: async () => {
      if (expire()) return false
      if (current.busy !== null || current.step !== 'code' || current.done !== null || current.uncertain === 'verify' || left(current.lockAt)) return false
      return sendVerify()
    },
    recheck: async () => {
      if (current.busy !== null || current.uncertain !== 'verify' || current.done !== null) return false
      return check(++epoch)
    },
    retryVerify: async () => {
      if (expire()) return false
      if (!canRetryVerify(current) || left(current.lockAt)) return false
      current = { ...current, retryUsed: true, uncertain: null, readback: null, problem: null }
      return sendVerify()
    },
    resend: async () => {
      if (expire()) return false
      if (current.busy !== null || current.step !== 'code' || current.phone === null || current.done !== null || current.uncertain === 'verify') return false
      if (left(current.holdAt) || left(current.lockAt) || left(current.resendAt)) return false
      const phone = current.phone
      if (inPlace && io.resend) return send(phone, () => (io.resend as NonNullable<MobileChangeIo['resend']>)({ phone }), true)
      epoch += 1
      dispatch({ type: 'editNumber' })
      return false
    },
    editNumber: () => { if (current.busy === null) { epoch += 1; dispatch({ type: 'editNumber' }) } },
    expire,
    cancel: () => { epoch += 1; dispatch({ type: 'cancel' }) },
    dispose: () => { disposed = true; epoch += 1; listeners.clear() },
  }
}
