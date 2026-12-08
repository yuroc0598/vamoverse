import { call } from '@/lib/client/api'
import type { Changed, CodeSent, MobileChangeIo } from '@/lib/mobile-change'

export const MOBILE_CHANGE_COMMANDS = {
  start: 'account.changePhoneStart',
  verify: 'account.changePhoneVerify',
  resend: 'account.changePhoneResend',
  read: 'account.get',
} as const

export type Post = (name: string, input: unknown) => Promise<unknown>

const live: Post = (name, input) => (call as unknown as Post)(name, input)

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0
const when = (value: unknown): value is string | Date => typeof value === 'string' || value instanceof Date

function sentOf(out: unknown): CodeSent {
  const o = (out ?? {}) as Record<string, unknown>
  if (!text(o.phone) || !text(o.phoneText) || !when(o.expiresAt) || !when(o.resendAt) || typeof o.attemptsLeft !== 'number') throw new Error('Unexpected response.')
  return { phone: o.phone, phoneText: o.phoneText, expiresAt: o.expiresAt, resendAt: o.resendAt, attemptsLeft: o.attemptsLeft }
}

function changedOf(out: unknown): Changed {
  const o = (out ?? {}) as Record<string, unknown>
  if (!text(o.phone) || !text(o.phoneText)) throw new Error('Unexpected response.')
  const actor = (o.actor ?? null) as { userId?: unknown; phone?: unknown } | null
  return { phone: o.phone, phoneText: o.phoneText, userId: actor && text(actor.userId) ? actor.userId : null, actorPhone: actor && text(actor.phone) ? actor.phone : null }
}

export function createMobileChangeIo(post: Post = live, boundary: string | null = null): MobileChangeIo {
  return {
    start: async ({ phone, currentPassword }) => sentOf(await post(MOBILE_CHANGE_COMMANDS.start, currentPassword ? { phone, currentPassword } : { phone })),
    verify: async ({ phone, code }) => changedOf(await post(MOBILE_CHANGE_COMMANDS.verify, { phone, code })),
    resend: async ({ phone }) => sentOf(await post(MOBILE_CHANGE_COMMANDS.resend, { phone })),
    readAccount: async () => {
      if (!boundary) return null
      const out = (await post(MOBILE_CHANGE_COMMANDS.read, { chatBoundary: boundary })) as { phone?: unknown } | null
      return out ? { userId: null, phone: text(out.phone) ? out.phone : null } : null
    },
  }
}
