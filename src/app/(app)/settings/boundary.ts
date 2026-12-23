import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'

export async function settingsBoundary(): Promise<string | null> {
  const auth = await resolveAuth()
  return auth?.kind === 'web' && auth.via === 'cookie' ? chatBoundaryOf(auth.authSessionKey) : null
}
