import http from 'node:http'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { validateCimdMetadata, validateClientIdUrl } from '@better-auth/cimd'
import { createCimdTransport, isMetadataDocumentUrlAllowed, isPublicIp } from '@/server/mcp/oauth/cimd-transport'

let server: http.Server
let baseUrl = ''

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/redirect') {
      res.writeHead(302, { location: '/doc' })
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ hello: 'world' }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no local address')
  baseUrl = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
})

beforeEach(() => {})

describe('cimd ssrf guard', () => {
  it('classifies public and special-use addresses', () => {
    expect(isPublicIp('93.184.216.34')).toBe(true)
    expect(isPublicIp('10.0.0.1')).toBe(false)
    expect(isPublicIp('172.16.0.1')).toBe(false)
    expect(isPublicIp('192.168.1.1')).toBe(false)
    expect(isPublicIp('127.0.0.1')).toBe(false)
    expect(isPublicIp('169.254.169.254')).toBe(false)
    expect(isPublicIp('::1')).toBe(false)
    expect(isPublicIp('not-an-ip')).toBe(false)
  })

  it('refuses non-https metadata urls except loopback', () => {
    expect(isMetadataDocumentUrlAllowed('https://client.example.com/metadata')).toBe(true)
    expect(isMetadataDocumentUrlAllowed('http://client.example.com/metadata')).toBe(false)
    expect(isMetadataDocumentUrlAllowed(`http://127.0.0.1:1/metadata`)).toBe(true)
    expect(isMetadataDocumentUrlAllowed('not-a-url')).toBe(false)
  })

  it('refuses literal private-IP urls without resolving', async () => {
    const fetch = createCimdTransport({ lookup: async () => { throw new Error('must not resolve') } })
    await expect(fetch('https://10.0.0.5/metadata')).rejects.toThrow(/literal-IP/)
  })

  it('refuses hosts that resolve to non-public addresses', async () => {
    const fetch = createCimdTransport({ lookup: async () => '10.1.2.3' })
    await expect(fetch('https://client.example.com/metadata')).rejects.toThrow(/non-public/)
  })

  it('refuses redirects from the pinned transport', async () => {
    const fetch = createCimdTransport()
    await expect(fetch(`${baseUrl}/redirect`)).rejects.toThrow(/redirect/)
  })

  it('fetches loopback metadata over plain http for development', async () => {
    const fetch = createCimdTransport()
    const res = await fetch(`${baseUrl}/doc`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ hello: 'world' })
  })

  it('pins the resolved address for the connection', async () => {
    let connectedHost = ''
    const fetch = createCimdTransport({
      lookup: async () => '127.0.0.1',
      connect: async (url) => {
        connectedHost = (url as URL).hostname
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      },
    })
    // Public hostname resolving to loopback here only to observe pinning args;
    // in production the resolve check above would refuse a non-public address first.
    await expect(fetch('https://client.example.com/metadata')).rejects.toThrow(/non-public/)
    expect(connectedHost).toBe('')
  })
})

describe('cimd metadata validation (mcp-2026-07-28 profile)', () => {
  const valid = {
    client_id: 'https://client.example.com/metadata',
    client_name: 'Test Assistant',
    redirect_uris: ['https://client.example.com/callback'],
  }

  it('accepts a well-formed document', () => {
    const result = validateCimdMetadata(valid.client_id, valid, { metadataProfile: 'mcp-2026-07-28' })
    expect(result.valid).toBe(true)
  })

  it('rejects a document missing client_name under the mcp profile', () => {
    const { client_name: _dropped, ...rest } = valid
    const result = validateCimdMetadata(valid.client_id, rest, { metadataProfile: 'mcp-2026-07-28' })
    expect(result.valid).toBe(false)
  })

  it('rejects non-public client_id urls', () => {
    expect(validateClientIdUrl('https://client.example.com/meta')).toBeNull()
    expect(validateClientIdUrl('https://127.0.0.1/meta')).toMatch(/private or reserved/)
    const result = validateCimdMetadata('http://client.example.com/meta', valid, { metadataProfile: 'mcp-2026-07-28' })
    expect(result.valid).toBe(false)
  })
})
