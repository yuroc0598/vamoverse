import { send } from '@/lib/client/actions'
import { deleteAccount, listDeleteBlockers, sendDeleteCode, verifyDeleteCode } from '@/api/sdk.gen'
import type { Answer, Operation, Wish } from '@/lib/api'
import { deleteOverviewOf } from '@/lib/delete-overview'
import type { DeleteVerifyIo } from '@/lib/delete-verify'

export const DELETE_VERIFY_OPERATIONS = {
  send: sendDeleteCode,
  verify: verifyDeleteCode,
  remove: deleteAccount,
} as const

export type Post = <F extends Operation>(operation: F, wish: Wish<F>) => Promise<Answer<F>>

const live: Post = (operation, wish) => send(operation, wish)

const when = (value: unknown): value is string | Date => typeof value === 'string' || value instanceof Date

export function createDeleteVerifyIo(post: Post = live): DeleteVerifyIo {
  return {
    sendCode: async () => {
      const out = await post(sendDeleteCode, {})
      if (!out || !when(out.resendAt) || !when(out.expiresAt)) throw new Error('Unexpected response.')
      return { resendAt: out.resendAt, expiresAt: out.expiresAt }
    },
    verifyCode: async (code) => {
      const out = await post(verifyDeleteCode, { body: { code } })
      if (!out || typeof out.proof !== 'string' || !out.proof) throw new Error('Unexpected response.')
      return out.proof
    },
    remove: async (proof) => {
      await post(deleteAccount, { body: { confirm: 'DELETE', proof } })
    },
    recount: async () => {
      const overview = deleteOverviewOf(await post(listDeleteBlockers, {}).catch(() => null))
      return { bookings: overview.toCancel.length, payments: overview.toSettle.length }
    },
  }
}
