import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { db } from '../db'
import { loadActor, type Actor } from '../modules/users/accounts'
import { sessionForToken } from './sessions'
import { webCookieName } from './web-session'

export function bearerToken(authorization: string | null): string | undefined {
  const match = authorization?.match(/^Bearer(?:\s+(.*))?$/i)
  return match ? (match[1] ?? '').trim() : undefined
}

export const currentActor = cache(async (): Promise<Actor | null> => {
  const [store, requestHeaders] = await Promise.all([cookies(), headers()])
  const bearer = bearerToken(requestHeaders.get('authorization'))
  const token = bearer === undefined ? store.get(webCookieName())?.value : bearer
  const session = token ? await sessionForToken(db, token) : null
  return session ? loadActor(db, session.userId) : null
})
