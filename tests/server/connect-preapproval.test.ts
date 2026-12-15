import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { registeredClient, uniqueIp } from './mcp-oauth-helpers'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { revokeConnectGrant } from '@/server/modules/connect/grants'
import {
  checkPreapprovalAllowed,
  consumePreapproval,
  familyForRedirectUri,
  matchPreapproval,
  upsertPreapproval,
} from '@/server/modules/connect/preapprovals'

// Option (iii) server slice: table + redirect-host family matching +
// single-use check-and-set + minors + audit + 24h expiry + Disconnect burns.

beforeEach(async () => {
  vi.stubEnv('VAMO_CONNECTOR', '1')
  dropOAuthAuthCache()
  await resetDb()
})
afterEach(() => { vi.unstubAllEnvs() })

describe('family matching is by registered redirect host, never client name', () => {
  it.each([
    ['https://claude.ai/api/mcp/auth_callback', 'claude'],
    ['https://chatgpt.com/connector_platform_oauth_redirect', 'chatgpt'],
    ['https://chatgpt.com/connector/oauth/abc123', 'chatgpt'],
    ['https://client.example.com/callback', null],
    ['https://claude.ai.evil.com/callback', null],
    ['http://localhost:8787/callback', null],
    ['not-a-url', null],
  ])('%s → %s', (uri, family) => {
    expect(familyForRedirectUri(uri)).toBe(family)
  })

  it('other never matches, even on its own host', () => {
    expect(familyForRedirectUri('https://other-assistant.example.com/cb')).toBeNull()
  })
})

