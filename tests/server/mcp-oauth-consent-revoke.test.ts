import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession, revokeSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { verifyToken } from '@/server/mcp/auth'
import { listAssistantGrants } from '@/server/mcp/oauth/grants'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { approveAssistantConsent, denyAssistantConsent } from '@/server/mcp/oauth/consent'
import { revokeAllAssistantGrants, revokeAssistantGrant } from '@/server/mcp/oauth/revoke'
import { oauthTokenSource, resolveOAuthToken } from '@/server/mcp/oauth/tokens'
import { createOAuthLoginSession, ensureOAuthUser } from '@/server/mcp/oauth/users'
import { POST as postToken } from '@/app/api/oauth/oauth2/token/route'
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
  vi.stubEnv('VAMO_CONNECTOR', '1')
  dropOAuthAuthCache()
  await resetDb()
})

const CALLBACK = 'https://client.example.com/callback'
const RESOURCE = `${TEST_ORIGIN}/api/mcp`

async function consentCode(cookie: string, clientId: string, scope = 'read write offline_access'): Promise<string> {
  const { challenge } = pkce()
  const query = authorizeQuery({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CALLBACK,
    scope,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: RESOURCE,
  })
  const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
  expect(authRes.status).toBe(302)
  return new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN).search.slice(1)
}

afterEach(() => { vi.unstubAllEnvs() })

