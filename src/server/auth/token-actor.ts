import type { Db } from '../db'
import { loadActor, type Actor } from '../modules/users/accounts'
import { sessionForToken } from './sessions'

export async function actorForToken(db: Db, token: string): Promise<Actor | null> {
  const session = await sessionForToken(db, token)
  const actor = session ? await loadActor(db, session.userId) : null
  return actor && session?.resettingPassword ? { ...actor, next: 'setPassword', resettingPassword: true } : actor
}
