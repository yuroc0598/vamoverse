import { apiUrl } from '@/lib/client/api'

export const SIGN_OUT_FAILED = 'Couldn’t sign out. Check your connection and try again.'

export async function signOutRequest(): Promise<boolean> {
  try {
    return (await fetch(apiUrl('/api/auth/signout'), { method: 'POST' })).ok
  } catch {
    return false
  }
}
