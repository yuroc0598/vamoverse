import { send } from '@/lib/client/actions'
import { changePassword, sendPasswordCode, verifyPasswordCode } from '@/api/sdk.gen'
import type { PasswordCodeSent } from '@/api/types.gen'
import type { Answer, Operation, Wish } from '@/lib/api'
import type { CodeWindow, PasswordVerifyIo } from '@/lib/password-verify'

export const PASSWORD_VERIFY_OPERATIONS = {
  send: sendPasswordCode,
  verify: verifyPasswordCode,
  save: changePassword,
} as const

export type Post = <F extends Operation>(operation: F, wish: Wish<F>) => Promise<Answer<F>>

const live: Post = (operation, wish) => send(operation, wish)

const when = (value: unknown): value is string | Date => typeof value === 'string' || value instanceof Date

function windowOf(out: PasswordCodeSent): CodeWindow {
  if (!out || !when(out.resendAt) || !when(out.expiresAt)) throw new Error('Unexpected response.')
  return { resendAt: out.resendAt, expiresAt: out.expiresAt }
}

export function createPasswordVerifyIo(post: Post = live, boundary: string | null = null): PasswordVerifyIo {
  let proof: string | null = null
  return {
    sendCode: async () => {
      proof = null
      return windowOf(await post(sendPasswordCode, {}))
    },
    verifyCode: async (code) => {
      proof = null
      const proven = await post(verifyPasswordCode, { body: { code } })
      if (!proven?.proof) throw new Error('Unexpected response.')
      proof = proven.proof
    },
    setPassword: async (password) => {
      if (!boundary || !proof) throw new Error('Unexpected response.')
      await post(changePassword, { body: { proof, password }, headers: { 'X-Page-Session': boundary } })
      proof = null
    },
  }
}
