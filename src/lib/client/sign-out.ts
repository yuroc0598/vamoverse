import { send } from '@/lib/client/actions'
import { signOut } from '@/api/sdk.gen'

export const SIGN_OUT_FAILED = 'Couldn’t sign out. Check your connection and try again.'

export async function signOutRequest(): Promise<boolean> {
  try {
    await send(signOut, {})
    return true
  } catch {
    return false
  }
}
