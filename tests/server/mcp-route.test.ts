import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { db } from '@/server/db'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { mintOAuthToken, minorOAuthToken } from './mcp-oauth-mint'
import { POST } from '@/app/api/mcp/[transport]/route'
import { GET as wellKnown } from '@/app/.well-known/oauth-protected-resource/api/mcp/route'

afterEach(() => { vi.unstubAllEnvs() })
beforeEach(async () => { vi.stubEnv('VAMO_CONNECTOR', '1'); dropOAuthAuthCache(); await resetDb() })

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(new NextRequest('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
  }))

const rpc = (method: string, params: unknown, id: number | string = 1) => ({ jsonrpc: '2.0', id, method, params })

function events(text: string) {
  return text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)))
}

async function authed(token: string) {
  const headers = { authorization: `Bearer ${token}` }
  const init = await post(rpc('initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' },
  }, 'init'), headers)
  expect(init.status).toBe(200)
  const sessionId = init.headers.get('mcp-session-id')
  const bodies = events(await init.text())
  expect(bodies[0].result.serverInfo).toBeDefined()
  const callHeaders = sessionId ? { ...headers, 'mcp-session-id': sessionId } : headers
  const call = await post(rpc('tools/call', { name: 'ping', arguments: {} }, 'ping'), callHeaders)
  expect(call.status).toBe(200)
  return events(await call.text())
}

describe('mcp route auth', () => {
  it('returns 401 with a resource-metadata challenge when no token is sent', async () => {
    const res = await post(rpc('tools/call', { name: 'ping', arguments: {} }))
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toMatch(/resource_metadata=.*\.well-known\/oauth-protected-resource\/api\/mcp/)
  })

  it('returns 401 for a garbage bearer', async () => {
    const res = await post(rpc('tools/call', { name: 'ping', arguments: {} }), { authorization: 'Bearer nope' })
    expect(res.status).toBe(401)
  })

  it('returns 403 insufficient_scope when the grant lacks read', async () => {
    const user = await makeUser('Maya')
    const { token } = await mintOAuthToken(user)
    await db.query(`UPDATE assistant_grants SET scopes = '{}' WHERE user_id = $1`, [user.userId])
    const res = await post(rpc('tools/call', { name: 'ping', arguments: {} }), { authorization: `Bearer ${token}` })
    expect(res.status).toBe(403)
    expect(`${res.headers.get('www-authenticate')} ${await res.text()}`).toMatch(/insufficient_scope/)
    const [row] = await db.query<{ n: number }>(`SELECT count(*) AS n FROM assistant_audit_log WHERE user_id = $1 AND status = 'denied'`, [user.userId])
    expect(row.n).toBe(0)
  })

  it('answers ping for a read-scoped token', async () => {
    const coach = await makeProvider('Coach Alex')
    const { token } = await mintOAuthToken(coach)
    const bodies = await authed(token)
    expect(bodies[0].result.content).toEqual([{ type: 'text', text: 'pong' }])
  })

  it('refuses minors with 403 minor_consent_required and audits the denial', async () => {
    const kid = await makeUser('Kid', { onboard: false })
    const { token } = await minorOAuthToken(kid)
    const res = await post(rpc('tools/call', { name: 'ping', arguments: {} }), { authorization: `Bearer ${token}` })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ error: 'minor_consent_required' })
    const [row] = await db.query<{ reason: string | null; status: string }>(
      `SELECT error_reason AS reason, status FROM assistant_audit_log WHERE user_id = $1`, [kid.userId])
    expect(row).toMatchObject({ reason: 'minor_consent_required', status: 'denied' })
  })

  it('serves protected-resource metadata naming the Better Auth issuer', async () => {
    const res = await wellKnown(new NextRequest('http://localhost:3000/.well-known/oauth-protected-resource/api/mcp'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.authorization_servers).toContain('http://localhost:3000/api/oauth')
    expect(body.resource).toMatch(/\/api\/mcp/)
  })
})
