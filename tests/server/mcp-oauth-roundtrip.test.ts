import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { verifyToken } from '@/server/mcp/auth'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { approveAssistantConsent } from '@/server/mcp/oauth/consent'
import { resolveOAuthToken, oauthTokenSource } from '@/server/mcp/oauth/tokens'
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

describe('mcp oauth round trip', () => {
  it('goes from DCR to a resource-bound token with grant scopes', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientId = await registeredClient()
    const { verifier, challenge } = pkce()
    const query = authorizeQuery({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope: 'read write offline_access',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: RESOURCE,
      state: 'xyz',
    })
    const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
    expect(authRes.status).toBe(302)
    const consentUrl = authRes.headers.get('location') ?? ''
    expect(consentUrl).toContain('/oauth/consent')
    const oauthQuery = new URL(consentUrl, TEST_ORIGIN).search.slice(1)

    const { url } = await approveAssistantConsent(db, user.userId, { clientId, oauthQuery }, cookie)
    expect(url.startsWith(CALLBACK)).toBe(true)
    const callback = new URL(url)
    expect(callback.searchParams.get('state')).toBe('xyz')
    const code = callback.searchParams.get('code')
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
    const tokens = tokenRes.json as Record<string, unknown>
    expect(tokens.access_token as string).toMatch(/^vamo_at_/)
    expect(tokens.refresh_token as string).toMatch(/^vamo_rt_/)

    const resolved = await resolveOAuthToken(db, tokens.access_token as string)
    expect(resolved).toMatchObject({ userId: user.userId, clientId })
    const verified = await verifyToken(db, tokens.access_token as string, oauthTokenSource(db))
    expect(verified).toMatchObject({ userId: user.userId, clientId, scopes: ['read', 'write'] })

    const [row] = await db.query<{ resources: unknown; scopes: unknown }>(
      `SELECT resources, scopes FROM "oauthAccessToken" WHERE "clientId" = $1`,
      [clientId],
    )
    expect(JSON.stringify(row.resources)).toContain(RESOURCE)
    expect(row.scopes).toEqual(expect.arrayContaining(['read', 'write']))

    const [grant] = await db.query<{ name: string; scopes: string[] }>(
      `SELECT client_name AS name, scopes FROM assistant_grants WHERE user_id = $1 AND client_id = $2`,
      [user.userId, clientId],
    )
    expect(grant.name).toBe('Test Assistant')
    expect(grant.scopes).toEqual(expect.arrayContaining(['read', 'write']))
  })

  it('sends unauthenticated authorize requests to the login bridge', async () => {
    const clientId = await registeredClient()
    const { challenge } = pkce()
    const query = authorizeQuery({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope: 'read',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: RESOURCE,
    })
    const res = await oauthCall(`/oauth2/authorize?${query}`)
    expect(res.status).toBe(302)
    expect(res.headers.get('location') ?? '').toContain('/api/oauth/login')
  })

  it('refuses a plain code_challenge_method', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientId = await registeredClient()
    const query = authorizeQuery({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope: 'read',
      code_challenge: 'plainverifier',
      code_challenge_method: 'plain',
      resource: RESOURCE,
    })
    const res = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
    const redirect = res.status === 302 ? (res.headers.get('location') ?? '') : ''
    expect(res.status === 400 || redirect.includes('error')).toBe(true)
    expect(redirect).not.toContain('/oauth/consent')
  })

  it('refuses a resource indicator the client is not bound to', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientId = await registeredClient()
    const { verifier, challenge } = pkce()
    const query = authorizeQuery({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope: 'read',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: RESOURCE,
    })
    const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
    const oauthQuery = new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN).search.slice(1)
    const { url } = await approveAssistantConsent(db, user.userId, { clientId, oauthQuery }, cookie)
    const code = new URL(url).searchParams.get('code')!
    const tokenRes = await oauthCall('/oauth2/token', {
      form: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: CALLBACK,
        client_id: clientId,
        code_verifier: verifier,
        resource: 'https://other.example.com/api/mcp',
      },
    })
    expect(tokenRes.status).toBe(400)
    expect(JSON.stringify(tokenRes.json)).toMatch(/invalid_target|invalid_grant/)
  })

  it('rotates refresh tokens and never mints twice from one refresh', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientId = await registeredClient()
    const { verifier, challenge } = pkce()
    const query = authorizeQuery({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope: 'read write offline_access',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: RESOURCE,
    })
    const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
    const oauthQuery = new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN).search.slice(1)
    const { url } = await approveAssistantConsent(db, user.userId, { clientId, oauthQuery }, cookie)
    const code = new URL(url).searchParams.get('code')!
    const first = await oauthCall('/oauth2/token', {
      form: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: CALLBACK,
        client_id: clientId,
        code_verifier: verifier,
        resource: RESOURCE,
      },
    })
    expect(first.status).toBe(200)
    const firstTokens = first.json as Record<string, string>
    const rotated = await oauthCall('/oauth2/token', {
      form: { grant_type: 'refresh_token', refresh_token: firstTokens.refresh_token, client_id: clientId, resource: RESOURCE },
    })
    expect(rotated.status).toBe(200)
    const rotatedTokens = rotated.json as Record<string, string>
    expect(rotatedTokens.access_token).not.toBe(firstTokens.access_token)
    const replay = await oauthCall('/oauth2/token', {
      form: { grant_type: 'refresh_token', refresh_token: firstTokens.refresh_token, client_id: clientId, resource: RESOURCE },
    })
    const replayBody = replay.json as Record<string, string>
    expect(replayBody.access_token === rotatedTokens.access_token || replayBody.error).toBeTruthy()
  })

  it('rejects expired tokens', async () => {
    const user = await makeUser('Maya')
    const cookie = await loggedInCookie(user)
    const clientId = await registeredClient()
    const { verifier, challenge } = pkce()
    const query = authorizeQuery({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope: 'read',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: RESOURCE,
    })
    const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
    const oauthQuery = new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN).search.slice(1)
    const { url } = await approveAssistantConsent(db, user.userId, { clientId, oauthQuery }, cookie)
    const code = new URL(url).searchParams.get('code')!
    const tokenRes = await oauthCall('/oauth2/token', {
      form: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: CALLBACK,
        client_id: clientId,
        code_verifier: verifier,
        resource: RESOURCE,
      },
    })
    const access = (tokenRes.json as Record<string, string>).access_token
    expect(tokenRes.status).toBe(200)
    expect(access).toMatch(/^vamo_at_/)
    await db.query(`UPDATE "oauthAccessToken" SET "expiresAt" = now() - interval '1 second' WHERE "clientId" = $1`, [clientId])
    expect(await resolveOAuthToken(db, access)).toBeNull()
    expect(await verifyToken(db, access, oauthTokenSource(db))).toBeNull()
  })
})
