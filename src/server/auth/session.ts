import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { authMode } from '../config'
import { db } from '../db'
import { ensureActor, loadActor, type Actor, type Identity } from '../modules/users/accounts'
import { DEV_SESSION_COOKIE, readDevSession } from './dev-session'

type SupabaseUser = { id: string; email?: string; phone?: string; phone_confirmed_at?: string | null; user_metadata?: Record<string, string | undefined> }

function toIdentity(user: SupabaseUser): Identity {
  const meta = user.user_metadata ?? {}
  return {
    id: user.id, email: user.email, phone: user.phone ? `+${user.phone.replace(/^\+/, '')}` : null, name: meta.full_name || meta.name || meta.display_name,
    phoneConfirmed: Boolean(user.phone && user.phone_confirmed_at),
  }
}

async function supabaseCookieIdentity(): Promise<Identity | null> {
  const { supabaseServerClient } = await import('./supabase')
  const { data } = await (await supabaseServerClient()).auth.getUser()
  return data.user ? toIdentity(data.user) : null
}

async function supabaseTokenIdentity(token: string): Promise<Identity | null> {
  const { supabaseTokenClient } = await import('./supabase')
  const { data } = await supabaseTokenClient().auth.getUser(token)
  return data.user ? toIdentity(data.user) : null
}

export function bearerToken(authorization: string | null): string | undefined {
  const match = authorization?.match(/^Bearer(?:\s+(.*))?$/i)
  return match ? (match[1] ?? '').trim() : undefined
}

async function actorFromBearer(token: string): Promise<Actor | null> {
  if (!token) return null
  if (authMode() === 'dev') {
    const userId = readDevSession(token)
    return userId ? loadActor(db, userId) : null
  }
  const identity = await supabaseTokenIdentity(token)
  return identity ? ensureActor(db, identity) : null
}

export async function resolveActor(authorization: string | null, fromCookies: () => Promise<Actor | null>): Promise<Actor | null> {
  const token = bearerToken(authorization)
  return token === undefined ? fromCookies() : actorFromBearer(token)
}

export const currentActor = cache(async (): Promise<Actor | null> => {
  const [store, requestHeaders] = await Promise.all([cookies(), headers()])
  return resolveActor(requestHeaders.get('authorization'), async () => {
    if (authMode() === 'dev') {
      const userId = readDevSession(store.get(DEV_SESSION_COOKIE)?.value)
      return userId ? loadActor(db, userId) : null
    }
    const identity = await supabaseCookieIdentity()
    return identity ? ensureActor(db, identity) : null
  })
})
