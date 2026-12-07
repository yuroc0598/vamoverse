import { CommandError } from '@/lib/client/api'
import { AUTH_FLOW_COPY as C } from '@/lib/format'
import { phoneForServer } from '@/lib/phone-input'

export type Intent = 'login' | 'recover' | 'alternate' | 'signup'
export type Step = 'phone' | 'code' | 'details'
export type CodeIntent = 'signUp' | 'signIn' | 'resetPassword'
export type Field = 'phone' | 'password' | 'code' | 'name' | 'new' | 'error' | 'resend'
export type Next = 'setup' | 'done' | 'setPassword'

export interface CodeSent { phone: string; phoneText: string; expiresAt: string | Date; resendAt: string | Date; attemptsLeft: number }
export type Verified = { kind: 'session'; next: Next } | { kind: 'reset'; next: Next } | { kind: 'completion'; token: string }

export interface AuthIo {
  signIn: (phone: string, password: string) => Promise<{ next: Next }>
  sendCode: (phone: string, intent: CodeIntent) => Promise<CodeSent>
  verifyCode: (phone: string, code: string, intent: CodeIntent) => Promise<Verified>
  completeSignUp: (input: { token: string; displayName: string; password: string }) => Promise<{ next: Next }>
  completeReset: (input: { password: string }) => Promise<{ next: Next }>
}

export interface AuthView {
  intent: Intent
  step: Step
  phone: string
  number: string
  phoneText: string
  password: string
  code: string
  name: string
  newPassword: string
  resendAt: number | null
  retryAt: number | null
  busy: boolean
  message: string | null
  messageField: Field | null
  notice: string | null
  focus: Field | null
  focusToken: number
  done: { next: Next; reload: boolean } | null
}

type Reason = keyof typeof C.reasons
const REASONS = new Set<string>(Object.keys(C.reasons))
const INTENT: Record<Exclude<Intent, 'login'>, CodeIntent> = { recover: 'resetPassword', alternate: 'signIn', signup: 'signUp' }

const toMs = (value: unknown): number | null => {
  const at = typeof value === 'string' || value instanceof Date ? new Date(value).getTime() : NaN
  return Number.isFinite(at) ? at : null
}

export function reasonOf(error: unknown): string | null {
  return error instanceof CommandError && typeof error.reason === 'string' ? error.reason : null
}

export function secondsLeft(at: number | null, now: number): number {
  return at === null ? 0 : Math.max(0, Math.ceil((at - now) / 1000))
}

export function resendLabel(seconds: number): string {
  return seconds > 0 ? C.resendIn.replace('{time}', `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`) : C.resendCode
}

export function resendAvailableAt(view: Pick<AuthView, 'resendAt' | 'retryAt'>): number | null {
  const times = [view.resendAt, view.retryAt].filter((t): t is number => t !== null)
  return times.length ? Math.max(...times) : null
}

export interface AuthFlow {
  view: () => AuthView
  subscribe: (listener: () => void) => () => void
  set: (field: 'phone' | 'password' | 'code' | 'name' | 'newPassword', value: string) => void
  go: (intent: Intent) => void
  submit: () => Promise<boolean>
  resend: (now: number) => Promise<boolean>
  editNumber: () => void
}

