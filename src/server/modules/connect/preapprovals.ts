import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import { fail } from '../../errors'
import { logMcpAudit } from '../../mcp/auth'
import { normalizeScopes, type AssistantScope } from '../../mcp/oauth/config'
import { getOAuthClient } from '../../mcp/oauth/grants'
import { consentBlockFor } from '../../mcp/oauth/minor'

// In-app pre-approval (option iii): Allow records intent for (user, client
// FAMILY); the consent page auto-approves only when the OAuth client arriving
// later matches the family by REGISTERED REDIRECT HOST — never by a free
// DCR client_id/name. 'other' has no allowlist and never auto-approves.

export const PREAPPROVAL_FAMILIES = ['claude', 'chatgpt', 'other'] as const
export type PreapprovalFamily = (typeof PREAPPROVAL_FAMILIES)[number]

export const PREAPPROVAL_TTL_MS = 24 * 60 * 60 * 1000

// Verified against third-party integration docs (casdoor.ai MCP redirect-URI
// survey): Claude connectors call back to https://claude.ai/api/mcp/auth_callback;
// ChatGPT uses https://chatgpt.com/connector_platform_oauth_redirect or
// https://chatgpt.com/connector/oauth/<id>. TO-VERIFY against Anthropic/OpenAI
// official docs before ship — the mechanism (exact host match) stands regardless.
const FAMILY_HOSTS: Record<PreapprovalFamily, string[]> = {
  claude: ['claude.ai'],
  chatgpt: ['chatgpt.com'],
  other: [],
}

