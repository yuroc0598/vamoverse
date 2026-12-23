import { send } from '@/lib/client/actions'
import { finishPhoneChange, getAccount, resendPhoneChangeCode, startPhoneChange } from '@/api/sdk.gen'
import type { CodeSent as SentAnswer, PhoneSwapped } from '@/api/types.gen'
import type { Answer, Operation, Wish } from '@/lib/api'
import type { Changed, CodeSent, MobileChangeIo } from '@/lib/mobile-change'

export const MOBILE_CHANGE_OPERATIONS = {
  start: startPhoneChange,
  verify: finishPhoneChange,
  resend: resendPhoneChangeCode,
  read: getAccount,
} as const

export type Post = <F extends Operation>(operation: F, wish: Wish<F>) => Promise<Answer<F>>

const live: Post = (operation, wish) => send(operation, wish)

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0
const when = (value: unknown): value is string | Date => typeof value === 'string' || value instanceof Date

function sentOf(out: SentAnswer): CodeSent {
  if (!out || !text(out.phone) || !text(out.phoneText) || !when(out.expiresAt) || !when(out.resendAt) || typeof out.attemptsLeft !== 'number') throw new Error('Unexpected response.')
  return { phone: out.phone, phoneText: out.phoneText, expiresAt: out.expiresAt, resendAt: out.resendAt, attemptsLeft: out.attemptsLeft }
}

function changedOf(out: PhoneSwapped): Changed {
  if (!out || !text(out.phone) || !text(out.phoneText)) throw new Error('Unexpected response.')
  return { phone: out.phone, phoneText: out.phoneText, userId: text(out.actor?.userId) ? out.actor.userId : null, actorPhone: text(out.actor?.phone) ? out.actor.phone : null }
}

export function createMobileChangeIo(post: Post = live, boundary: string | null = null): MobileChangeIo {
  return {
    start: async ({ phone, currentPassword }) => sentOf(await post(startPhoneChange, { body: currentPassword ? { phone, currentPassword } : { phone } })),
    verify: async ({ phone, code }) => changedOf(await post(finishPhoneChange, { body: { phone, code } })),
    resend: async ({ phone }) => sentOf(await post(resendPhoneChangeCode, { body: { phone } })),
    readAccount: async () => {
      if (!boundary) return null
      const out = await post(getAccount, { headers: { 'X-Page-Session': boundary } })
      return out ? { userId: null, phone: text(out.phone) ? out.phone : null } : null
    },
  }
}
