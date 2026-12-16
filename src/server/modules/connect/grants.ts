import { z } from 'zod'
import { CONNECTOR_COPY } from '@/lib/format'
import type { Db } from '../../db'
import { fail } from '../../errors'
import { logMcpAudit } from '../../mcp/auth'
import { approveAssistantConsent } from '../../mcp/oauth/consent'
import { getOAuthClient, listAssistantGrants } from '../../mcp/oauth/grants'
import { revokeAssistantGrant } from '../../mcp/oauth/revoke'
import { familyForClient } from './preapprovals'
import { checkPreapprovalAllowed, consumePreapproval, matchPreapproval, upsertPreapproval, PREAPPROVAL_TTL_MS, type PreapprovalFamily } from './preapprovals'
import { ASSISTANT_SCOPES, mcpResourceUrl, normalizeScopes, type AssistantScope } from '../../mcp/oauth/config'

export const connectScope = z.enum(ASSISTANT_SCOPES)

export const connectKey = z.enum(['claude', 'chatgpt', 'other'])

/** Unused grants older than this are expired: invisible in list. First token
 *  use stamps last_used_at, which lifts expiry. */
export const UNUSED_GRANT_TTL_HOURS = 24

const LIVE_GRANT_SQL = `revoked_at IS NULL AND (last_used_at IS NOT NULL OR created_at > now() - make_interval(hours => ${UNUSED_GRANT_TTL_HOURS}))`

export interface ConnectGrant {
  clientId: string
  clientName: string
  scopes: AssistantScope[]
  connectedAt: Date
  lastUsedAt: Date | null
  state: 'connected' | 'preapproved'
}

export async function listConnectGrants(db: Db, userId: string): Promise<{ grants: ConnectGrant[] }> {
  const rows = await listAssistantGrants(db, userId)
  const live = await db.query<{ clientId: string }>(
    `SELECT client_id AS "clientId" FROM assistant_grants WHERE user_id = $1 AND ${LIVE_GRANT_SQL}`, [userId])
  const liveIds = new Set(live.map((r) => r.clientId))
  const grants: ConnectGrant[] = rows.filter((r) => liveIds.has(r.clientId))
    .map((r) => ({ clientId: r.clientId, clientName: r.clientName, scopes: r.scopes, connectedAt: r.createdAt, lastUsedAt: r.lastUsedAt, state: 'connected' as const }))
  const pending = await db.query<{ family: string; scope: string; createdAt: Date }>(
    `SELECT family, scope, created_at AS "createdAt" FROM assistant_preapprovals
     WHERE user_id = $1 AND used_at IS NULL AND expires_at > now()`, [userId])
  const names: Map<string, string> = new Map(listConnectClients().clients.map((c) => [c.key, c.name]))
  for (const p of pending) {
    if (grants.some((g) => g.clientId === p.family)) continue
    grants.push({ clientId: p.family, clientName: names.get(p.family) ?? p.family,
      scopes: normalizeScopes(p.scope), connectedAt: p.createdAt, lastUsedAt: null, state: 'preapproved' })
  }
  return { grants }
}

/** In-app Allow: records a pre-approval (user + family + level, 24 h TTL).
 *  No grant row and no token until the agent completes OAuth; the consent
 *  page auto-approves within the level, single-use.
 *  The family is validated against the built-in client list — no pre-seeded
 *  oauthClient row is required (fresh lanes ship an empty table). */
export async function allowConnectGrant(db: Db, userId: string, clientKey: string, scopes: AssistantScope[]): Promise<{ preApproved: true; clientId: string; clientName: string; scopes: AssistantScope[]; expiresAt: Date }> {
  if (!scopes.length) throw fail.badRequest('Choose at least read-only access.', { reason: 'empty_scopes' })
  await checkPreapprovalAllowed(db, userId)
  const family = clientKey as PreapprovalFamily
  const known = listConnectClients().clients.find((c) => c.key === family)
  if (!known) throw fail.badRequest('Unknown assistant client.', { reason: 'invalid_client' })
  const client = await getOAuthClient(db, family)
  const offered = client ? client.scopes : [...ASSISTANT_SCOPES]
  const unknown = scopes.filter((s) => !offered.includes(s))
  if (unknown.length) throw fail.badRequest(`That assistant does not offer ${unknown.join(', ')} access.`, { reason: 'scope_not_offered' })
  await upsertPreapproval(db, userId, family, scopes.join(' '))
  return { preApproved: true as const, clientId: family, clientName: client?.clientName ?? known.name, scopes,
    expiresAt: new Date(Date.now() + PREAPPROVAL_TTL_MS) }
}

/** Consent-page auto-approve: match the live pre-approval by family, approve
 *  within its level, consume single-use. Anything else → null (manual form).
 *  Never throws. */
/** Consent-page auto-approve: match the live pre-approval by family, consume
 *  single-use FIRST (atomic check-and-set — a raced second dance loses and
 *  mints nothing), then approve within its level. Anything else → null
 *  (manual form). Fail closed with audit. Never throws. */
