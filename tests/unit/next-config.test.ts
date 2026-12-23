import { afterEach, describe, expect, it, vi } from 'vitest'

const load = async () => {
  vi.resetModules()
  return (await import('../../next.config.js')).default
}

afterEach(() => vi.unstubAllEnvs())

describe('next.config', () => {
  it('stops a deploy that does not know the Python server, so the site before it stays up', async () => {
    vi.stubEnv('VERCEL', '1')
    vi.stubEnv('API_URL', '')
    vi.stubEnv('INTERNAL_SECRET', '')
    await expect(load()).rejects.toThrow('Set API_URL and INTERNAL_SECRET')
    vi.stubEnv('API_URL', 'https://api.example.com')
    await expect(load()).rejects.toThrow('Set INTERNAL_SECRET')
  })

  it('sends the API, the old commands and the calendar links to the Python server', async () => {
    vi.stubEnv('VERCEL', '1')
    vi.stubEnv('API_URL', 'https://api.example.com/')
    vi.stubEnv('INTERNAL_SECRET', 'x')
    const { beforeFiles } = await (await load()).rewrites() as { beforeFiles: { source: string; destination: string }[] }
    expect(beforeFiles).toContainEqual({ source: '/v1/:path*', destination: 'https://api.example.com/v1/:path*' })
    expect(beforeFiles).toContainEqual({ source: '/api/:path*', destination: 'https://api.example.com/api/:path*' })
  })

  it('builds on a developer machine without settings', async () => {
    vi.stubEnv('VERCEL', '')
    vi.stubEnv('API_URL', '')
    vi.stubEnv('INTERNAL_SECRET', '')
    expect(await (await load()).rewrites()).toEqual([])
  })
})
