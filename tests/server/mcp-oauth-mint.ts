import { db } from '@/server/db'
import { newId } from '@/server/ids'
import type { Actor } from '@/server/modules/users/accounts'
import { approveAssistantConsent } from '@/server/mcp/oauth/consent'
import { hashOAuthToken } from '@/server/mcp/oauth/tokens'
import {
  TEST_ORIGIN,
  authorizeQuery,
  loggedInCookie,
  oauthCall,
  pkce,
  registeredClient,
} from './mcp-oauth-helpers'

const CALLBACK = 'https://client.example.com/callback'
export const MCP_RESOURCE = `${TEST_ORIGIN}/api/mcp`

/** Mints a real OAuth access token through DCR → authorize → consent → code → token.
 *  `shape` rewrites the flow-created grant row in place (no second row, no ordering ties). */
export async function mintOAuthToken(user: Actor, scope = 'read write', shape?: { name?: string; roles?: string[]; scopes?: string[] }): Promise<{ token: string; clientId: string }> {
  const cookie = await loggedInCookie(user)
  const clientId = await registeredClient()
  const { verifier, challenge } = pkce()
  const query = authorizeQuery({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CALLBACK,
    scope,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: MCP_RESOURCE,
    state: 'x',
  })
  const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
  if (authRes.status !== 302) throw new Error(`authorize failed (${authRes.status}): ${authRes.text}`)
  const oauthQuery = new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN).search.slice(1)
  const { url } = await approveAssistantConsent(db, user.userId, { clientId, oauthQuery }, cookie)
  const code = new URL(url).searchParams.get('code')
  if (!code) throw new Error(`no code in ${url}`)
  const tokenRes = await oauthCall('/oauth2/token', {
    form: {
      grant_type: 'authorization_code',
      code,
      redirect_uri: CALLBACK,
      client_id: clientId,
      code_verifier: verifier,
      resource: MCP_RESOURCE,
    },
  })
  if (tokenRes.status !== 200) throw new Error(`token failed (${tokenRes.status}): ${tokenRes.text}`)
  const token = (tokenRes.json as { access_token: string }).access_token
  if (shape) {
    await db.query(
      `UPDATE assistant_grants SET client_name = COALESCE($3, client_name), roles = COALESCE($4, roles), scopes = COALESCE($5, scopes) WHERE user_id = $1 AND client_id = $2`,
      [user.userId, clientId, shape.name ?? null, shape.roles ?? null, shape.scopes ?? null],
    )
  }
  return { token, clientId }
}

/** Directly issues an OAuth access token for users who cannot pass consent (minors).
 *  Bypasses the flow only because consent itself refuses them; the token row is real. */
export async function minorOAuthToken(kid: Actor): Promise<{ token: string; clientId: string }> {
  const clientId = await registeredClient({ name: 'Minor Test' })
  await db.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [kid.userId, 'Kid', kid.email])
  const raw = `vamo_at_minor_${kid.userId.replace(/\W/g, '').slice(-12)}`
  await db.query(
    `INSERT INTO "oauthAccessToken" (id, token, "clientId", "userId", "expiresAt", "createdAt", scopes) VALUES ($1, $2, $3, $4, now() + interval '1 hour', now(), '["read"]')`,
    [newId('ath'), hashOAuthToken(raw), clientId, kid.userId],
  )
  await db.query(`INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, $2, 'Minor Test', '{read}', '{player}')`, [kid.userId, clientId])
  return { token: raw, clientId }
}
