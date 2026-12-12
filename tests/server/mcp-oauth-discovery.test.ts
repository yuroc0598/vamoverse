import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { resetDb } from '../helpers/db'
import { TEST_ORIGIN, oauthCall } from './mcp-oauth-helpers'

beforeEach(async () => {
  dropOAuthAuthCache()
  await resetDb()
})

const EXPECTED_TABLES = [
  'user',
  'session',
  'account',
  'verification',
  'oauthClient',
  'oauthResource',
  'oauthClientResource',
  'oauthRefreshToken',
  'oauthAccessToken',
  'oauthConsent',
  'oauthClientAssertion',
]

describe('mcp oauth discovery', () => {
  it('serves RFC 8414 authorization-server metadata with the MCP endpoints', async () => {
    const res = await oauthCall('/.well-known/oauth-authorization-server')
    expect(res.status).toBe(200)
    const meta = res.json as Record<string, unknown>
    expect(meta.issuer).toBe(`${TEST_ORIGIN}/api/oauth`)
    expect(meta.authorization_endpoint).toBe(`${TEST_ORIGIN}/api/oauth/oauth2/authorize`)
    expect(meta.token_endpoint).toBe(`${TEST_ORIGIN}/api/oauth/oauth2/token`)
    expect(meta.registration_endpoint).toBe(`${TEST_ORIGIN}/api/oauth/oauth2/register`)
    expect(meta.revocation_endpoint).toBe(`${TEST_ORIGIN}/api/oauth/oauth2/revoke`)
    expect(meta.response_types_supported).toContain('code')
    expect(meta.code_challenge_methods_supported).toEqual(['S256'])
    expect(meta.scopes_supported).toEqual(expect.arrayContaining(['read', 'write']))
    expect(meta.grant_types_supported).toEqual(expect.arrayContaining(['authorization_code', 'refresh_token']))
    expect(meta.grant_types_supported).not.toContain('client_credentials')
  })

  it('advertises CIMD support for MCP clients', async () => {
    const res = await oauthCall('/.well-known/oauth-authorization-server')
    const meta = res.json as Record<string, unknown>
    expect(meta.client_id_metadata_document_supported).toBe(true)
  })

  it('has every Better Auth table the authorization server reads and writes', async () => {
    const rows = await db.query<{ name: string }>(
      `SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema()`,
    )
    const names = new Set(rows.map((r) => r.name))
    for (const table of EXPECTED_TABLES) expect(names.has(table)).toBe(true)
  })
})
