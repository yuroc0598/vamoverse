import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { MY_PAGE_ORIGIN } from '@/lib/my-page'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/settings/profile/mobile',
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: MobilePage } = await import('@/app/(app)/settings/profile/mobile/page')

beforeEach(resetDb)

async function open(userId: string, searchParams: Record<string, string> = {}): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await MobilePage({ searchParams: Promise.resolve(searchParams) })) as ReactElement)
}
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')

describe('Settings → Profile → Mobile is a real signed-in page', () => {
  it('renders number entry for an account with a password: the current number, the new number, the current password and Send code', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await open(maya.userId)
    expect(html).toMatch(/<h1[^>]*>Change mobile number<\/h1>/)
    expect(text(html)).toMatch(/Current mobile \(\d{3}\) \d{3}-\d{4}/)
    expect(html).toContain('>New mobile number<')
    expect(html).toContain('type="password"')
    expect(html).toContain('>Send code<')
    expect(html).not.toContain('Verification code')
  })

  it('comes from and goes back to the same Profile, including the My page origin', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await open(maya.userId)).toMatch(/<a[^>]*href="\/settings\/profile"[^>]*aria-label="Profile"|<a[^>]*aria-label="Profile"[^>]*href="\/settings\/profile"/)
    const fromMyPage = await open(maya.userId, { from: MY_PAGE_ORIGIN })
    expect(fromMyPage).toContain(`href="/settings/profile?from=${MY_PAGE_ORIGIN}"`)
    const hostile = await open(maya.userId, { from: 'https://evil.example/' })
    expect(hostile).toContain('href="/settings/profile"')
    expect(hostile).not.toContain('evil.example')
  })

  it('never renders a password, a code, or a number from the request', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await open(maya.userId, { phone: '+14155550199', code: '000000', password: 'x' })
    expect(html).not.toContain('+14155550199')
    expect(html).not.toContain('000000')
    expect(html).not.toMatch(/value="x"/)
  })

  it('an account with no verified number goes to sign-in before anything renders', async () => {
    const maya = await makeUser('Maya Chen')
    await db.query(`UPDATE users SET phone = NULL, phone_verified_at = NULL WHERE id = $1`, [maya.userId])
    await expect(open(maya.userId)).rejects.toMatchObject({ target: expect.stringContaining('/login') })
  })
})
