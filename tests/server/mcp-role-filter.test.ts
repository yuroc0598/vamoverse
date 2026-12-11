import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { db } from '@/server/db'
import { newId } from '@/server/ids'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { mintOAuthToken } from './mcp-oauth-mint'
import { POST } from '@/app/api/mcp/[transport]/route'

afterEach(() => { vi.unstubAllEnvs() })
beforeEach(async () => { vi.stubEnv('VAMO_CONNECTOR', '1'); dropOAuthAuthCache(); await resetDb() })

async function listTools(token: string): Promise<string[]> {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }
  const init = await POST(new NextRequest('http://localhost:3000/api/mcp', {
    method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 'i', method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } }),
  }))
  expect(init.status).toBe(200)
  const sessionId = init.headers.get('mcp-session-id')
  await init.text()
  const callHeaders = sessionId ? { ...headers, 'mcp-session-id': sessionId } : headers
  const list = await POST(new NextRequest('http://localhost:3000/api/mcp', {
    method: 'POST', headers: callHeaders, body: JSON.stringify({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} }),
  }))
  expect(list.status).toBe(200)
  const bodies = (await list.text()).split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)))
  return bodies[0].result.tools.map((t: { name: string }) => t.name)
}

describe('mcp role-filtered tools/list', () => {
  it('lists ping plus only the caller role tools', async () => {
    const coach = await makeProvider('Coach Alex')
    const { token: coachToken } = await mintOAuthToken(coach)
    const coachTools = await listTools(coachToken)
    expect(coachTools).toContain('ping')
    expect(coachTools).toContain('coach_schedule_list')
    expect(coachTools.some((t) => t.startsWith('player_') || t.startsWith('parent_') || t.startsWith('hitter_'))).toBe(false)

    const hitter = await makeProvider('Sam Hit', { coaching: false, hitting: true })
    const { token: hitterToken } = await mintOAuthToken(hitter)
    const hitterTools = await listTools(hitterToken)
    expect(hitterTools).toContain('ping')
    expect(hitterTools.some((t) => t.startsWith('coach_') || t.startsWith('player_') || t.startsWith('parent_'))).toBe(false)

    const player = await makeUser('Maya')
    const { token: playerToken } = await mintOAuthToken(player)
    const playerTools = await listTools(playerToken)
    expect(playerTools).toContain('ping')
    expect(playerTools).toContain('player_lessons')
    expect(playerTools.some((t) => t.startsWith('coach_') || t.startsWith('parent_') || t.startsWith('hitter_'))).toBe(false)

    const parent = await makeUser('Dave')
    await db.query(`INSERT INTO players (id, guardian_user_id, display_name, birth_date) VALUES ($1, $2, 'Kiddo', CURRENT_DATE - interval '10 years')`, [newId('ply'), parent.userId])
    const { token: parentToken } = await mintOAuthToken(parent)
    await db.query(`UPDATE assistant_grants SET roles = '{parent}' WHERE user_id = $1`, [parent.userId])
    const parentTools = await listTools(parentToken)
    expect(parentTools).toContain('ping')
    expect(parentTools).toContain('parent_children')
    expect(parentTools.some((t) => t.startsWith('coach_') || t.startsWith('player_') || t.startsWith('hitter_'))).toBe(false)
  })
})
