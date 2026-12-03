import type { Db } from '../db'
import { loadActor, type Actor } from '../modules/users/accounts'
import { sessionForToken, type SessionKind } from './sessions'

export interface TokenAuth { actor: Actor; kind: SessionKind; authSessionKey: string }

export async function authForToken(db: Db, token: string): Promise<TokenAuth | null> {
  const session = await sessionForToken(db, token)
  const actor = session ? await loadActor(db, session.userId) : null
  if (!actor || !session) return null
  return { actor: session.resettingPassword ? { ...actor, next: 'setPassword', resettingPassword: true } : actor, kind: session.kind, authSessionKey: session.id }
}

export async function actorForToken(db: Db, token: string): Promise<Actor | null> {
  return (await authForToken(db, token))?.actor ?? null
}
