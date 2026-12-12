import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { GET as loginBridge } from '@/app/api/oauth/login/route'
import { GET as previewConsent, POST as decideConsent } from '@/app/api/assistant/consent/route'
import { GET as listGrants } from '@/app/api/assistant/grants/route'
import { POST as revokeGrant } from '@/app/api/assistant/grants/revoke/route'
import { POST as revokeAll } from '@/app/api/assistant/grants/revoke-all/route'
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

const jar = vi.hoisted(() => ({ appToken: null as string | null }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (name === 'vamo_session' && jar.appToken ? { value: jar.appToken } : undefined),
    getAll: () => [],
  }),
}))

beforeEach(async () => {
  vi.stubEnv('VAMO_CONNECTOR', '1')
  dropOAuthAuthCache()
  await resetDb()
  jar.appToken = null
})

const CALLBACK = 'https://client.example.com/callback'
const RESOURCE = `${TEST_ORIGIN}/api/mcp`

async function signedIn(): Promise<{ userId: string }> {
  const user = await makeUser('Maya')
  jar.appToken = (await createSession(db, user.userId, 'app')).token
  return { userId: user.userId }
}

function jsonRequest(path: string, body: unknown, cookie = ''): NextRequest {
  return new NextRequest(`${TEST_ORIGIN}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: TEST_ORIGIN,
      'x-forwarded-host': 'localhost:3000',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  })
}

afterEach(() => { vi.unstubAllEnvs() })

describe('mcp oauth routes', () => {
  it('bridges an app session to a login session and back to authorize', async () => {
    const clientId = await registeredClient()
    const { challenge } = pkce()
    const search = authorizeQuery({
      response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, scope: 'read',
      code_challenge: challenge, code_challenge_method: 'S256', resource: RESOURCE,
    })
    const anon = await loginBridge(new NextRequest(`${TEST_ORIGIN}/api/oauth/login?${search}`))
    expect(anon.status).toBe(307)
    expect(anon.headers.get('location') ?? '').toContain('/login?next=')
    await signedIn()
    const bridged = await loginBridge(new NextRequest(`${TEST_ORIGIN}/api/oauth/login?${search}`))
    expect(bridged.status).toBe(307)
    const backTo = bridged.headers.get('location') ?? ''
    expect(backTo).toContain('/oauth2/authorize')
    const setCookie = bridged.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('better-auth.session_token=')
    const baCookie = setCookie.split(';')[0]
    const authRes = await oauthCall(`/oauth2/authorize?${new URL(backTo).search.slice(1)}`, { cookie: baCookie })
    expect(authRes.status).toBe(302)
    expect(authRes.headers.get('location') ?? '').toContain('/oauth/consent')
  })

  it('previews the client and decides consent through the JSON endpoints', async () => {
    const user = await makeUser('Nia')
    jar.appToken = (await createSession(db, user.userId, 'app')).token
    const userCookie = (await loggedInCookie(user)).split(';')[0]
    const clientId = await registeredClient()
    const preview = await previewConsent(new NextRequest(`${TEST_ORIGIN}/api/assistant/consent?client_id=${clientId}`))
    expect(preview.status).toBe(200)
    expect(await preview.json()).toMatchObject({ data: { clientId, clientName: 'Test Assistant' } })

    const { challenge } = pkce()
    const query = authorizeQuery({
      response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, scope: 'read write offline_access',
      code_challenge: challenge, code_challenge_method: 'S256', resource: RESOURCE,
    })
    const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie: userCookie })
    const oauthQuery = new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN).search.slice(1)
    const decided = await decideConsent(
      jsonRequest('/api/assistant/consent', { action: 'approve', clientId, oauthQuery }, userCookie),
    )
    expect(decided.status).toBe(200)
    const { data } = (await decided.json()) as { data: { url: string } }
    expect(data.url.startsWith(CALLBACK)).toBe(true)
    expect(data.url).toContain('code=')

    const listed = await listGrants(new NextRequest(`${TEST_ORIGIN}/api/assistant/grants`))
    expect(await listed.json()).toMatchObject({ data: { grants: [{ clientId }] } })

    const revoked = await revokeGrant(jsonRequest('/api/assistant/grants/revoke', { clientId }))
    expect(await revoked.json()).toEqual({ data: { revoked: true } })
    const revokedAgain = await revokeGrant(jsonRequest('/api/assistant/grants/revoke', { clientId }))
    expect(await revokedAgain.json()).toEqual({ data: { revoked: false } })

    const all = await revokeAll(jsonRequest('/api/assistant/grants/revoke-all', {}))
    expect(await all.json()).toEqual({ data: { revoked: 0 } })
  })

  it('requires sign-in on the assistant endpoints', async () => {
    const preview = await previewConsent(new NextRequest(`${TEST_ORIGIN}/api/assistant/consent?client_id=x`))
    expect(preview.status).toBe(401)
    const decided = await decideConsent(jsonRequest('/api/assistant/consent', { action: 'approve', clientId: 'x' }))
    expect(decided.status).toBe(401)
    const listed = await listGrants(new NextRequest(`${TEST_ORIGIN}/api/assistant/grants`))
    expect(listed.status).toBe(401)
  })
})
