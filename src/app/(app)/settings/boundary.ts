import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'

export async function settingsBoundary(): Promise<string | null> {
  const auth = await resolveAuth()
  return auth?.kind === 'web' && auth.via === 'cookie' ? chatBoundaryOf(auth.authSessionKey) : null
}
