import { afterEach, describe, expect, it, vi } from 'vitest'

const load = async () => {
  vi.resetModules()
  return (await import('../../next.config.js')).default
}

afterEach(() => vi.unstubAllEnvs())

describe('next.config', () => {
  it('sends the API, the old commands and the calendar links to the Python server', async () => {
    vi.stubEnv('API_URL', 'https://api.example.com/')
    const { beforeFiles } = await (await load()).rewrites() as { beforeFiles: { source: string; destination: string }[] }
    expect(beforeFiles).toContainEqual({ source: '/v1/:path*', destination: 'https://api.example.com/v1/:path*' })
    expect(beforeFiles).toContainEqual({ source: '/api/:path*', destination: 'https://api.example.com/api/:path*' })
  })

  it('builds on a developer machine without settings', async () => {
    vi.stubEnv('API_URL', '')
    expect(await (await load()).rewrites()).toEqual([])
  })
})