describe('pre-approval match and consume', () => {
  it('matches same user + host family + scope within level, then single-use consumes', async () => {
    const user = await makeUser('Pat')
    const clientId = await registeredClient({ ip: uniqueIp(), redirectUri: 'https://claude.ai/api/mcp/auth_callback', name: 'Claude' })
    await upsertPreapproval(db, user.userId, 'claude', 'read write')
    const match = await matchPreapproval(db, user.userId, clientId, 'read', 'https://claude.ai/api/mcp/auth_callback')
    expect(match).toMatchObject({ family: 'claude' })
    expect(await consumePreapproval(db, user.userId, 'claude')).toBe(true)
    expect(await consumePreapproval(db, user.userId, 'claude')).toBe(false)
    expect(await matchPreapproval(db, user.userId, clientId, 'read', 'https://claude.ai/api/mcp/auth_callback')).toBeNull()
  })

  it('binds to the request redirect_uri, never any-registered', async () => {
    const user = await makeUser('Pat')
    const claudeCb = 'https://claude.ai/api/mcp/auth_callback'
    const evil = 'https://evil.example.com/cb'
    const clientId = await registeredClient({ ip: uniqueIp(), redirectUris: [claudeCb, evil], name: 'Claude' })
    await upsertPreapproval(db, user.userId, 'claude', 'read write')
    // The evil request is registered, but its host maps to no family: manual consent.
    expect(await matchPreapproval(db, user.userId, clientId, 'read', evil)).toBeNull()
    // Unregistered outright: manual consent.
    expect(await matchPreapproval(db, user.userId, clientId, 'read', 'https://unregistered.example.com/cb')).toBeNull()
    // The approved callback still matches (match consumes nothing).
    expect(await matchPreapproval(db, user.userId, clientId, 'read', claudeCb)).toMatchObject({ family: 'claude' })
  })

  it('lets exactly one concurrent consume win', async () => {
    const user = await makeUser('Pat')
    await upsertPreapproval(db, user.userId, 'claude', 'read')
    const wins = await Promise.all([
      consumePreapproval(db, user.userId, 'claude'),
      consumePreapproval(db, user.userId, 'claude'),
    ])
    expect(wins.filter(Boolean)).toHaveLength(1)
  })

  it('accepts the hyphen scope form', async () => {
    const user = await makeUser('Pat')
    const clientId = await registeredClient({ ip: uniqueIp(), redirectUri: 'https://claude.ai/api/mcp/auth_callback' })
    await upsertPreapproval(db, user.userId, 'claude', 'read-write')
    expect(await matchPreapproval(db, user.userId, clientId, 'read write', 'https://claude.ai/api/mcp/auth_callback')).toMatchObject({ family: 'claude' })
  })

  it.each([
    { name: 'wrong host', redirectUri: 'https://client.example.com/callback', family: 'claude' as const, scope: 'read', request: 'read' },
    { name: 'name-squat on evil host', redirectUri: 'https://evil.example.com/cb', family: 'claude' as const, scope: 'read', request: 'read' },
    { name: 'wider scope than approved', redirectUri: 'https://claude.ai/api/mcp/auth_callback', family: 'claude' as const, scope: 'read', request: 'read write' },
    { name: 'other family never auto-approves', redirectUri: 'https://client.example.com/callback', family: 'other' as const, scope: 'read write', request: 'read' },
  ])('no match: $name', async ({ redirectUri, family, scope, request }) => {
    const user = await makeUser('Pat')
    const clientId = await registeredClient({ ip: uniqueIp(), redirectUri, name: 'Claude Official' })
    await upsertPreapproval(db, user.userId, family, scope)
    expect(await matchPreapproval(db, user.userId, clientId, request, redirectUri)).toBeNull()
  })

  it('no match when expired, used, or another user', async () => {
    const user = await makeUser('Pat')
    const stranger = await makeUser('Sam')
    const clientId = await registeredClient({ ip: uniqueIp(), redirectUri: 'https://claude.ai/api/mcp/auth_callback' })
    await upsertPreapproval(db, user.userId, 'claude', 'read')
    await db.query(`UPDATE assistant_preapprovals SET expires_at = now() - interval '1 hour' WHERE user_id = $1`, [user.userId])
    expect(await matchPreapproval(db, user.userId, clientId, 'read', 'https://claude.ai/api/mcp/auth_callback')).toBeNull()
    expect(await matchPreapproval(db, stranger.userId, clientId, 'read', 'https://claude.ai/api/mcp/auth_callback')).toBeNull()
  })

  it('audits create and consume', async () => {
    const user = await makeUser('Pat')
    await upsertPreapproval(db, user.userId, 'claude', 'read')
    expect(await consumePreapproval(db, user.userId, 'claude')).toBe(true)
    const rows = await db.query<{ command: string; status: string }>(
      `SELECT command, status FROM assistant_audit_log WHERE user_id = $1 ORDER BY created_at, command`, [user.userId])
    expect(rows.map((r) => `${r.command}:${r.status}`)).toEqual(['preapproval.create:ok', 'preapproval.consume:ok'])
  })
})

describe('minors and disconnect', () => {
  it('refuses a minor at intent time and audits the denial', async () => {
    const young = await makeUser('Young')
    await db.query(`UPDATE players SET birth_date = CURRENT_DATE - interval '10 years' WHERE user_id = $1 AND guardian_user_id IS NULL`, [young.userId])
    await expect(checkPreapprovalAllowed(db, young.userId)).rejects.toMatchObject({
      details: expect.objectContaining({ reason: 'minor_consent_required' }),
    })
    const [row] = await db.query<{ status: string }>(
      `SELECT status FROM assistant_audit_log WHERE user_id = $1`, [young.userId])
    expect(row.status).toBe('denied')
  })

  it('allows a set-up adult', async () => {
    const adult = await makeUser('Adult')
    await expect(checkPreapprovalAllowed(db, adult.userId)).resolves.toBeUndefined()
  })

  it('Disconnect burns the pre-approval with the tokens', async () => {
    const user = await makeUser('Pat')
    const clientId = await registeredClient({ ip: uniqueIp(), redirectUri: 'https://claude.ai/api/mcp/auth_callback' })
    await upsertPreapproval(db, user.userId, 'claude', 'read')
    await revokeConnectGrant(db, user.userId, clientId)
    expect(await db.query(`SELECT 1 FROM assistant_preapprovals WHERE user_id = $1`, [user.userId])).toEqual([])
    expect(await matchPreapproval(db, user.userId, clientId, 'read', 'https://claude.ai/api/mcp/auth_callback')).toBeNull()
  })
})