export async function maybeAutoApprove(db: Db, userId: string, clientId: string, oauthQuery: string | undefined, cookie: string): Promise<{ url: string } | null> {
  try {
    if (!oauthQuery) return null
    const params = new URLSearchParams(oauthQuery)
    const rawScope = params.get('scope')
    const requested = normalizeScopes(rawScope?.replace(/read-write/g, 'read write'))
    if (!requested.length) return null
    const match = await matchPreapproval(db, userId, clientId, requested.join(' '), params.get('redirect_uri'))
    if (!match) return null
    if (!(await consumePreapproval(db, userId, match.family))) return null
    try {
      return await approveAssistantConsent(db, userId, { clientId, scope: requested.join(' '), oauthQuery }, cookie)
    } catch (error) {
      await logMcpAudit(db, { grantId: clientId, userId, tool: 'oauth', command: 'connect.autoApprove',
        input: { clientId }, status: 'error', errorReason: error instanceof Error ? error.message : 'approve_failed' })
      return null
    }
  } catch {
    return null
  }
}

export async function updateConnectScopes(db: Db, userId: string, clientId: string, scopes: AssistantScope[]): Promise<{ grant: ConnectGrant }> {
  if (!scopes.length) throw fail.badRequest('Choose at least read-only access.', { reason: 'empty_scopes' })
  // Seeded or DCR-minted clients validate against their oauthClient row;
  // built-in families also work with no row (fresh lanes ship an empty table).
  const client = await getOAuthClient(db, clientId)
  if (!client && !listConnectClients().clients.some((c) => c.key === clientId)) {
    throw fail.badRequest('Unknown assistant client.', { reason: 'invalid_client' })
  }
  const offered = client ? client.scopes : [...ASSISTANT_SCOPES]
  const unknown = scopes.filter((s) => !offered.includes(s))
  if (unknown.length) throw fail.badRequest(`That assistant does not offer ${unknown.join(', ')} access.`, { reason: 'scope_not_offered' })
  const [current] = await db.query<{ scopes: string[] }>(
    `SELECT scopes FROM assistant_grants WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL`, [userId, clientId])
  if (!current) throw fail.notFound('No connection for that assistant.')
  const widening = scopes.filter((s) => !current.scopes.includes(s))
  if (widening.length) throw fail.conflict('Adding access needs the Allow screen again.', { reason: 'needs_consent' })
  await db.query(`UPDATE assistant_grants SET scopes = $3 WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL`,
    [userId, clientId, scopes])
  await logMcpAudit(db, { grantId: clientId, userId, tool: 'oauth', command: 'connect.updateScopes', input: { clientId, scopes }, status: 'ok' })
  const [row] = await db.query<{ clientName: string; connectedAt: Date; lastUsedAt: Date | null }>(
    `SELECT client_name AS "clientName", created_at AS "connectedAt", last_used_at AS "lastUsedAt"
     FROM assistant_grants WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL`, [userId, clientId])
  return { grant: { clientId, clientName: row.clientName, scopes, connectedAt: row.connectedAt, lastUsedAt: row.lastUsedAt, state: 'connected' as const } }
}

export interface DisconnectNotice { title: string; body: string }

export async function revokeConnectGrant(db: Db, userId: string, clientId: string): Promise<{ revoked: boolean; notice: DisconnectNotice | null }> {
  const { revoked } = await revokeAssistantGrant(db, userId, clientId)
  if (!revoked) return { revoked, notice: null }
  const name = await connectDisplayName(db, clientId)
  return { revoked, notice: {
    title: CONNECTOR_COPY.disconnectedTitle.replace('{name}', name),
    body: CONNECTOR_COPY.disconnectedBody.replace('{name}', name) } }
}

/** Display name for the disconnect notice: the registered client name when
 *  known, else the family name (Claude/ChatGPT/Other), else the raw id. */
async function connectDisplayName(db: Db, clientId: string): Promise<string> {
  const client = await getOAuthClient(db, clientId)
  if (client?.clientName) return client.clientName
  const family = await familyForClient(db, clientId)
  const known = family ? listConnectClients().clients.find((c) => c.key === family) : undefined
  return known?.name ?? clientId
}

export interface ConnectClient { key: 'claude' | 'chatgpt' | 'other'; name: string; mcpUrl: string; clientId: string | null; connectUrl: string | null }

export function listConnectClients(): { clients: ConnectClient[] } {
  const mcpUrl = mcpResourceUrl()
  return { clients: [
    { key: 'claude', name: 'Claude', mcpUrl, clientId: 'claude', connectUrl: null },
    { key: 'chatgpt', name: 'ChatGPT', mcpUrl, clientId: 'chatgpt', connectUrl: null },
    { key: 'other', name: 'Other', mcpUrl, clientId: 'other', connectUrl: null },
  ] }
}
