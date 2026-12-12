import { createHash } from 'node:crypto'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { db as defaultDb, type Db } from '../db'
import { fail } from '../errors'
import { newId } from '../ids'
import { loadActor, type Actor } from '../modules/users/accounts'
import { ageOn, effectiveBirthDate } from '../modules/users/players'

export type McpScope = 'read' | 'write'
export type McpRole = 'coach' | 'player' | 'parent' | 'hitter'

export interface McpGrant {
  clientId: string
  clientName: string
  scopes: McpScope[]
  roles: McpRole[]
}

export interface VerifiedToken {
  sub: string
  userId: string
  clientId: string
  clientName: string | null
  scopes: McpScope[]
  roles: McpRole[]
  providerId: string | null
  expiresAt: Date
}

/** Token-source boundary: resolves a raw bearer to a user without touching grants or roles.
 *  The default reads auth_sessions access_hash rows; a Better Auth token store swaps in here.
 *  OAuth sources also return the token's clientId so the grant match is per-agent, never per-user. */
export interface TokenSource {
  resolve(raw: string): Promise<{ userId: string; expiresAt: Date; clientId?: string } | null>
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

export const accessHashTokenSource = (dbh: Db = defaultDb): TokenSource => ({
  async resolve(raw: string) {
    if (!raw) return null
    const [row] = await dbh.query<{ userId: string; expiresAt: Date }>(
      `SELECT user_id AS "userId", access_expires_at AS "expiresAt" FROM auth_sessions
       WHERE access_hash = $1 AND revoked_at IS NULL AND access_expires_at > now()`,
      [sha256(raw)],
    )
    return row ? { userId: row.userId, expiresAt: new Date(row.expiresAt) } : null
  },
})

/** Clearly-named test helper: the app-session source stays available for tests that need
 *  session tokens; production route traffic uses the OAuth token source. */
export const sessionTokenSourceForTests = accessHashTokenSource

const asScope = (s: string): McpScope | null => (s === 'read' || s === 'write' ? s : null)
const asRole = (s: string): McpRole | null =>
  s === 'coach' || s === 'player' || s === 'parent' || s === 'hitter' ? s : null

async function activeGrant(dbh: Db, userId: string, clientId?: string | null): Promise<McpGrant | null> {
  const [row] = clientId
    ? await dbh.query<{ clientId: string; clientName: string; scopes: string[]; roles: string[] }>(
      `SELECT client_id AS "clientId", client_name AS "clientName", scopes, roles FROM assistant_grants
       WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL`,
      [userId, clientId],
    )
    : await dbh.query<{ clientId: string; clientName: string; scopes: string[]; roles: string[] }>(
      `SELECT client_id AS "clientId", client_name AS "clientName", scopes, roles FROM assistant_grants
       WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC, client_id DESC LIMIT 1`,
      [userId],
    )
  if (!row) return null
  return {
    clientId: row.clientId,
    clientName: row.clientName,
    scopes: row.scopes.map(asScope).filter((s): s is McpScope => s !== null),
    roles: row.roles.map(asRole).filter((r): r is McpRole => r !== null),
  }
}

export async function computedRoles(dbh: Db, actor: Actor): Promise<McpRole[]> {
  const roles: McpRole[] = []
  const [provider] = actor.providerId
    ? await dbh.query<{ coaching: boolean; hitting: boolean }>(
      `SELECT offers_coaching AS coaching, offers_hitting AS hitting FROM providers WHERE user_id = $1`,
      [actor.userId],
    )
    : []
  if (provider?.coaching) roles.push('coach')
  if (provider?.hitting) roles.push('hitter')
  const [plays] = await dbh.query<{ plays: boolean | null }>(`SELECT plays_tennis AS plays FROM users WHERE id = $1`, [actor.userId])
  if (plays?.plays) roles.push('player')
  const [kid] = await dbh.query<{ one: number }>(
    `SELECT 1 AS one FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL LIMIT 1`, [actor.userId])
  if (kid) roles.push('parent')
  return roles
}

/** Validates a raw bearer end to end. Returns null for anything invalid/expired — never throws for bad tokens.
 *  An agent token is matched to its own (user_id, client_id) grant only: no live grant → 401,
 *  never another agent's scopes. A user whose grants are all revoked is cut off entirely (null → 401);
 *  a user who never granted gets empty scopes (downstream scope checks → 403). */
export async function verifyToken(
  dbh: Db,
  raw: string,
  source?: TokenSource,
): Promise<VerifiedToken | null> {
  const resolved = await (source ?? accessHashTokenSource(dbh)).resolve(raw)
  if (!resolved) return null
  const actor = await loadActor(dbh, resolved.userId)
  if (!actor) return null
  const grant = await activeGrant(dbh, actor.userId, resolved.clientId ?? null)
  if (!grant) {
    if (resolved.clientId) return null
    const [revoked] = await dbh.query<{ one: number }>(
      `SELECT 1 AS one FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NOT NULL LIMIT 1`, [actor.userId])
    if (revoked) return null
  } else {
    await dbh.query(`UPDATE assistant_grants SET last_used_at = now() WHERE user_id = $1 AND client_id = $2`, [actor.userId, grant.clientId])
  }
  return {
    sub: actor.userId,
    userId: actor.userId,
    clientId: grant?.clientId ?? '',
    clientName: grant?.clientName ?? null,
    scopes: grant?.scopes ?? [],
    roles: grant && grant.roles.length ? grant.roles : await computedRoles(dbh, actor),
    providerId: actor.providerId,
    expiresAt: resolved.expiresAt,
  }
}

export const MINOR_CONSENT_REQUIRED = 'minor_consent_required'

/** Actor-layer age gate (consent-time rule lives with issuance; the token path stays age-free).
 *  Throws 403 minor_consent_required when the actor is a minor. */
export async function assertAdultMcpActor(dbh: Db, actor: Actor): Promise<void> {
  if (!actor.adultConfirmed) throw fail.forbidden('Assistant access needs an adult account.', { reason: MINOR_CONSENT_REQUIRED })
  const [player] = await dbh.query<{ guardian: string | null; birthDate: string | null; birthYear: number | null }>(
    `SELECT guardian_user_id AS guardian, birth_date AS "birthDate", birth_year AS "birthYear" FROM players WHERE id = $1`, [actor.playerId])
  if (!player || player.guardian) throw fail.forbidden('Assistant access needs an adult account.', { reason: MINOR_CONSENT_REQUIRED })
  const born = player && effectiveBirthDate(player)
  if (born) {
    const today = new Date().toISOString().slice(0, 10)
    if (ageOn(born, today) < 18) throw fail.forbidden('Assistant access needs an adult account.', { reason: MINOR_CONSENT_REQUIRED })
  }
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  return `{${Object.keys(value as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`
}

export type AuditStatus = 'ok' | 'denied' | 'error'

export async function logMcpAudit(
  dbh: Db,
  entry: { grantId?: string | null; userId: string; tool: string; command?: string; input?: unknown; status: AuditStatus; errorReason?: string | null },
): Promise<void> {
  await dbh.query(
    `INSERT INTO assistant_audit_log (id, grant_id, user_id, tool, command, input_hash, status, error_reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [newId('asm'), entry.grantId ?? null, entry.userId, entry.tool, entry.command ?? '', sha256(canonicalJson(entry.input ?? null)), entry.status, entry.errorReason ?? null],
  )
}

export type AuthedRequest = Request & { auth?: AuthInfo & { userId: string } }

export interface ToolCall {
  tool: string
  command?: string
  input?: unknown
  scopes: McpScope[]
}

/** Shared deps every tool set receives from the route. Tool sets export
 *  `registerXTools(server: McpServer, deps: ToolDeps): void` and the route calls each one. */
export interface ToolDeps {
  db: Db
  draftSecret: string
}

/** Resolves the active grant key (client_id; the audit row's user_id disambiguates) or null when no grant exists. */
export async function activeGrantKey(dbh: Db, userId: string): Promise<string | null> {
  const [row] = await dbh.query<{ clientId: string }>(
    `SELECT client_id AS "clientId" FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC, client_id DESC LIMIT 1`,
    [userId],
  )
  return row?.clientId ?? null
}

/** Shared per-tool outcome logger for TOOLS-A/B handlers (ok + error paths; denials go through authorizeMcpTool). */
export async function logToolCall(
  dbh: Db,
  verified: Pick<VerifiedToken, 'userId'>,
  call: { tool: string; command?: string; input?: unknown },
  status: AuditStatus,
  errorReason?: string,
): Promise<void> {
  await logMcpAudit(dbh, {
    grantId: await activeGrantKey(dbh, verified.userId),
    userId: verified.userId,
    tool: call.tool,
    command: call.command,
    input: call.input,
    status,
    errorReason,
  })
}

/** Shared per-tool scope gate for TOOLS-A/B handlers: throws 403 insufficient_scope (and audits the
 *  denial) unless the token's grant carries every required scope. Returns the grant key for the allow path. */
export async function authorizeMcpTool(dbh: Db, verified: VerifiedToken, call: ToolCall): Promise<{ grantId: string | null }> {
  const missing = call.scopes.filter((s) => !verified.scopes.includes(s))
  if (missing.length) {
    await logToolCall(dbh, verified, call, 'denied', `missing_scope:${missing.join(',')}`)
    throw fail.forbidden('This assistant is not authorized for that action.', { reason: 'insufficient_scope' })
  }
  return { grantId: await activeGrantKey(dbh, verified.userId) }
}

/** mcp-handler verifyToken adapter: maps VerifiedToken onto AuthInfo. Returns undefined for bad tokens (→401).
 *  Pass a TokenSource (e.g. AUTH-IMPL's oauthTokenSource) to accept non-session tokens; default is auth_sessions. */
export const verifyAdapter =
  (dbh: Db = defaultDb, source?: TokenSource) =>
    async (req: Request, bearer?: string): Promise<(AuthInfo & { userId: string }) | undefined> => {
      if (!bearer) return undefined
      const verified = await verifyToken(dbh, bearer, source)
      if (!verified) return undefined
      return {
        token: bearer,
        clientId: verified.clientId,
        scopes: verified.scopes,
        expiresAt: Math.floor(verified.expiresAt.getTime() / 1000),
        userId: verified.userId,
      }
    }
