import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { disconnectQuestion, disconnectedToast } from '@/lib/agent-disconnect'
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
const { default: ManageAgentPage } = await import('@/app/(app)/settings/connections/[clientId]/page')
const { default: ConnectAgentPage } = await import('@/app/(app)/settings/connections/connect/[key]/page')
const { default: AllowAgentPage } = await import('@/app/(app)/settings/connections/connect/[key]/allow/page')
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
  await db.query(`INSERT INTO "oauthClient" ("id", "clientId", "redirectUris", "name", "scopes") VALUES ($1, $2, $3, $4, $5)`,
    [`oc_${clientId}`, clientId, '["https://claude.ai/api/mcp/auth_callback"]', name, '["read","write"]'])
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
    expect(html).toMatch('Manage')
    expect(html).toMatch('Add an agent')
    expect(html).toMatch('ChatGPT')
    expect(html).toMatch('Other assistant')
    expect(html).not.toMatch('Disconnect')
  })

  it('manages one grant with its level rows and disconnect', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    const user = await signedIn()
    await seedGrant(user.userId)
    const html = renderToStaticMarkup(await ManageAgentPage({ params: Promise.resolve({ clientId: 'claude' }) }))
    expect(html).toMatch('What Claude can do')
    expect(html).toMatch('Read only')
    expect(html).toMatch('Read and change')
    expect(html).toMatch('Sent via your AI agent')
    expect(html).toMatch('Disconnect')
    expect(html).toMatch('loses access right away')
    expect(html).not.toMatch('Disconnect Claude?')
  })

  it('shows the connect steps with the address to copy', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    await signedIn()
    const html = renderToStaticMarkup(await ConnectAgentPage({ params: Promise.resolve({ key: 'claude' }) }))
    expect(html).toMatch('Connect Claude')
    expect(html).toMatch('Add custom connector')
    expect(html).toMatch('Copy')
    expect(html).toMatch('api/mcp')
    expect(html).toMatch('Next: sign in and allow')
  })

  it('allows the assistant inside the app, signed in as the account', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    await signedIn()
    const html = renderToStaticMarkup(await AllowAgentPage({ params: Promise.resolve({ key: 'claude' }) }))
    expect(html).toMatch('Allow Claude?')
    expect(html).toMatch('Signing in as')
    expect(html).toMatch('Maya Chen')
    expect(html).toMatch('Player')
    expect(html).toMatch('What Claude can do')
    expect(html).toMatch('Read only')
    expect(html).toMatch('Read and change')
    expect(html).toMatch('Allow')
    expect(html).toMatch('Cancel')
    expect(html).not.toMatch('isn’t made by')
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

  it('names the account and the assistant on the allow page, with cancel', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    await signedIn()
    await seedClient()
    const html = renderToStaticMarkup(await ConsentPage({ searchParams: Promise.resolve({ client_id: 'claude', scope: 'read write' }) }))
    expect(html).toMatch('Allow Claude?')
    expect(html).toMatch('Signing in as')
    expect(html).toMatch('Maya Chen')
    expect(html).toMatch('Player')
    expect(html).toMatch('What Claude can do')
    expect(html).toMatch('Sent via your AI agent')
    expect(html).toMatch('>Cancel<')
    expect(html).not.toMatch('Don’t allow')
    expect(html).not.toMatch('client.example.com')
  })

  it('warns about an unchecked app even with no known host', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    await signedIn()
    await db.query(`INSERT INTO "oauthClient" ("id", "clientId", "redirectUris", "name", "scopes") VALUES ($1, $2, $3, $4, $5)`,
      ['oc_other', 'otherapp', '[]', 'Test Assistant', '["read","write"]'])
    const html = renderToStaticMarkup(await ConsentPage({ searchParams: Promise.resolve({ client_id: 'otherapp', scope: 'read write' }) }))
    expect(html).toMatch('Allow Test Assistant?')
    expect(html).toMatch('This app isn’t made by Vamoverse, Anthropic or OpenAI.')
  })

  it('asks before disconnecting, and the question names the assistant and what it can do now', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    const user = await signedIn()
    await seedGrant(user.userId)
    const html = renderToStaticMarkup(await ManageAgentPage({ params: Promise.resolve({ clientId: 'claude' }) }))
    expect(html).toMatch('Disconnect')
    expect(html).not.toMatch('Disconnect Claude?')
    const write = disconnectQuestion('Claude', 'player', 'write')
    expect(write.title).toBe('Disconnect Claude?')
    expect(write.lines[0]).toBe('Claude can see your lessons and what you owe, book and cancel your lessons, and send messages for you.')
    expect(write.lines[1]).toBe('Once it’s disconnected, it can’t see your lessons or act for this account. Your other assistants keep working.')
    expect(write.confirm).toBe('Disconnect Claude')
    const read = disconnectQuestion('Claude', 'player', 'read')
    expect(read.lines[0]).toBe('Claude can see your lessons and what you owe.')
    const hitter = disconnectQuestion('Claude', 'hitter', 'write')
    expect(hitter.lines[0]).toBe('Claude can see your hitting sessions and messages, set your hitting hours and block time, and send messages for you.')
    expect(disconnectedToast('Claude')).toBe('Claude disconnected.')
  })

  it('auto-approves through the real authorize → consent page path', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    const { authorizeQuery, oauthCall, pkce, registeredClient, TEST_ORIGIN } =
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
