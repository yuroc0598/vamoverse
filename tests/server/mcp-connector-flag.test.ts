import { describe, expect, it, vi } from 'vitest'
import { connectorOffResponse } from '@/server/modules/connect/flag'
import * as bare from '@/app/api/mcp/route'

describe('mcp route connector flag', () => {
  it('serves traffic while the flag is on', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '1')
    expect(connectorOffResponse()).toBeNull()
  })

  it('refuses with connector_off while the flag is off', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '0')
    const res = connectorOffResponse()!
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'connector_off' })
  })

  it('defaults ON when the env var is unset', async () => {
    vi.stubEnv('VAMO_CONNECTOR', '')
    delete process.env.VAMO_CONNECTOR
    expect(connectorOffResponse()).toBeNull()
  })

  it('exposes the same handler on the bare path (POST/GET/DELETE)', () => {
    expect(typeof bare.POST).toBe('function')
    expect(typeof bare.GET).toBe('function')
    expect(typeof bare.DELETE).toBe('function')
  })
})
