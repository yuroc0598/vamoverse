import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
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
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))

const { default: LegalPage } = await import('@/app/(app)/settings/legal/page')

beforeEach(resetDb)

describe('the Terms & privacy hub', () => {
  it('opens Terms and Privacy marked as coming from Settings and keeps its own Back to Settings', async () => {
    const user = await makeUser('Maya Chen')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${(await createSession(db, user.userId, 'web')).token}` })
    const m = renderToStaticMarkup((await LegalPage()) as ReactElement)
    expect(m.match(/href="\/terms\?from=settings"/g)).toHaveLength(1)
    expect(m.match(/href="\/privacy\?from=settings"/g)).toHaveLength(1)
    expect(m.match(/href="\/settings"/g)).toHaveLength(1)
    expect(m).toContain('>Terms &amp; privacy<')
    expect(m).toContain('>Terms<')
    expect(m).toContain('>Privacy<')
    expect(m).not.toMatch(/href="\/(terms|privacy)"/)
  })

  it('renders the r6 Emerald page: header with Back to Settings, one white sheet and two document rows', async () => {
    const user = await makeUser('Maya Chen')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${(await createSession(db, user.userId, 'web')).token}` })
    const m = renderToStaticMarkup((await LegalPage()) as ReactElement)
    expect(m.match(/data-ep-page/g)).toHaveLength(1)
    expect(m.match(/data-ep-sheet/g)).toHaveLength(1)
    expect(m).toMatch(/<h1[^>]*>Terms &amp; privacy<\/h1>/)
    expect(m).toMatch(/aria-label="Settings"/)
    expect(m).toContain('data-log="settings.terms"')
    expect(m).toContain('data-log="settings.privacy"')
    expect(m.match(/<li>/g)).toHaveLength(2)
    expect(m).not.toMatch(/clay-|#f9f9fa|#ededee/)
  })
})
