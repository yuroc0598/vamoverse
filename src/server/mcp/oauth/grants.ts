import type { Db } from '../../db'
import type { AssistantScope } from './config'
import { normalizeScopes } from './config'

export interface ConnectedAssistant {
  clientId: string
  clientName: string
  scopes: AssistantScope[]
  createdAt: Date
  lastUsedAt: Date | null
}

export async function listAssistantGrants(db: Db, userId: string): Promise<ConnectedAssistant[]> {
  const rows = await db.query<{ clientId: string; clientName: string; scopes: string[]; createdAt: Date; lastUsedAt: Date | null }>(
    `SELECT client_id AS "clientId", client_name AS "clientName", scopes,
            created_at AS "createdAt", last_used_at AS "lastUsedAt"
       FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at, client_id`,
    [userId],
  )
  return rows.map((row) => ({
    clientId: row.clientId,
    clientName: row.clientName,
    scopes: normalizeScopes(row.scopes),
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  }))
}

export interface OAuthClientView {
  clientId: string
  clientName: string
  scopes: AssistantScope[]
  redirectUris: string[]
}

export async function getOAuthClient(db: Db, clientId: string): Promise<OAuthClientView | null> {
  const [row] = await db.query<{ clientId: string; name: string | null; scopes: unknown; redirectUris: unknown; disabled: boolean | null }>(
    `SELECT "clientId", name, scopes, "redirectUris", disabled FROM "oauthClient" WHERE "clientId" = $1`,
    [clientId],
  )
  if (!row || row.disabled) return null
  const scopes = normalizeScopes(Array.isArray(row.scopes) ? row.scopes.filter((s): s is string => typeof s === 'string') : [])
  return {
    clientId: row.clientId,
    clientName: row.name?.trim() || row.clientId,
    scopes,
    redirectUris: Array.isArray(row.redirectUris) ? row.redirectUris.filter((u): u is string => typeof u === 'string') : [],
  }
}
