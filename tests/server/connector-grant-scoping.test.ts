import { randomBytes } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { authorizeMcpTool, verifyToken } from '@/server/mcp/auth'
import { approveAssistantConsent } from '@/server/mcp/oauth/consent'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { revokeAssistantGrant } from '@/server/mcp/oauth/revoke'
import { hashOAuthToken, oauthTokenSource } from '@/server/mcp/oauth/tokens'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import {
  TEST_ORIGIN,
  authorizeQuery,
  loggedInCookie,
  oauthCall,
  pkce,
  registeredClient,
} from './mcp-oauth-helpers'

beforeEach(async () => {
  dropOAuthAuthCache()
  await resetDb()
})

const CALLBACK = 'https://client.example.com/callback'
const RESOURCE = `${TEST_ORIGIN}/api/mcp`

/** Full DCR → authorize → Allow → code → token round trip for one agent. */
async function tokenFor(userId: string, cookie: string, clientId: string, scope: string): Promise<string> {
  const { verifier, challenge } = pkce()
  const authRes = await oauthCall(
    `/oauth2/authorize?${authorizeQuery({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: RESOURCE,
      state: 'two-agent',
    })}`,
    { cookie },
  )
  expect(authRes.status).toBe(302)
  const oauthQuery = new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN).search.slice(1)
  const { url } = await approveAssistantConsent(db, userId, { clientId, oauthQuery }, cookie)
  const code = new URL(url).searchParams.get('code')
  expect(code).toBeTruthy()
  const tokenRes = await oauthCall('/oauth2/token', {
    form: {
      grant_type: 'authorization_code',
      code: code!,
      redirect_uri: CALLBACK,
      client_id: clientId,
      code_verifier: verifier,
      resource: RESOURCE,
    },
  })
  expect(tokenRes.status).toBe(200)
  return (tokenRes.json as { access_token: string }).access_token
}

describe('two-agent grant scoping (connector v4)', () => {
  it('binds each token to its own grant: read-only A is refused writes, B succeeds, revoke is per-agent', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientA = await registeredClient({ name: 'Claude' })
    const clientB = await registeredClient({ name: 'ChatGPT' })
    // A connects first, read-only; B connects later with read+write (B's grant is newest).
    const tokenA = await tokenFor(user.userId, cookie, clientA, 'read offline_access')
    const tokenB = await tokenFor(user.userId, cookie, clientB, 'read write offline_access')
    const src = oauthTokenSource(db)

    // 1. Scope + identity follow the calling token's grant, not the newest grant.
    const verifiedA = await verifyToken(db, tokenA, src)
    expect(verifiedA).toMatchObject({ userId: user.userId, clientId: clientA, scopes: ['read'] })
    const verifiedB = await verifyToken(db, tokenB, src)
    expect(verifiedB).toMatchObject({ userId: user.userId, clientId: clientB, scopes: ['read', 'write'] })

    // 2. Read-only A is refused every write incl. messages.send; B's writes pass the gate.
    await expect(
      authorizeMcpTool(db, verifiedA!, { tool: 'probe', command: 'messages.send', scopes: ['write'] }),
    ).rejects.toMatchObject({ code: 'forbidden', details: expect.objectContaining({ reason: 'insufficient_scope' }) })
    await expect(
      authorizeMcpTool(db, verifiedB!, { tool: 'probe', command: 'messages.send', scopes: ['write'] }),
    ).resolves.toMatchObject({ grantId: expect.anything() })

    // 3. last_used_at lands on the calling agent's grant only.
    await db.query(`UPDATE assistant_grants SET last_used_at = NULL WHERE user_id = $1`, [user.userId])
    await verifyToken(db, tokenA, src)
    const stamps = await db.query<{ clientId: string; used: Date | null }>(
      `SELECT client_id AS "clientId", last_used_at AS used FROM assistant_grants WHERE user_id = $1`,
      [user.userId],
    )
    expect(stamps.find((r) => r.clientId === clientA)?.used).toBeInstanceOf(Date)
    expect(stamps.find((r) => r.clientId === clientB)?.used).toBeNull()

    // 4. Revoking B cuts B off at once and leaves A untouched.
    await revokeAssistantGrant(db, user.userId, clientB)
    expect(await verifyToken(db, tokenB, src)).toBeNull()
    expect(await verifyToken(db, tokenA, src)).toMatchObject({ clientId: clientA, scopes: ['read'] })
  })

  it('returns 401 with no fallback when the calling grant is missing or revoked', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientA = await registeredClient({ name: 'Claude' })
    const ghost = await registeredClient({ name: 'Ghost' })
    const tokenA = await tokenFor(user.userId, cookie, clientA, 'read offline_access')
    const src = oauthTokenSource(db)

    // Valid token for a registered client that never consented: no grant → 401, never A's scopes.
    const [row] = await db.query<Record<string, unknown>>(`SELECT * FROM "oauthAccessToken" WHERE token = $1`, [
      hashOAuthToken(tokenA),
    ])
    const ghostRaw = `vamo_at_${randomBytes(24).toString('base64url')}`
    const asJson = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v))
    await db.query(
      `INSERT INTO "oauthAccessToken" (id, token, "userId", "clientId", "expiresAt", scopes, resources, "createdAt") VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
      [`ghost_${randomBytes(16).toString('hex')}`, hashOAuthToken(ghostRaw), row.userId, ghost, row.expiresAt, asJson(row.scopes), asJson(row.resources)],
    )
    expect(await verifyToken(db, ghostRaw, src)).toBeNull()

    // Revoked grant → 401, no fallback to any other grant.
    const clientB = await registeredClient({ name: 'ChatGPT' })
    const tokenB = await tokenFor(user.userId, cookie, clientB, 'read write offline_access')
    await revokeAssistantGrant(db, user.userId, clientB)
    expect(await verifyToken(db, tokenB, src)).toBeNull()
    // And the surviving grant still verifies on its own token.
    expect(await verifyToken(db, tokenA, src)).toMatchObject({ clientId: clientA })
  })
})
