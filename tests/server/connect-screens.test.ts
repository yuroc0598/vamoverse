import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()) , after: () => undefined }))

const { default: ConnectionsPage } = await import('@/app/(app)/settings/connections/page')
const { default: ConsentPage } = await import('@/app/oauth/consent/page')
const { default: SettingsPage } = await import('@/app/(app)/settings/page')

beforeEach(resetDb)

async function signedIn(name = 'Maya Chen') {
  const user = await makeUser(name)
  const s = await createSession(db, user.userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return user
}

async function seedClient(clientId = 'claude', name = 'Claude') {
  await db.query(`INSERT INTO "oauthClient" ("id", "clientId", "redirectUris", "name", "scopes") VALUES ($1, $2, '[]', $3, '["read","write"]')`,
    [`oc_${clientId}`, clientId, name])
}

async function seedGrant(userId: string, clientId = 'claude', name = 'Claude', scopes = ['read', 'write']) {
  await db.query(`INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, $2, $3, $4, '{}')`,
    [userId, clientId, name, scopes])
}

describe('connect screens', () => {
  it('lists the grant with its level and last use, plus the add entries', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    const user = await signedIn()
    await seedGrant(user.userId)
    const html = renderToStaticMarkup(await ConnectionsPage())
    expect(html).toMatch('Claude')
    expect(html).toMatch('Read and change')
    expect(html).toMatch('Connected')
    expect(html).toMatch('Not used yet')
    expect(html).toMatch('Disconnect')
    expect(html).toMatch('Add an agent')
    expect(html).toMatch('ChatGPT')
  })

  it('shows the settings row only while the flag is on', async () => {
    await signedIn()
    vi.stubEnv('VAMO_CONNECTOR', '0')
    expect(renderToStaticMarkup(await SettingsPage())).not.toMatch('Connect an AI agent')
    vi.stubEnv('VAMO_CONNECTOR', '1')
    expect(renderToStaticMarkup(await SettingsPage())).toMatch('/settings/connections')
  })

  it('offers only the hinted level on the consent page, never wider', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    await signedIn()
    await seedClient()
    const readOnly = renderToStaticMarkup(await ConsentPage({ searchParams: Promise.resolve({ client_id: 'claude', scope: 'read' }) }))
    expect(readOnly).toMatch('Read only')
    expect(readOnly).not.toMatch('Read and change')
    const both = renderToStaticMarkup(await ConsentPage({ searchParams: Promise.resolve({ client_id: 'claude', scope: 'read write' }) }))
    expect(both).toMatch('Read only')
    expect(both).toMatch('Read and change')
    expect(both).toMatch('Allow')
    expect(both).toMatch('See your lessons and what you owe')
  })

  it('shows role-specific copy on the consent page', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    const coach = await makeProvider('Coach Alex')
    const s = await createSession(db, coach.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    await seedClient()
    const html = renderToStaticMarkup(await ConsentPage({ searchParams: Promise.resolve({ client_id: 'claude', oauth_query: 'scope=read+write' }) }))
    expect(html).toMatch('See your calendar, students and messages')
    expect(html).toMatch('Send messages for you')
  })

  it('auto-approves through the real authorize → consent page path', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    const { authorizeQuery, loggedInCookie, oauthCall, pkce, registeredClient, TEST_ORIGIN } =
      await import('./mcp-oauth-helpers')
    const user = await makeUser('Maya Page')
    const s = await createSession(db, user.userId, 'web')
    const { loggedInCookie: oauthCookieFor } = await import('./mcp-oauth-helpers')
    const cookie = `${webCookieName()}=${s.token}; ${await oauthCookieFor(user)}`
    request.headers = new Headers({ host: 'localhost:3000', cookie })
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
    const { challenge } = pkce()
    const query = authorizeQuery({
      response_type: 'code', client_id: 'claude', redirect_uri: 'https://claude.ai/api/mcp/auth_callback', scope: 'read',
      code_challenge: challenge, code_challenge_method: 'S256', resource: `${TEST_ORIGIN}/api/mcp`,
    })
    const authRes = await oauthCall(`/oauth2/authorize?${query}`, { cookie })
    const redirectUrl = new URL(authRes.headers.get('location') ?? '', TEST_ORIGIN)
    const params: Record<string, string> = { client_id: 'claude' }
    for (const [k, v] of new URLSearchParams(redirectUrl.search)) params[k] = v
    request.headers = new Headers({ host: 'localhost:3000', cookie,
      'x-pathname': `/oauth/consent${redirectUrl.search}` })
    const thrown = await ConsentPage({ searchParams: Promise.resolve(params) }).then(
      () => null,
      (e: Error & { digest?: string }) => e,
    )
    expect(thrown?.digest ?? '').toMatch(/NEXT_REDIRECT/)
    expect((thrown as { target?: string } | null)?.target ?? '').toMatch(/[?&]code=/)
  })
})
