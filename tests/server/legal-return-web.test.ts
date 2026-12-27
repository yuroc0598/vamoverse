import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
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
  usePathname: () => '/terms',
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))

const { default: TermsPage } = await import('@/app/(public)/terms/page')
const { default: PrivacyPage } = await import('@/app/(public)/privacy/page')
const { default: HelpPage } = await import('@/app/(app)/help/page')
const { LegalReturn } = await import('@/components/legal-return')

beforeEach(resetDb)

async function signedIn(userId: string) {
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${(await createSession(db, userId, 'web')).token}` })
}
const signedOut = () => { request.headers = new Headers({ host: 'localhost:3000' }) }
async function expand(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(expand))
  if (!isValidElement(node)) return node
  const element = node as ReactElement<{ children?: ReactNode }>
  if (typeof element.type === 'function') return expand(await (element.type as (props: unknown) => Promise<ReactNode> | ReactNode)(element.props))
  if (element.props?.children === undefined) return element
  return { ...element, props: { ...element.props, children: await expand(element.props.children) } } as ReactElement
}
const html = async (node: unknown) => renderToStaticMarkup((await expand((await node) as ReactNode)) as ReactElement)
const page = (Page: typeof TermsPage, params: Record<string, string | string[]>) => html(Page({ searchParams: Promise.resolve(params) }))

describe('Terms and Privacy opened from the legal hub', () => {
  it('show one Terms & privacy return to the hub above the unchanged document for a signed-in app user', async () => {
    const user = await makeUser('Maya Chen')
    await signedIn(user.userId)
    for (const [Page, heading] of [[TermsPage, 'Terms of Service'], [PrivacyPage, 'Privacy Policy']] as const) {
      const m = await page(Page, { from: 'legal' })
      expect(m.match(/href="\/settings\/legal"/g), heading).toHaveLength(1)
      expect(m).toContain('Terms &amp; privacy')
      expect(m).toContain(`<h1 class="text-2xl font-bold">${heading}</h1>`)
      expect(m.indexOf('href="/settings/legal"')).toBeLessThan(m.indexOf(`>${heading}<`))
      expect(m).not.toContain('Draft for legal review before launch.')
      expect(m).toContain('Effective November 1, 2026')
      const direct = await page(Page, { from: 'settings' })
      expect(direct.match(/href="\/settings"/g), heading).toHaveLength(1)
      expect(direct).not.toContain('/settings/legal')
    }
  })

  it('show no return when opened any other way, with an unknown marker, or by a visitor who is signed out', async () => {
    const user = await makeUser('Maya Chen')
    await signedIn(user.userId)
    for (const params of [{}, { from: 'profile' }, { from: ['settings'] }, { from: '//evil.example' }, { from: 'Settings' }]) {
      for (const Page of [TermsPage, PrivacyPage]) expect(await page(Page, params as Record<string, string | string[]>), JSON.stringify(params)).not.toContain('/settings/legal')
    }
    signedOut()
    for (const Page of [TermsPage, PrivacyPage]) {
      const m = await page(Page, { from: 'settings' })
      expect(m).not.toContain('/settings/legal')
      expect(m).toContain('<article')
    }
  })

  it('keep the legal text byte-for-byte whether or not the return is shown', async () => {
    const user = await makeUser('Maya Chen')
    await signedIn(user.userId)
    const article = (m: string) => m.slice(m.indexOf('<article'), m.indexOf('</article>') + '</article>'.length)
    for (const Page of [TermsPage, PrivacyPage]) {
      const without = article(await page(Page, {}))
      const withReturn = article(await page(Page, { from: 'settings' }))
      expect(withReturn).toBe(without)
      expect(without.length).toBeGreaterThan(500)
    }
    expect(await html(LegalReturn({ from: 'legal' }))).toContain('href="/settings/legal"')
    expect(await html(LegalReturn({ from: 'settings' }))).toContain('href="/settings"')
  })
})

describe('Help opened from Settings', () => {
  it('labels its one Back Settings and still goes to Settings', async () => {
    const user = await makeUser('Maya Chen')
    await signedIn(user.userId)
    const m = await html(HelpPage())
    const back = /<a [^>]*href="\/settings"[^>]*>(.*?)<\/a>/.exec(m)
    expect(back).not.toBeNull()
    expect(back![1]).toContain('Settings')
    expect(back![1]).not.toContain('>Me<')
    expect(m.match(/href="\/settings"/g)).toHaveLength(1)
    expect(m).toContain('>Help &amp; support<')
    expect(m.match(/href="\/help\/contact"/g)).toHaveLength(1)
  })
})