const hostOf = (uri: string): string | null => {
  try {
    return new URL(uri).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** Exact-host match of a redirect URI against the family allowlist. */
export function familyForRedirectUri(uri: string): PreapprovalFamily | null {
  const host = hostOf(uri)
  if (!host) return null
  for (const family of PREAPPROVAL_FAMILIES) {
    if (FAMILY_HOSTS[family].includes(host)) return family
  }
  return null
}

const scopeSet = (scope: string): Set<string> => new Set(normalizeScopes(scope.replace(/read-write/g, 'read write')))

/** Refuses minors (and unfinished setups) at intent time, so a minor never
 *  shows a Connected they cannot complete. The consent layer still enforces. */
export async function checkPreapprovalAllowed(db: Db, userId: string): Promise<void> {
  const block = await consentBlockFor(db, userId)
  if (!block.blocked) return
  await logMcpAudit(db, {
    grantId: null,
    userId,
    tool: 'oauth',
    command: 'preapproval.refused',
    input: { reason: block.reason },
    status: 'denied',
    errorReason: block.reason,
  })
  if (block.reason === 'setup_required') {
    throw fail.forbidden('Finish setting up your account before connecting an assistant.', { reason: 'setup_required' })
  }
  throw fail.forbidden('Assistant access needs an adult account.', { reason: 'minor_consent_required' })
}

export async function upsertPreapproval(db: Db, userId: string, family: PreapprovalFamily, scope: string): Promise<void> {
  const scopes = [...scopeSet(scope)] as AssistantScope[]
  await db.query(
    `INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at)
     VALUES ($1, $2, $3, $4::timestamptz, NULL)
     ON CONFLICT (user_id, family)
     DO UPDATE SET scope = EXCLUDED.scope, expires_at = EXCLUDED.expires_at, used_at = NULL`,
    [userId, family, scopes.join(' '), new Date(Date.now() + PREAPPROVAL_TTL_MS).toISOString()],
  )
  await logMcpAudit(db, {
    grantId: family,
    userId,
    tool: 'oauth',
    command: 'preapproval.create',
    input: { family, scopes },
    status: 'ok',
  })
}

export interface PreapprovalMatch {
  family: PreapprovalFamily
  scopes: AssistantScope[]
}

/**
 * Match a live pre-approval for an arriving OAuth client: same signed-in user,
 * the request's OWN redirect_uri (exact-registered, exact-host family), a live
 * row (unused, unexpired), and every requested scope within the approved level.
 * ANY miss returns null (caller shows the normal consent page). Binding to the
 * request URI — never to any-registered — stops a dual-registered client
 * ([claude.ai, evil.com]) laundering an approved family onto evil.com.
 */
export async function matchPreapproval(
  db: Db,
  userId: string,
  clientId: string,
  requestedScope: string | null,
  requestRedirectUri: string | null,
): Promise<PreapprovalMatch | null> {
  if (!requestRedirectUri) return null
  const client = await getOAuthClient(db, clientId)
  if (!client) return null
  if (!client.redirectUris.includes(requestRedirectUri)) return null
  const family = familyForRedirectUri(requestRedirectUri)
  if (!family) return null
  // Lazy prune: drop this user's dead rows on every read — no sweeper job.
  await db.query(`DELETE FROM assistant_preapprovals WHERE user_id = $1 AND (used_at IS NOT NULL OR expires_at <= $2::timestamptz)`,
    [userId, businessNow()])
  const [row] = await db.query<{ family: string; scope: string }>(
    `SELECT family, scope FROM assistant_preapprovals
     WHERE user_id = $1 AND family = $2 AND used_at IS NULL AND expires_at > $3::timestamptz`,
    [userId, family, businessNow()],
  )
  if (!row) return null
  const approved = scopeSet(row.scope)
  const requested = requestedScope ? scopeSet(requestedScope) : new Set<string>()
  for (const s of requested) if (!approved.has(s)) return null
  return { family: row.family as PreapprovalFamily, scopes: [...approved] as AssistantScope[] }
}

/** Single-use check-and-set: concurrent double-consume lets exactly one win. */
export async function consumePreapproval(db: Db, userId: string, family: PreapprovalFamily): Promise<boolean> {
  const [row] = await db.query<{ family: string }>(
    `UPDATE assistant_preapprovals SET used_at = now()
     WHERE user_id = $1 AND family = $2 AND used_at IS NULL AND expires_at > $3::timestamptz
     RETURNING family`,
    [userId, family, businessNow()],
  )
  if (!row) return false
  await logMcpAudit(db, {
    grantId: family,
    userId,
    tool: 'oauth',
    command: 'preapproval.consume',
    input: { family },
    status: 'ok',
  })
  return true
}

/** Delete a user's pre-approval rows (Disconnect path burns them with tokens). */
export async function deletePreapprovals(db: Db, userId: string, family?: PreapprovalFamily): Promise<void> {
  await db.query(
    family
      ? `DELETE FROM assistant_preapprovals WHERE user_id = $1 AND family = $2`
      : `DELETE FROM assistant_preapprovals WHERE user_id = $1`,
    family ? [userId, family] : [userId],
  )
}

/** Reserved assistant names: only a client whose every redirect host is a
 *  family host (claude.ai / chatgpt.com) may use them. Anything else calling
 *  itself Claude/ChatGPT (or close variants) is refused at registration. */
export const RESERVED_CLIENT_NAME_RE = /claude|anthropic|chatgpt|openai/i

const FAMILY_HOST_SET = new Set(['claude.ai', 'chatgpt.com'])

export function clientNameAllowed(name: string | null | undefined, redirectUris: unknown): boolean {
  if (!name || !RESERVED_CLIENT_NAME_RE.test(name.trim())) return true
  if (!Array.isArray(redirectUris) || !redirectUris.length) return false
  return redirectUris.every((u) => typeof u === 'string' && FAMILY_HOST_SET.has(hostOf(u) ?? ''))
}

/** Map a grant clientId to its pre-approval family via registered redirect host.
 *  With no oauthClient row (fresh lanes ship an empty table), a family-named
 *  grant id maps to its own family so Disconnect stays scoped instead of
 *  burning every pre-approval. */
export async function familyForClient(db: Db, clientId: string): Promise<PreapprovalFamily | null> {
  const client = await getOAuthClient(db, clientId)
  if (!client) {
    return (PREAPPROVAL_FAMILIES as readonly string[]).includes(clientId)
      ? (clientId as PreapprovalFamily)
      : null
  }
  for (const uri of client.redirectUris) {
    const family = familyForRedirectUri(uri)
    if (family) return family
  }
  return null
}
