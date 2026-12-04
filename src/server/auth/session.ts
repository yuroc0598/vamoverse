import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { db } from '../db'
import type { Actor } from '../modules/users/accounts'
import type { SessionKind } from './sessions'
import { authForToken } from './token-actor'
import { webCookieName } from './web-session'

export function bearerToken(authorization: string | null): string | undefined {
  const match = authorization?.match(/^Bearer(?:\s+(.*))?$/i)
  return match ? (match[1] ?? '').trim() : undefined
}

export interface Auth { actor: Actor; kind: SessionKind; via: 'cookie' | 'bearer'; authSessionKey: string }

export const resolveAuth = cache(async (): Promise<Auth | null> => {
  const [store, requestHeaders] = await Promise.all([cookies(), headers()])
  const bearer = bearerToken(requestHeaders.get('authorization'))
  const token = bearer === undefined ? store.get(webCookieName())?.value : bearer
  if (!token) return null
  const found = await authForToken(db, token)
  return found ? { ...found, via: bearer === undefined ? 'cookie' : 'bearer' } : null
})

export const currentActor = cache(async (): Promise<Actor | null> => (await resolveAuth())?.actor ?? null)
