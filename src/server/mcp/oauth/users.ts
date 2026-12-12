import { createHmac } from 'crypto'
import { getCookies } from 'better-auth/cookies'
import { maybeOne, type Db } from '../../db'
import { getOAuthAuth, oauthOptions } from './instance'
import { OAUTH_LOGIN_SESSION_SECONDS } from './config'

export interface OAuthIdentity {
  id: string
  email: string | null
  name: string
}

function placeholderEmail(id: string): string {
  return `oauth+${id}@invalid`
}

export async function ensureOAuthUser(db: Db, identity: OAuthIdentity): Promise<void> {
  const email = identity.email ?? placeholderEmail(identity.id)
  const existing = await maybeOne<{ id: string }>(db, `SELECT id FROM "user" WHERE id = $1`, [identity.id])
  if (existing) {
    await db.query(`UPDATE "user" SET email = $2, name = $3, "updatedAt" = now() WHERE id = $1`, [identity.id, email, identity.name])
    return
  }
  await db.query(
    `INSERT INTO "user" (id, email, "emailVerified", name, "createdAt", "updatedAt")
     VALUES ($1, $2, true, $3, now(), now())`,
    [identity.id, email, identity.name],
  )
}

export async function createOAuthLoginSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const ctx = await getOAuthAuth().$context
  const row = (await ctx.internalAdapter.createSession(userId, false)) as unknown as { token: string; expiresAt: Date }
  return { token: row.token, expiresAt: row.expiresAt }
}

export function oauthSessionCookie(token: string, maxAge = OAUTH_LOGIN_SESSION_SECONDS): string {
  const { name, attributes } = getCookies(oauthOptions).sessionToken
  const signature = createHmac('sha256', oauthOptions.secret).update(token).digest('base64')
  const value = encodeURIComponent(`${token}.${signature}`)
  const parts = [`${name}=${value}`]
  parts.push(`Path=${attributes.path ?? '/'}`)
  parts.push(`Max-Age=${maxAge}`)
  if (attributes.domain) parts.push(`Domain=${attributes.domain}`)
  if (attributes.httpOnly) parts.push('HttpOnly')
  const secure = attributes.secure || name.startsWith('__Host-') || name.startsWith('__Secure-')
  if (secure) parts.push('Secure')
  if (attributes.sameSite) parts.push(`SameSite=${attributes.sameSite.charAt(0).toUpperCase() + attributes.sameSite.slice(1)}`)
  return parts.join('; ')
}

export function expiredOAuthSessionCookie(): string {
  const { name, attributes } = getCookies(oauthOptions).sessionToken
  return `${name}=; Path=${attributes.path ?? '/'}; Max-Age=0; HttpOnly; SameSite=Lax`
}

export async function clearOAuthLoginSessions(db: Db, userId: string): Promise<void> {
  await db.query(`DELETE FROM session WHERE "userId" = $1`, [userId])
}

export async function deleteOAuthAccountData(db: Db, userId: string): Promise<void> {
  for (const table of ['oauthAccessToken', 'oauthRefreshToken', 'oauthConsent', 'session']) {
    await db.query(`DELETE FROM "${table}" WHERE "userId" = $1`, [userId])
  }
  await db.query(`DELETE FROM "user" WHERE id = $1`, [userId])
}
