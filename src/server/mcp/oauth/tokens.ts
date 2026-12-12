import { createHash } from 'crypto'
import { db, maybeOne, type Db } from '../../db'
import type { TokenSource } from '../auth'
import { OAUTH_REFRESH_PREFIX, OAUTH_TOKEN_PREFIX } from './config'

export function hashOAuthToken(raw: string): string {
  let token = raw
  if (token.startsWith(OAUTH_TOKEN_PREFIX)) token = token.slice(OAUTH_TOKEN_PREFIX.length)
  if (token.startsWith(OAUTH_REFRESH_PREFIX)) token = token.slice(OAUTH_REFRESH_PREFIX.length)
  return createHash('sha256').update(token).digest('base64url')
}

export interface OAuthTokenRef {
  userId: string
  clientId: string
  expiresAt: Date
}

export async function resolveOAuthToken(dbh: Db, raw: string): Promise<OAuthTokenRef | null> {
  if (!raw || typeof raw !== 'string') return null
  const hash = hashOAuthToken(raw)
  const isRefresh = raw.startsWith(OAUTH_REFRESH_PREFIX)
  const table = isRefresh ? 'oauthRefreshToken' : 'oauthAccessToken'
  const row = await maybeOne<{ userId: string; clientId: string; expiresAt: Date }>(
    dbh,
    `SELECT "userId", "clientId", "expiresAt" FROM "${table}" WHERE token = $1 AND revoked IS NULL`,
    [hash],
  )
  if (!row || row.expiresAt <= new Date()) return null
  return { userId: row.userId, clientId: row.clientId, expiresAt: row.expiresAt }
}

export function oauthTokenSource(dbh: Db = db): TokenSource {
  return {
    async resolve(raw: string) {
      if (!raw) return null
      const ref = await resolveOAuthToken(dbh, raw)
      return ref ? { userId: ref.userId, clientId: ref.clientId, expiresAt: ref.expiresAt } : null
    },
  }
}
