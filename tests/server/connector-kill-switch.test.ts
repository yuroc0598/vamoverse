import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { GET as oauthAllGet, POST as oauthAllPost } from '@/app/api/oauth/[[...all]]/route'
import { GET as loginBridge } from '@/app/api/oauth/login/route'
import { POST as oauthToken } from '@/app/api/oauth/oauth2/token/route'
import { GET as previewConsent, POST as decideConsent } from '@/app/api/assistant/consent/route'
import { GET as listGrants } from '@/app/api/assistant/grants/route'
import { POST as revokeGrant } from '@/app/api/assistant/grants/revoke/route'
import { POST as revokeAll } from '@/app/api/assistant/grants/revoke-all/route'
import { GET as resourceMeta } from '@/app/.well-known/oauth-protected-resource/api/mcp/route'
import { POST as mcpTransport } from '@/app/api/mcp/[transport]/route'
import { POST as mcpBare } from '@/app/api/mcp/route'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

const jar = vi.hoisted(() => ({ appToken: null as string | null }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (name === 'vamo_session' && jar.appToken ? { value: jar.appToken } : undefined),
    getAll: () => [],
  }),
}))

beforeEach(async () => {
  dropOAuthAuthCache()
  await resetDb()
  jar.appToken = null
  vi.stubEnv('VAMO_CONNECTOR', '0')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

const ORIGIN = 'http://localhost:3000'
const post = (path: string, body: unknown) =>
  new NextRequest(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-forwarded-host': 'localhost:3000' },
    body: JSON.stringify(body),
  })
const get = (path: string) => new NextRequest(`${ORIGIN}${path}`, { method: 'GET' })

async function expectOff(res: Response) {
  expect(res.status).toBe(404)
  expect(await res.json()).toEqual({ error: 'connector_off' })
}

describe('connector kill-switch (flag off)', () => {
  it('refuses every connector route family with 404 connector_off', async () => {
    const user = await makeUser('Maya')
    jar.appToken = (await createSession(db, user.userId, 'app')).token
    await expectOff(await oauthAllGet(new Request(`${ORIGIN}/api/oauth/oauth2/authorize?client_id=x`)))
    await expectOff(await oauthAllPost(post('/api/oauth/oauth2/register', { client_name: 'x' })))
    await expectOff(await loginBridge(get('/api/oauth/login?client_id=x')))
    await expectOff(await oauthToken(post('/api/oauth/oauth2/token', {})))
    await expectOff(await previewConsent(get('/api/assistant/consent?client_id=x')))
    await expectOff(await decideConsent(post('/api/assistant/consent', { action: 'deny', clientId: 'x' })))
    await expectOff(await listGrants(get('/api/assistant/grants')))
    await expectOff(await revokeGrant(post('/api/assistant/grants/revoke', { clientId: 'x' })))
    await expectOff(await revokeAll(post('/api/assistant/grants/revoke-all', {})))
    await expectOff(await resourceMeta(get('/.well-known/oauth-protected-resource/api/mcp')))
    await expectOff(await mcpTransport(post('/api/mcp/http', { jsonrpc: '2.0', id: 1, method: 'ping' })))
    await expectOff(await mcpBare(post('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' })))
  })

  it('mints no login session and writes no grant rows while off', async () => {
    const user = await makeUser('Maya')
    jar.appToken = (await createSession(db, user.userId, 'app')).token
    const login = await loginBridge(get('/api/oauth/login?client_id=x'))
    expect(login.status).toBe(404)
    expect(login.headers.get('set-cookie')).toBeNull()
    await decideConsent(post('/api/assistant/consent', { action: 'deny', clientId: 'x' }))
    const grants = await db.query(`SELECT 1 FROM assistant_grants WHERE user_id = $1`, [user.userId])
    expect(grants).toHaveLength(0)
  })

  it('serves the bare path once the flag is on (401 without a token, not 404)', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    const res = await mcpBare(post('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }))
    expect(res.status).toBe(401)
  })
})
