import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { db } from '@/server/db'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { revokeAssistantGrant } from '@/server/mcp/oauth/revoke'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { POST } from '@/app/api/mcp/[transport]/route'
import { mintOAuthToken, minorOAuthToken } from './mcp-oauth-mint'

afterEach(() => { vi.unstubAllEnvs() })
beforeEach(async () => { vi.stubEnv('VAMO_CONNECTOR', '1'); dropOAuthAuthCache(); await resetDb() })

const headersFor = (token: string, extra: Record<string, string> = {}) => ({
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  authorization: `Bearer ${token}`,
  ...extra,
})

const rpc = (method: string, params: unknown, id: number | string = 1) => ({ jsonrpc: '2.0', id, method, params })

function events(text: string) {
  return text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)))
}

async function sessionHeaders(token: string) {
  const headers = headersFor(token)
  const init = await POST(new NextRequest('http://localhost:3000/api/mcp', {
    method: 'POST', headers, body: JSON.stringify(rpc('initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' },
    }, 'init')),
  }))
  expect(init.status).toBe(200)
  const sessionId = init.headers.get('mcp-session-id')
  await init.text()
  return sessionId ? { ...headers, 'mcp-session-id': sessionId } : headers
}

const call = (tokenOrHeaders: string | Record<string, string>, body: unknown) => {
  const headers = typeof tokenOrHeaders === 'string' ? headersFor(tokenOrHeaders) : tokenOrHeaders
  return POST(new NextRequest('http://localhost:3000/api/mcp', { method: 'POST', headers, body: JSON.stringify(body) }))
}

describe('mcp route on OAuth tokens', () => {
  it('serves tools/list and ping for a token minted by the real OAuth flow', async () => {
    const coach = await makeProvider('Coach Alex')
    const { token } = await mintOAuthToken(coach)
    const headers = await sessionHeaders(token)
    const list = await call(headers, rpc('tools/list', {}))
    expect(list.status).toBe(200)
    const names = events(await list.text())[0].result.tools.map((t: { name: string }) => t.name)
    expect(names).toContain('ping')
    expect(names).toContain('coach_schedule_list')
    const ping = await call(headers, rpc('tools/call', { name: 'ping', arguments: {} }, 'p'))
    expect(ping.status).toBe(200)
    expect(events(await ping.text())[0].result.content).toEqual([{ type: 'text', text: 'pong' }])
  })

  it('returns 401 immediately after the grant is revoked', async () => {
    const coach = await makeProvider('Coach Alex')
    const { token, clientId } = await mintOAuthToken(coach)
    const headers = await sessionHeaders(token)
    expect((await call(headers, rpc('tools/call', { name: 'ping', arguments: {} }))).status).toBe(200)
    expect((await revokeAssistantGrant(db, coach.userId, clientId)).revoked).toBe(true)
    const res = await call(headers, rpc('tools/call', { name: 'ping', arguments: {} }))
    expect(res.status).toBe(401)
  })

  it('returns 403 when the token lacks write for a write tool', async () => {
    const player = await makeUser('Maya')
    const { token } = await mintOAuthToken(player, 'read')
    const headers = await sessionHeaders(token)
    const res = await call(headers, rpc('tools/call', {
      name: 'player_message_send',
      arguments: { threadId: 'th_x', body: 'hi', draftToken: 'bogus' },
    }, 's'))
    expect(res.status).toBe(200)
    const body = events(await res.text())[0]
    expect(body.result.content[0].text).toMatch(/insufficient_scope/)
  })

  it('refuses a minor at the route with 403 and audits it', async () => {
    const kid = await makeUser('Kid', { onboard: false })
    const { token } = await minorOAuthToken(kid)
    const res = await call(token, rpc('tools/call', { name: 'ping', arguments: {} }))
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ error: 'minor_consent_required' })
    const [row] = await db.query<{ reason: string | null }>(
      `SELECT error_reason AS reason FROM assistant_audit_log WHERE user_id = $1`, [kid.userId])
    expect(row.reason).toBe('minor_consent_required')
  })
})
