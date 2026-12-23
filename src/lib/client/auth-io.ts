import { send } from '@/lib/client/actions'
import { completePasswordReset, completeSignUp, sendCode, signIn, verifyCode } from '@/api/sdk.gen'
import type { AuthIo, CodeSent, Next } from '@/lib/auth-flow'

const nextOf = (out: { next?: unknown } | null | undefined, what: string): Next => {
  if (out && (out.next === 'setup' || out.next === 'done' || out.next === 'setPassword')) return out.next
  throw new Error(`Unexpected ${what} response.`)
}

const sentOf = (out: CodeSent | null | undefined): CodeSent => {
  if (!out || typeof out.phone !== 'string' || typeof out.phoneText !== 'string' || typeof out.attemptsLeft !== 'number') throw new Error('Unexpected code response.')
  return out
}

export const authIo: AuthIo = {
  signIn: async (phone, password) => {
    const out = await send(signIn, { body: { phone, password } })
    return { next: nextOf(out, 'sign-in') }
  },
  sendCode: async (phone, intent) => sentOf(await send(sendCode, { body: { phone, intent } })),
  verifyCode: async (phone, code, intent) => {
    const out = await send(verifyCode, { body: { phone, code, intent } })
    if (out && typeof out === 'object' && 'completionToken' in out) return { kind: 'completion', token: out.completionToken }
    return intent === 'resetPassword' ? { kind: 'reset', next: nextOf(out, 'verify-code') } : { kind: 'session', next: nextOf(out, 'verify-code') }
  },
  completeSignUp: async ({ token, displayName, password }) => {
    const out = await send(completeSignUp, { body: { completionToken: token, displayName, password } })
    return { next: nextOf(out, 'sign-up') }
  },
  completeReset: async ({ password }) => {
    const out = await send(completePasswordReset, { body: { password } })
    return { next: nextOf(out, 'password-reset') }
  },
}
