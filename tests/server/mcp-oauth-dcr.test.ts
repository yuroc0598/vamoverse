import { beforeEach, describe, expect, it } from 'vitest'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { resetDb } from '../helpers/db'
import { oauthCall, uniqueIp } from './mcp-oauth-helpers'

beforeEach(async () => {
  dropOAuthAuthCache()
  await resetDb()
})

const register = (body: unknown, ip?: string) => oauthCall('/oauth2/register', { body, ip })

describe('mcp oauth dynamic client registration', () => {
  it('registers a public client with an https redirect URI', async () => {
    const res = await register({
      redirect_uris: ['https://client.example.com/callback'],
      client_name: 'Test Assistant',
      application_type: 'web',
      token_endpoint_auth_method: 'none',
    })
    expect(res.status).toBe(201)
    const body = res.json as Record<string, unknown>
    expect(typeof body.client_id).toBe('string')
    expect(body.redirect_uris).toEqual(['https://client.example.com/callback'])
    expect(body.client_name).toBe('Test Assistant')
    expect(body.client_secret).toBeUndefined()
  })

  it('accepts custom-scheme redirects for native clients', async () => {
    const res = await register({
      redirect_uris: ['com.example.assistant:/callback'],
      client_name: 'Native Assistant',
      application_type: 'native',
    })
    expect(res.status).toBe(201)
    expect((res.json as Record<string, unknown>).client_id).toBeTruthy()
  })

  it('refuses a plain-http redirect URI for a web client', async () => {
    const res = await register({
      redirect_uris: ['http://evil.example.com/callback'],
      client_name: 'Evil',
      application_type: 'web',
    })
    expect(res.status).toBe(400)
    expect(JSON.stringify(res.json)).toMatch(/redirect_uri/i)
  })

  it('rate-limits registrations', async () => {
    const ip = uniqueIp()
    for (let i = 0; i < 5; i++) {
      const res = await register(
        { redirect_uris: [`https://client${i}.example.com/callback`], application_type: 'web' },
        ip,
      )
      expect(res.status).toBe(201)
    }
    const limited = await register({ redirect_uris: ['https://client5.example.com/callback'], application_type: 'web' }, ip)
    expect(limited.status).toBe(429)
  })
})