export function createAuthFlow(io: AuthIo, options: { phone?: string } = {}): AuthFlow {
  const blank = (intent: Intent, phone: string): AuthView => ({ intent, step: 'phone', phone, number: '', phoneText: '', password: '', code: '', name: '', newPassword: '', resendAt: null, retryAt: null, busy: false, message: null, messageField: null, notice: null, focus: null, focusToken: 0, done: null })
  let current = blank('login', options.phone ?? '')
  let token: string | null = null
  let epoch = 0
  const listeners = new Set<() => void>()
  const set = (next: Partial<AuthView>, focus?: Field | null) => {
    current = { ...current, ...next, ...(focus !== undefined ? { focus, focusToken: current.focusToken + 1 } : {}) }
    for (const listener of listeners) listener()
  }
  const reject = (message: string, field: Field, extra: Partial<AuthView> = {}) => set({ ...extra, busy: false, message, messageField: field, notice: null }, field)

  function codeFailure(error: unknown, step: Step): { message: string | null; field: Field; patch: Partial<AuthView> } {
    const reason = reasonOf(error)
    if (!reason || !REASONS.has(reason)) return { message: C.fallback, field: 'error', patch: {} }
    const details = error instanceof CommandError ? error.details ?? {} : {}
    const resendAt = toMs(details.resendAt)
    const retryAt = toMs(details.retryAt)
    const patch: Partial<AuthView> = {}
    if (reason === 'resend_too_soon' && resendAt !== null && step === 'code') { patch.resendAt = resendAt; return { message: null, field: 'resend', patch } }
    if ((reason === 'rate_limited' || reason === 'code_locked') && retryAt !== null) patch.retryAt = retryAt
    const message = C.reasons[reason as Reason]
    if (reason === 'invalid_phone' || reason === 'phone_not_supported') return { message, field: 'phone', patch }
    if (reason === 'code_wrong') return { message, field: 'code', patch: { ...patch, code: '' } }
    if (['code_expired', 'too_many_attempts', 'no_code', 'code_locked'].includes(reason) && step === 'code') return { message, field: 'resend', patch }
    return { message, field: 'error', patch }
  }

  async function signIn(): Promise<boolean> {
    const { phone, password } = current
    const mine = ++epoch
    set({ busy: true, message: null, messageField: null, notice: null })
    try {
      const out = await io.signIn(phoneForServer(phone), password)
      if (mine !== epoch) return false
      set({ busy: false, done: { next: out.next, reload: false }, password: '' })
      return true
    } catch (error) {
      if (mine !== epoch) return false
      const reason = reasonOf(error)
      if (reason === 'wrong_password') reject(C.wrongPair, 'password', { password: '' })
      else if (reason === 'rate_limited') reject(C.reasons.rate_limited, 'error')
      else reject(C.fallback, 'error')
      return false
    }
  }

  async function sendCode(isResend: boolean): Promise<boolean> {
    if (current.intent === 'login') return false
    if (!current.phone.trim()) { reject(C.reasons.invalid_phone, 'phone'); return false }
    const mine = ++epoch
    set({ busy: true, message: null, messageField: null, notice: null })
    try {
      const sent = await io.sendCode(phoneForServer(current.phone), INTENT[current.intent])
      if (mine !== epoch) return false
      set({ step: 'code', number: sent.phone, phoneText: sent.phoneText, code: '', resendAt: toMs(sent.resendAt), retryAt: null, busy: false, message: null, messageField: null, notice: isResend ? C.codeSent : null }, 'code')
      return true
    } catch (error) {
      if (mine !== epoch) return false
      const out = codeFailure(error, current.step)
      set({ ...out.patch, busy: false, message: out.message, messageField: out.message ? out.field : null, notice: null }, out.field)
      return false
    }
  }

  async function verify(): Promise<boolean> {
    const { number, code, intent } = current
    if (intent === 'login' || code.length !== 6) return false
    const mine = ++epoch
    set({ busy: true, message: null, messageField: null, notice: null })
    try {
      const out = await io.verifyCode(number, code, INTENT[intent])
      if (mine !== epoch) return false
      if (intent === 'alternate') {
        if (out.kind !== 'session') throw new Error('unexpected')
        set({ busy: false, done: { next: out.next, reload: false }, code: '' })
        return true
      }
      if (intent === 'signup') {
        if (out.kind !== 'completion') throw new Error('unexpected')
        token = out.token
      } else if (out.kind !== 'reset') throw new Error('unexpected')
      set({ step: 'details', busy: false, code: '', message: null, messageField: null, notice: null }, intent === 'signup' ? 'name' : 'new')
      return true
    } catch (error) {
      if (mine !== epoch) return false
      const out = codeFailure(error, 'code')
      set({ ...out.patch, busy: false, message: out.message, messageField: out.message ? out.field : null, notice: null }, out.field)
      return false
    }
  }

  function toSignIn(message: string | null) {
    epoch += 1
    token = null
    set({ ...blank('login', current.phone), message, messageField: message ? 'error' : null }, message ? 'error' : 'password')
  }

  async function complete(): Promise<boolean> {
    const { intent, name, newPassword } = current
    if (intent === 'signup' && !name.trim()) { reject(C.nameNeeded, 'name'); return false }
    if (newPassword.length < 8) { reject(C.passwordShort, 'new'); return false }
    const mine = ++epoch
    set({ busy: true, message: null, messageField: null, notice: null })
    try {
      if (intent === 'signup') {
        if (!token) throw new Error('no completion token')
        const out = await io.completeSignUp({ token, displayName: name.trim(), password: newPassword })
        if (mine !== epoch) return false
        token = null
        set({ busy: false, done: { next: out.next, reload: false }, newPassword: '' })
      } else {
        const out = await io.completeReset({ password: newPassword })
        if (mine !== epoch) return false
        set({ busy: false, done: { next: out.next, reload: true }, newPassword: '' })
      }
      return true
    } catch (error) {
      if (mine !== epoch) return false
      const reason = reasonOf(error)
      const field = error instanceof CommandError ? error.details?.field : null
      const unanswered = !(error instanceof CommandError) || error.status === 408 || error.status >= 500
      if (unanswered) {
        toSignIn(C.maybeDone)
        return false
      }
      const message = error instanceof CommandError && error.status === 400 ? error.message.replace(/^[\w.]+: /, '') : C.fallback
      if (reason === 'code_expired') {
        token = null
        set({ step: 'phone', busy: false, code: '', newPassword: '', resendAt: null, retryAt: null }, 'phone')
        reject(C.reasons.code_expired, 'phone')
      } else if (error instanceof CommandError && error.status === 400 && (reason === 'weak_password' || reason === 'common_password' || field === 'password')) reject(message, 'new')
      else if (error instanceof CommandError && error.status === 400 && field === 'displayName') reject(message, 'name')
      else if (reason === 'sign_up_unavailable' || reason === 'reset_required' || (error instanceof CommandError && (error.status === 401 || error.status === 403))) toSignIn(C.fallback)
      else reject(C.fallback, 'error')
      return false
    }
  }

  return {
    view: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(field, value) {
      if (current.busy) return
      const text = field === 'code' ? value.replace(/\D/g, '').slice(0, 6) : value
      set({ [field]: text, message: null, messageField: null, notice: null } as Partial<AuthView>)
    },
    go(intent) {
      epoch += 1
      token = null
      const phone = intent === 'signup' ? '' : current.phone
      set(blank(intent, phone), intent === 'login' && phone ? 'password' : 'phone')
    },
    async submit() {
      if (current.busy || current.done) return false
      if (current.intent === 'login') return current.phone.trim() && current.password ? signIn() : false
      if (current.step === 'phone') return sendCode(false)
      if (current.step === 'code') return verify()
      return complete()
    },
    async resend(now) {
      const at = resendAvailableAt(current)
      if (current.busy || current.done || current.step !== 'code' || (at !== null && at > now)) return false
      return sendCode(true)
    },
    editNumber() {
      epoch += 1
      token = null
      set({ step: 'phone', code: '', number: '', phoneText: '', resendAt: null, retryAt: null, busy: false, message: null, messageField: null, notice: null, done: null }, 'phone')
    },
  }
}
