import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { clientNameAllowed } from '@/server/modules/connect/preapprovals'

beforeEach(resetDb)

const insertClient = (name: string | null, uris: string[]) =>
  db.query<{ name: string }>(
    `INSERT INTO "oauthClient" (id, "clientId", name, scopes, "redirectUris") VALUES ($1, $2, $3, '[]', $4::jsonb) RETURNING name`,
    [`oac-test-${Math.random().toString(36).slice(2)}`, `cid-${Math.random().toString(36).slice(2)}`, name, JSON.stringify(uris)])

describe('H3 oauth name reservation', () => {
  it('rule helper: reserved names need family hosts', () => {
    expect(clientNameAllowed('Claude', ['https://evil.example/cb'])).toBe(false)
    expect(clientNameAllowed('ChatGPT helper', ['https://evil.example/cb'])).toBe(false)
    expect(clientNameAllowed('Claude', ['https://claude.ai/api/mcp/auth_callback'])).toBe(true)
    expect(clientNameAllowed('ChatGPT', ['https://chatgpt.com/connector_platform_oauth_redirect'])).toBe(true)
    expect(clientNameAllowed('Claude', ['https://claude.ai/x', 'https://evil.example/cb'])).toBe(false)
    expect(clientNameAllowed('My Helper', ['https://evil.example/cb'])).toBe(true)
    expect(clientNameAllowed(null, ['https://evil.example/cb'])).toBe(true)
  })

  it('trigger: a fake Claude is renamed to its own host', async () => {
    const [row] = await insertClient('Claude', ['https://evil.example/cb'])
    expect(row.name).toBe('evil.example')
  })

  it('trigger: the real Claude keeps its name', async () => {
    const [row] = await insertClient('Claude', ['https://claude.ai/api/mcp/auth_callback'])
    expect(row.name).toBe('Claude')
  })
})
