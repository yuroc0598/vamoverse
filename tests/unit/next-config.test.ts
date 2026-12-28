import { afterEach, describe, expect, it, vi } from 'vitest'

const load = async () => {
  vi.resetModules()
  return (await import('../../next.config.js')).default
}

afterEach(() => vi.unstubAllEnvs())

describe('next.config', () => {
  it('sends the API and the calendar links to the Python server', async () => {
    vi.stubEnv('API_URL', 'https://api.example.com/')
    const { beforeFiles } = await (await load()).rewrites() as { beforeFiles: { source: string; destination: string }[] }
    expect(beforeFiles).toContainEqual({ source: '/v1/:path*', destination: 'https://api.example.com/v1/:path*' })
    expect(beforeFiles).toContainEqual({ source: '/api/:path*', destination: 'https://api.example.com/api/:path*' })
  })

  it('lets nobody keep a copy of the page of a coach, because it shows the bookings of the person who looks at it', async () => {
    const rules = await (await load()).headers() as { source: string; headers: { key: string; value: string }[] }[]
    expect(rules.filter((rule) => rule.headers.some(({ key }) => key === 'Cache-Control'))).toEqual([{ source: '/p/:slug', headers: [{ key: 'Cache-Control', value: 'private, no-store' }] }])
    expect((await import('@/app/(public)/p/[slug]/page')).dynamic).toBe('force-dynamic')
  })

  it('keeps secret links out of the log of the website: calendars, QR codes and where to go after signing in', async () => {
    const { ignore } = (await load() as { logging: { incomingRequests: { ignore: RegExp[] } } }).logging.incomingRequests
    const logged = (url: string) => !ignore.some((pattern) => pattern.test(url))
    for (const secret of [`/api/calendar/provider/${'0'.repeat(64)}.ics`, '/q/K7Q2', '/login?next=/q/K7Q2', '/login?next=%2Fq%2FK7Q2', '/onboarding?next=%2Flogin%3Fnext%3D%252Fq%252FK7Q2']) expect(logged(secret), secret).toBe(false)
    for (const plain of ['/find', '/login?next=/calendar', '/questions', '/api/ready']) expect(logged(plain), plain).toBe(true)
  })

  it('asks the server of the same machine when no address is given', async () => {
    vi.stubEnv('API_URL', '')
    const { beforeFiles } = await (await load()).rewrites()
    expect(beforeFiles).toContainEqual({ source: '/v1/:path*', destination: 'http://127.0.0.1:8000/v1/:path*' })
  })
})
