import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))

vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()) , after: () => undefined }))
const { default: BusinessPage } = await import('@/app/(app)/settings/business/page')
const { withPlayers } = await import('@/lib/navigation')

beforeEach(resetDb)

async function login(userId: string) {
  const s = await createSession((await import('@/server/db')).db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
}

describe('setup flow 166', () => {
  it('camp links keep the new kids as picked players', () => {
    expect(withPlayers('/e/evt_1', ['ply_1', 'ply_2'])).toBe('/e/evt_1?players=ply_1%2Cply_2')
    expect(withPlayers('/e/evt_1?players=ply_0', ['ply_1'])).toBe('/e/evt_1?players=ply_0%2Cply_1')
    expect(withPlayers('/today', ['ply_1'])).toBe('/today')
    expect(withPlayers('/e/evt_1', [])).toBe('/e/evt_1')
  })

  it('offerings entry skip hands back to the camp link', async () => {
    const actor = await makeProvider('Coach Casey', { coaching: true })
    await login(actor.userId)
    const html = renderToStaticMarkup(await BusinessPage({ searchParams: Promise.resolve({ welcome: '1', next: '/e/evt_1?players=ply_1' }) }))
    expect(html).toContain('href="/e/evt_1?players=ply_1"')
  })

  it('offerings entry skip without a link goes to next steps', async () => {
    const actor = await makeProvider('Coach Casey', { coaching: true })
    await login(actor.userId)
    const html = renderToStaticMarkup(await BusinessPage({ searchParams: Promise.resolve({ welcome: '1' }) }))
    expect(html).toContain('href="/onboarding?step=next"')
  })

  it('a camp signup keeps its link through setup', async () => {
    const user = await makeUser('Cam Link', { onboard: false })
    await login(user.userId)
    const { default: OnboardingPage } = await import('@/app/onboarding/page')
    const html = renderToStaticMarkup(await OnboardingPage({ searchParams: Promise.resolve({ next: '/e/evt_1' }) }))
    expect(html).toContain('What brings you to Vamoverse?')
  })
})
