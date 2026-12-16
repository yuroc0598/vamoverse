import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { approveAssistantConsent } from '@/server/mcp/oauth/consent'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { authorizeQuery, loggedInCookie, oauthCall, pkce, registeredClient, TEST_ORIGIN } from './mcp-oauth-helpers'
import { allowConnectGrant, maybeAutoApprove } from '@/server/modules/connect/grants'

beforeEach(async () => {
  dropOAuthAuthCache()
  await resetDb()
})
afterEach(() => { vi.unstubAllEnvs() })

const on = () => vi.stubEnv('VAMO_CONNECTOR', '1')

async function seedClient(clientId: string, name: string, scopes: string[] = ['read', 'write'], redirectUris: string[] = []) {
  await db.query(
    `INSERT INTO "oauthClient" ("id", "clientId", "redirectUris", "name", "scopes") VALUES ($1, $2, $3, $4, $5)`,
    [`oc_${clientId}`, clientId, JSON.stringify(redirectUris), name, JSON.stringify(scopes)])
}

async function authorizeQueryFor(cookie: string, clientId: string, scope: string, redirectUri = 'https://client.example.com/callback'): Promise<string> {
  const { challenge } = pkce()
  const query = authorizeQuery({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope,
    code_challenge: challenge, code_challenge_method: 'S256', resource: `${TEST_ORIGIN}/api/mcp`,
  })
  const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
  return new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN).search.slice(1)
}

async function seedGrant(userId: string, clientId: string, name: string, scopes: string[] = ['read', 'write']) {
  await db.query(
    `INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, $2, $3, $4, '{}')`,
    [userId, clientId, name, scopes])
}

