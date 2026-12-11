import { fail } from '../../errors'
import { appUrl } from '../../config'
import { logMcpAudit, MINOR_CONSENT_REQUIRED } from '../auth'
import type { Db } from '../../db'
import { OAUTH_BASE_PATH, OAUTH_CONSENT_PATH, normalizeScopes, type AssistantScope } from './config'
import { getOAuthClient } from './grants'
import { getOAuthAuth } from './instance'
import { consentBlockFor } from './minor'

export interface ConsentDecision {
  clientId: string
  scope?: string
  oauthQuery?: string
  claims?: unknown
}

async function callConsentEndpoint(cookie: string, body: Record<string, unknown>): Promise<{ url: string }> {
  const res = await getOAuthAuth().handler(
    new Request(`${appUrl()}${OAUTH_BASE_PATH}/oauth2/consent`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie,
        origin: appUrl(),
        referer: `${appUrl()}${OAUTH_CONSENT_PATH}`,
      },
      body: JSON.stringify(body),
    }),
  )
  const payload = (await res.json().catch(() => null)) as { redirect?: boolean; url?: string } | null
  if (!res.ok || !payload || payload.redirect !== true || typeof payload.url !== 'string') {
    throw fail.badRequest('Consent did not complete. Start again from your assistant app.', { reason: 'consent_failed' })
  }
  return { url: payload.url }
}

function effectiveScopes(decision: ConsentDecision, registered: AssistantScope[]): AssistantScope[] {
  let scopes: AssistantScope[]
  const hint = decision.oauthQuery ? normalizeScopes(new URLSearchParams(decision.oauthQuery).get('scope')) : []
  if (decision.scope) {
    scopes = normalizeScopes(decision.scope)
  } else if (decision.oauthQuery) {
    const requested = new URLSearchParams(decision.oauthQuery).get('scope')
    scopes = requested ? normalizeScopes(requested) : registered
  } else {
    scopes = registered
  }
  return scopes.filter((s) => registered.includes(s) && (!hint.length || hint.includes(s)))
}

export async function approveAssistantConsent(
  db: Db,
  userId: string,
  decision: ConsentDecision,
  cookie: string,
): Promise<{ url: string }> {
  const input = { clientId: decision.clientId, scope: decision.scope ?? null }
  const block = await consentBlockFor(db, userId)
  if (block.blocked) {
    await logMcpAudit(db, {
      grantId: decision.clientId,
      userId,
      tool: 'oauth',
      command: 'consent.approve',
      input,
      status: 'denied',
      errorReason: block.reason,
    })
    if (block.reason === 'setup_required') {
      throw fail.forbidden('Finish setting up your account before connecting an assistant.', { reason: 'setup_required' })
    }
    throw fail.forbidden('Assistant access needs an adult account.', { reason: MINOR_CONSENT_REQUIRED })
  }
  const client = await getOAuthClient(db, decision.clientId)
  if (!client) throw fail.badRequest('Unknown assistant client.', { reason: 'invalid_client' })
  const { url } = await callConsentEndpoint(cookie, {
    accept: true,
    scope: decision.scope,
    claims: decision.claims,
    oauth_query: decision.oauthQuery,
  })
  const scopes = effectiveScopes(decision, client.scopes)
  await db.query(
    `INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles)
     VALUES ($1, $2, $3, $4, '{}')
     ON CONFLICT (user_id, client_id)
     DO UPDATE SET client_name = EXCLUDED.client_name, scopes = EXCLUDED.scopes, roles = '{}', revoked_at = NULL`,
    [userId, client.clientId, client.clientName, scopes],
  )
  await logMcpAudit(db, {
    grantId: client.clientId,
    userId,
    tool: 'oauth',
    command: 'consent.approve',
    input: { ...input, scopes },
    status: 'ok',
  })
  return { url }
}

export async function denyAssistantConsent(
  db: Db,
  userId: string,
  decision: ConsentDecision,
  cookie: string,
): Promise<{ url: string }> {
  const block = await consentBlockFor(db, userId)
  const { url } = await callConsentEndpoint(cookie, { accept: false, oauth_query: decision.oauthQuery })
  await logMcpAudit(db, {
    grantId: decision.clientId,
    userId,
    tool: 'oauth',
    command: 'consent.deny',
    input: { clientId: decision.clientId },
    status: 'denied',
    errorReason: block.blocked ? block.reason : 'user_denied',
  })
  return { url }
}