describe('mcp oauth consent and revoke', () => {
  it('refuses a minor at consent and audits the denial', async () => {
    const kid = await makeUser('Kid', { onboard: false })
    const cookie = await loggedInCookie(kid)
    await expect(approveAssistantConsent(db, kid.userId, { clientId: 'claude', oauthQuery: '' }, cookie)).rejects.toMatchObject({
      details: expect.objectContaining({ reason: expect.stringMatching(/setup_required|minor_consent_required/) }),
    })
    const [row] = await db.query<{ status: string; reason: string | null }>(
      `SELECT status, error_reason AS reason FROM assistant_audit_log WHERE user_id = $1`,
      [kid.userId],
    )
    expect(row.status).toBe('denied')
  })

  it('refuses an underage birth date at consent', async () => {
    const young = await makeUser('Young')
    await db.query(`UPDATE players SET birth_date = CURRENT_DATE - interval '10 years' WHERE user_id = $1 AND guardian_user_id IS NULL`, [
      young.userId,
    ])
    const cookie = await loggedInCookie(young)
    await expect(approveAssistantConsent(db, young.userId, { clientId: 'claude', oauthQuery: '' }, cookie)).rejects.toMatchObject({
      details: expect.objectContaining({ reason: 'minor_consent_required' }),
    })
  })

  it('denies without writing a grant and returns an access_denied redirect', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientId = await registeredClient()
    const oauthQuery = await consentCode(cookie, clientId)
    const { url } = await denyAssistantConsent(db, user.userId, { clientId, oauthQuery }, cookie)
    expect(url.startsWith(CALLBACK)).toBe(true)
    expect(url).toContain('access_denied')
    const grants = await db.query(`SELECT 1 FROM assistant_grants WHERE user_id = $1`, [user.userId])
    expect(grants.length).toBe(0)
    const [audit] = await db.query<{ reason: string | null }>(
      `SELECT error_reason AS reason FROM assistant_audit_log WHERE user_id = $1`,
      [user.userId],
    )
    expect(audit.reason).toBe('user_denied')
  })

  it('revokes access and refresh in one action', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientId = await registeredClient()
    const { verifier, challenge } = pkce()
    const query = authorizeQuery({
      response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, scope: 'read write offline_access',
      code_challenge: challenge, code_challenge_method: 'S256', resource: RESOURCE,
    })
    const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
    const oauthQuery = new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN).search.slice(1)
    const { url } = await approveAssistantConsent(db, user.userId, { clientId, oauthQuery }, cookie)
    const code = new URL(url).searchParams.get('code')!
    const tokenRes = await oauthCall('/oauth2/token', {
      form: {
        grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: clientId,
        code_verifier: verifier, resource: RESOURCE,
      },
    })
    const tokens = tokenRes.json as Record<string, string>
    expect(await verifyToken(db, tokens.access_token, oauthTokenSource(db))).not.toBeNull()

    const { revoked } = await revokeAssistantGrant(db, user.userId, clientId)
    expect(revoked).toBe(true)
    expect(await resolveOAuthToken(db, tokens.access_token)).toBeNull()
    expect(await resolveOAuthToken(db, tokens.refresh_token)).toBeNull()
    expect(await verifyToken(db, tokens.access_token, oauthTokenSource(db))).toBeNull()
    const retry = await oauthCall('/oauth2/token', {
      form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId, resource: RESOURCE },
    })
    expect(retry.status).toBe(400)
    const [grant] = await db.query<{ revoked: Date | null }>(
      `SELECT revoked_at AS revoked FROM assistant_grants WHERE user_id = $1 AND client_id = $2`,
      [user.userId, clientId],
    )
    expect(grant.revoked).not.toBeNull()
  })

  it('reports revoke unknown grants as not revoked', async () => {
    const user = await makeUser('Maya')
    expect((await revokeAssistantGrant(db, user.userId, 'ghost')).revoked).toBe(false)
  })

  it('re-checks age at refresh through the token route', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientId = await registeredClient()
    const { verifier, challenge } = pkce()
    const query = authorizeQuery({
      response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, scope: 'read write offline_access',
      code_challenge: challenge, code_challenge_method: 'S256', resource: RESOURCE,
    })
    const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
    const oauthQuery = new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN).search.slice(1)
    const { url } = await approveAssistantConsent(db, user.userId, { clientId, oauthQuery }, cookie)
    const code = new URL(url).searchParams.get('code')!
    const tokenRes = await oauthCall('/oauth2/token', {
      form: {
        grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: clientId,
        code_verifier: verifier, resource: RESOURCE,
      },
    })
    const tokens = tokenRes.json as Record<string, string>
    await db.query(`UPDATE players SET birth_date = CURRENT_DATE - interval '10 years' WHERE user_id = $1 AND guardian_user_id IS NULL`, [
      user.userId,
    ])
    const refresh = await postToken(
      new NextRequest(`${TEST_ORIGIN}/api/oauth/oauth2/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId, resource: RESOURCE,
        }).toString(),
      }),
    )
    expect(refresh.status).toBe(400)
    expect(await refresh.json()).toMatchObject({ error: 'access_denied' })
    expect(await resolveOAuthToken(db, tokens.access_token)).toBeNull()
    expect(await resolveOAuthToken(db, tokens.refresh_token)).toBeNull()
  })

  it('revokes everything for sign-out of the app', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientId = await registeredClient()
    const oauthQuery = await consentCode(cookie, clientId)
    await approveAssistantConsent(db, user.userId, { clientId, oauthQuery }, cookie)
    const { revoked } = await revokeAllAssistantGrants(db, user.userId)
    expect(revoked).toBe(1)
    expect(await db.query(`SELECT 1 FROM "oauthAccessToken" WHERE "userId" = $1`, [user.userId])).toEqual([])
    expect(await db.query(`SELECT 1 FROM session WHERE "userId" = $1`, [user.userId])).toEqual([])
    expect(await db.query(`SELECT 1 FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL`, [user.userId])).toEqual([])
  })

  it('clears the login session on app sign-out', async () => {
    const user = await makeUser('Maya')
    await ensureOAuthUser(db, { id: user.userId, email: user.email, name: user.displayName })
    await createOAuthLoginSession(user.userId)
    const { token } = await createSession(db, user.userId, 'app')
    await revokeSession(db, token)
    expect(await db.query(`SELECT 1 FROM session WHERE "userId" = $1`, [user.userId])).toEqual([])
  })

  it('lists connected assistants for Settings', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientId = await registeredClient()
    const oauthQuery = await consentCode(cookie, clientId)
    await approveAssistantConsent(db, user.userId, { clientId, oauthQuery }, cookie)
    const grants = await listAssistantGrants(db, user.userId)
    expect(grants).toEqual([
      expect.objectContaining({ clientId, clientName: 'Test Assistant', scopes: ['read', 'write'] }),
    ])
    expect(grants[0].createdAt).toBeInstanceOf(Date)
  })
})