describe('connect.*', () => {
  it('refuses while the flag is off', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '0')
    const maya = await makeUser('Maya Chen')
    await expect(as(maya)('connect.list', {})).rejects.toMatchObject({ details: { reason: 'connector_off' } })
  })

  it('lists only the viewer’s own grants', async () => {
    on()
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Park')
    await seedGrant(maya.userId, 'claude', 'Claude', ['read', 'write'])
    const mine = await as(maya)('connect.list', {})
    expect(mine.grants).toHaveLength(1)
    expect(mine.grants[0]).toMatchObject({ clientId: 'claude', clientName: 'Claude', scopes: ['read', 'write'] })
    expect(mine.grants[0].connectedAt).toBeInstanceOf(Date)
    expect(await as(sam)('connect.list', {})).toEqual({ grants: [] })
  })

  it('narrows a level at once but refuses widening without the Allow screen', async () => {
    on()
    const maya = await makeUser('Maya Chen')
    await seedClient('claude', 'Claude', ['read', 'write'], ['https://claude.ai/api/mcp/auth_callback'])
    await seedGrant(maya.userId, 'claude', 'Claude', ['read', 'write'])
    const done = await as(maya)('connect.updateScopes', { clientId: 'claude', scopes: ['read'] })
    expect(done.grant.scopes).toEqual(['read'])
    await expect(as(maya)('connect.updateScopes', { clientId: 'claude', scopes: ['read', 'write'] }))
      .rejects.toMatchObject({ details: { reason: 'needs_consent' } })
    await expect(as(maya)('connect.updateScopes', { clientId: 'nope', scopes: ['read'] }))
      .rejects.toMatchObject({ details: { reason: 'invalid_client' } })
  })

  it('narrows scopes on a DCR-minted client id (black-box OAuth flow)', async () => {
    on()
    const maya = await makeUser('Maya Chen')
    const dcr = await registeredClient()
    await seedGrant(maya.userId, dcr, 'Test Assistant', ['read', 'write'])
    const done = await as(maya)('connect.updateScopes', { clientId: dcr, scopes: ['read'] })
    expect(done.grant.scopes).toEqual(['read'])
    expect(done.grant.clientName).toBe('Test Assistant')
  })

  it('disconnects at once and reports repeat revokes', async () => {
    on()
    const maya = await makeUser('Maya Chen')
    await seedGrant(maya.userId, 'claude', 'Claude')
    expect(await as(maya)('connect.revoke', { clientId: 'claude' })).toEqual({ revoked: true,
      notice: { title: 'Claude disconnected', body: 'Access revoked — Claude can no longer reach your account.' } })
    expect(await as(maya)('connect.list', {})).toEqual({ grants: [] })
    expect(await as(maya)('connect.revoke', { clientId: 'claude' })).toEqual({ revoked: false, notice: null })
  })

  it('revoke names an unregistered client by its raw id', async () => {
    on()
    const maya = await makeUser('Maya Chen')
    await seedGrant(maya.userId, 'ghost-9', 'Ghost')
    expect(await as(maya)('connect.revoke', { clientId: 'ghost-9' })).toEqual({ revoked: true,
      notice: { title: 'ghost-9 disconnected', body: 'Access revoked — ghost-9 can no longer reach your account.' } })
  })

  it('lists the addable agents without hardcoding', async () => {
    on()
    const maya = await makeUser('Maya Chen')
    const { clients } = await as(maya)('connect.clients', {})
    expect(clients.map((c) => c.key)).toEqual(['claude', 'chatgpt', 'other'])
    for (const c of clients) expect(c.mcpUrl).toMatch(/\/api\/mcp$/)
  })

  it('never widens a grant past the authorize hint, even by direct POST', async () => {
    const user = await makeUser('Maya Chen')
    const cookie = await loggedInCookie(user)
    const clientId = await registeredClient()
    const { challenge } = pkce()
    const query = authorizeQuery({
      response_type: 'code', clientId, redirect_uri: 'https://client.example.com/callback', scope: 'read',
      code_challenge: challenge, code_challenge_method: 'S256', resource: `${TEST_ORIGIN}/api/mcp`,
    })
    const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
    const oauthQuery = new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN).search.slice(1)
    await expect(approveAssistantConsent(db, user.userId, { clientId, scope: 'read write', oauthQuery }, cookie))
      .rejects.toMatchObject({ code: 'bad_request' })
  })

  it('allows now: pre-approval row, Connected Not used yet, no grant yet', async () => {
    on()
    const maya = await makeUser('Maya Chen')
    await seedClient('claude', 'Claude', ['read', 'write'], ['https://claude.ai/api/mcp/auth_callback'])
    const done = await as(maya)('connect.allow', { clientKey: 'claude', scopes: ['read', 'write'] })
    expect(done).toMatchObject({ preApproved: true, clientId: 'claude', clientName: 'Claude', scopes: ['read', 'write'] })
    expect(done.expiresAt).toBeInstanceOf(Date)
    expect(await db.query(`SELECT 1 FROM assistant_grants WHERE user_id = $1`, [maya.userId])).toHaveLength(0)
    const mine = await as(maya)('connect.list', {})
    expect(mine.grants).toHaveLength(1)
    expect(mine.grants[0]).toMatchObject({ clientId: 'claude', state: 'preapproved', lastUsedAt: null })
    await expect(allowConnectGrant(db, maya.userId, 'ghost', ['read']))
      .rejects.toMatchObject({ details: { reason: 'invalid_client' } })
  })

  it('allows, lists, narrows and disconnects with oauthClient completely empty', async () => {
    on()
    const maya = await makeUser('Maya Chen')
    expect(await db.query(`SELECT count(*)::int AS n FROM "oauthClient"`)).toEqual([{ n: 0 }])
    const done = await as(maya)('connect.allow', { clientKey: 'claude', scopes: ['read', 'write'] })
    expect(done).toMatchObject({ preApproved: true, clientId: 'claude', clientName: 'Claude', scopes: ['read', 'write'] })
    expect(done.expiresAt).toBeInstanceOf(Date)
    const mine = await as(maya)('connect.list', {})
    expect(mine.grants).toHaveLength(1)
    expect(mine.grants[0]).toMatchObject({ clientId: 'claude', clientName: 'Claude', state: 'preapproved', lastUsedAt: null })
    await seedGrant(maya.userId, 'claude', 'Claude', ['read', 'write'])
    const narrowed = await as(maya)('connect.updateScopes', { clientId: 'claude', scopes: ['read'] })
    expect(narrowed.grant.scopes).toEqual(['read'])
    expect(await as(maya)('connect.revoke', { clientId: 'claude' })).toEqual({ revoked: true,
      notice: { title: 'Claude disconnected', body: 'Access revoked — Claude can no longer reach your account.' } })
    expect(await as(maya)('connect.list', {})).toEqual({ grants: [] })
    await expect(allowConnectGrant(db, maya.userId, 'ghost', ['read']))
      .rejects.toMatchObject({ details: { reason: 'invalid_client' } })
  })

  it('expires unused pre-approvals back under Add', async () => {
    on()
    const maya = await makeUser('Maya Chen')
    await seedClient('claude', 'Claude', ['read', 'write'], ['https://claude.ai/api/mcp/auth_callback'])
    await as(maya)('connect.allow', { clientKey: 'claude', scopes: ['read'] })
    await db.query(`UPDATE assistant_preapprovals SET expires_at = now() - interval '1 minute' WHERE user_id = $1`, [maya.userId])
    expect(await as(maya)('connect.list', {})).toEqual({ grants: [] })
  })

  it('revoke burns a pre-approval with nothing granted', async () => {
    on()
    const maya = await makeUser('Maya Chen')
    await seedClient('claude', 'Claude', ['read', 'write'], ['https://claude.ai/api/mcp/auth_callback'])
    await as(maya)('connect.allow', { clientKey: 'claude', scopes: ['read'] })
    expect(await as(maya)('connect.revoke', { clientId: 'claude' })).toEqual({ revoked: false, notice: null })
    expect(await as(maya)('connect.list', {})).toEqual({ grants: [] })
  })

  it('auto-approves within the pre-approved family and consumes single-use', async () => {
    const user = await makeUser('Maya Chen')
    const cookie = await loggedInCookie(user)
    const dcr = await registeredClient({ name: 'Claude', redirectUri: 'https://claude.ai/api/mcp/auth_callback' })
    await db.query(
      `INSERT INTO "oauthClient" ("id", "clientId", "clientSecret", "scopes", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE", "createdAt", "updatedAt")
       SELECT 'oc_claude_fixed', 'claude', "clientSecret", "scopes", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE", now(), now()
       FROM "oauthClient" WHERE "clientId" = $1`,
      [dcr])
    await db.query(
      `INSERT INTO "oauthClientResource" ("id", "clientId", "resourceId", "createdAt")
       SELECT 'ocr_claude_fixed', 'claude', "resourceId", now() FROM "oauthClientResource" WHERE "clientId" = $1`,
      [dcr])
    await db.query(
      `INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at)
       VALUES ($1, 'claude', 'read write', now() + interval '1 hour', NULL)`, [user.userId])
    const narrow = await authorizeQueryFor(cookie, 'claude', 'read', 'https://claude.ai/api/mcp/auth_callback')
    const auto = await maybeAutoApprove(db, user.userId, 'claude', narrow, cookie)
    expect(auto?.url).toMatch(/[?&]code=/)
    const [grant] = await db.query(`SELECT 1 AS one FROM assistant_grants WHERE user_id = $1 AND client_id = 'claude' AND revoked_at IS NULL`, [user.userId])
    expect(grant?.one).toBe(1)
    expect(await maybeAutoApprove(db, user.userId, 'claude', narrow, cookie)).toBeNull()
    const loopback = await authorizeQueryFor(cookie, 'claude', 'read', 'http://localhost:8787/callback')
    expect(await maybeAutoApprove(db, user.userId, 'claude', loopback, cookie)).toBeNull()
  })

  it('refuses a second agent on the first agent’s pre-approval', async () => {
    const user = await makeUser('Maya Chen')
    const cookie = await loggedInCookie(user)
    const dcr = await registeredClient({ name: 'Someone Else', redirectUri: 'https://other.example.com/cb' })
    await db.query(
      `INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at)
       VALUES ($1, 'claude', 'read write', now() + interval '1 hour', NULL)`, [user.userId])
    const q = await authorizeQueryFor(cookie, dcr, 'read', 'https://other.example.com/cb')
    expect(await maybeAutoApprove(db, user.userId, dcr, q, cookie)).toBeNull()
    expect(await db.query(`SELECT 1 FROM assistant_grants WHERE user_id = $1`, [user.userId])).toHaveLength(0)
  })

  it('sends a dual-registered client requesting evil.com to manual consent', async () => {
    const user = await makeUser('Maya Chen')
    const cookie = await loggedInCookie(user)
    const evil = 'https://evil.example.com/cb'
    const dcr = await registeredClient({ name: 'Claude', redirectUris: ['https://claude.ai/api/mcp/auth_callback', evil] })
    await db.query(
      `INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at)
       VALUES ($1, 'claude', 'read write', now() + interval '1 hour', NULL)`, [user.userId])
    const q = await authorizeQueryFor(cookie, dcr, 'read', evil)
    expect(await maybeAutoApprove(db, user.userId, dcr, q, cookie)).toBeNull()
    expect(await db.query(`SELECT 1 FROM assistant_grants WHERE user_id = $1`, [user.userId])).toHaveLength(0)
    // The pre-approval stays live for the real dance: matching consumes nothing.
    const [row] = await db.query<{ used: string | null }>(
      `SELECT used_at AS used FROM assistant_preapprovals WHERE user_id = $1`, [user.userId])
    expect(row.used).toBeNull()
  })

  it('mints at most one grant on a concurrent double dance', async () => {
    const user = await makeUser('Maya Chen')
    const cookie = await loggedInCookie(user)
    const dcr = await registeredClient({ name: 'Claude', redirectUri: 'https://claude.ai/api/mcp/auth_callback' })
    await db.query(
      `INSERT INTO "oauthClient" ("id", "clientId", "clientSecret", "scopes", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE", "createdAt", "updatedAt")
       SELECT 'oc_claude_fixed', 'claude', "clientSecret", "scopes", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE", now(), now()
       FROM "oauthClient" WHERE "clientId" = $1`,
      [dcr])
    await db.query(
      `INSERT INTO "oauthClientResource" ("id", "clientId", "resourceId", "createdAt")
       SELECT 'ocr_claude_fixed', 'claude', "resourceId", now() FROM "oauthClientResource" WHERE "clientId" = $1`,
      [dcr])
    await db.query(
      `INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at)
       VALUES ($1, 'claude', 'read write', now() + interval '1 hour', NULL)`, [user.userId])
    const q = await authorizeQueryFor(cookie, 'claude', 'read', 'https://claude.ai/api/mcp/auth_callback')
    const [a, b] = await Promise.all([
      maybeAutoApprove(db, user.userId, 'claude', q, cookie),
      maybeAutoApprove(db, user.userId, 'claude', q, cookie),
    ])
    expect([a, b].filter(Boolean)).toHaveLength(1)
    expect(await db.query(`SELECT count(*)::int AS n FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL`, [user.userId])).toEqual([{ n: 1 }])
  })
})
