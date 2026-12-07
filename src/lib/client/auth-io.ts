import { call } from '@/lib/client/api'
import type { AuthIo } from '@/lib/auth-flow'

export const authIo: AuthIo = {
  signIn: async (phone, password) => {
    const out = await call('auth.signIn', { phone, password })
    return { next: out.next }
  },
  sendCode: (phone, intent) => call('auth.sendIntentCode', { phone, intent }),
  verifyCode: async (phone, code, intent) => {
    const out = await call('auth.verifyIntentCode', { phone, code, intent })
    if (typeof out.completionToken === 'string') return { kind: 'completion', token: out.completionToken }
    if (!out.next) throw new Error('Unexpected sign-in response.')
    return intent === 'resetPassword' ? { kind: 'reset', next: out.next } : { kind: 'session', next: out.next }
  },
  completeSignUp: async ({ token, displayName, password }) => {
    const out = await call('auth.completeSignUp', { completionToken: token, displayName, password })
    return { next: out.next }
  },
  completeReset: async ({ password }) => {
    const out = await call('auth.completeReset', { password })
    return { next: out.next }
  },
}
