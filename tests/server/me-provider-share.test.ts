import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { qrSvg } from '@/server/qr-svg'
import { copyShareLink, SHARE_PAGE_COPY } from '@/lib/client/share-link'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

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
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: MePage } = await import('@/app/(app)/me/page')
const { MeProfile } = await import('@/app/(app)/me/me-profile')
const { SharePageView } = await import('@/app/(app)/me/share/share-page-view')

beforeEach(resetDb)

async function page(userId: string): Promise<ReactElement> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return (await MePage()) as ReactElement
}

function findAll(node: ReactNode, type: unknown, out: ReactElement<Record<string, unknown>>[] = []): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) node.forEach((n) => findAll(n, type, out))
  else if (isValidElement(node)) {
    const el = node as ReactElement<Record<string, unknown>>
    if (el.type === type) out.push(el)
    findAll(el.props.children as ReactNode, type, out)
  }
  return out
}

const html = async (userId: string) => renderToStaticMarkup(await page(userId))
const SHARE_BUTTON = 'aria-label="Share my page"'
const ADULT_BUTTON = 'aria-label="Share my QR"'
// r6 p.14 (UX ruling): both triggers share one Me-scoped look: 44x44, 8px radius, 1px Mint outline, Pearl fill, 23px Ink glyph
const QR_LOOK = ['size-11', 'md:h-11 md:w-11', 'rounded-lg', 'border-emerald-pearl-jade-mint', 'bg-emerald-pearl-pearl-white', 'text-emerald-pearl-text-on-white', '[&amp;&gt;svg]:size-[23px]']
const triggerOf = (m: string, label: string) => m.match(new RegExp(`<(?:button|a)[^>]*class="([^"]*)"[^>]*${label}`))?.[1] ?? ''
const shareHrefOf = (m: string) => m.match(/<a[^>]*href="([^"]*)"[^>]*aria-label="Share my page"/)?.[1] ?? m.match(/<a[^>]*aria-label="Share my page"[^>]*href="([^"]*)"/)?.[1] ?? ''

describe('Me: provider Share my page QR entry', () => {
  it('a coach sees the 44px trailing QR button, never the adult QR, and keeps Public page', async () => {
    const coach = await makeProvider('Alex Rivera')
    const m = await html(coach.userId)
    expect(m).toContain(SHARE_BUTTON)
    expect(m).toContain('data-log="me.shareMyPage"')
    expect(m).toContain('size-11')
    expect(shareHrefOf(m)).toBe('/me/share')
    for (const c of QR_LOOK) expect(triggerOf(m, SHARE_BUTTON)).toContain(c)
    expect(triggerOf(m, SHARE_BUTTON)).not.toMatch(/clay|f1d3c1|rounded-\[10px\]|text-emerald-pearl-emerald-green/)
    expect(m).not.toContain(ADULT_BUTTON)
    expect(m).toContain('href="/me/public"')
    expect(m).not.toMatch(/<\/svg> Share<\/button>/)
    expect(m).not.toContain('role="dialog"')
  })

  it('a paid hitter sees it too', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    expect(await html(hitter.userId)).toContain(SHARE_BUTTON)
  })

  it('an eligible non-provider adult keeps the existing adult QR and never gets the provider QR', async () => {
    const adult = await makeUser('Maya Chen')
    const m = await html(adult.userId)
    expect(m).toContain(ADULT_BUTTON)
    for (const c of QR_LOOK) expect(triggerOf(m, ADULT_BUTTON)).toContain(c)
    expect(m).not.toContain(SHARE_BUTTON)
    expect(m).not.toContain('me.shareMyPage')
  })

  it('a parent with a child gets the adult QR only, and nobody without an authorized share payload gets a provider QR', async () => {
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    const m = await html(dave.userId)
    expect(m).toContain(ADULT_BUTTON)
    expect(m).not.toContain(SHARE_BUTTON)
    const profile = findAll(await page(dave.userId), MeProfile)[0]
    expect(profile.props.providerShare).toBeNull()
  })

  it('the provider payload handed to the client is exactly the server me.get self-share, with a QR drawn from that URL only', async () => {
    const coach = await makeProvider('Alex Rivera')
    const me = await as(coach)('me.get', {})
    const share = me.groups.find((g) => g.key === 'you')!.rows.find((r) => r.key === 'share')!.share!
    const profile = findAll(await page(coach.userId), MeProfile)[0]
    const provided = profile.props.providerShare as { url: string; text: string; qr: string | null }
    expect(provided.url).toBe(share.url)
    expect(provided.text).toBe(share.text)
    expect(provided.url).toMatch(/\/p\/[a-z0-9-]+$/)
    expect(provided.qr).toBe(await qrSvg(share.url))
    expect(Object.keys(provided).sort()).toEqual(['qr', 'text', 'url'])
    expect(JSON.parse(JSON.stringify(provided))).toEqual(provided)
    expect(Object.values(profile.props).every((v) => typeof v !== 'function')).toBe(true)
  })

  it('the share page shows QR, Copy link and Text invite together on first tap — no menu, no isolated QR view', async () => {
    const coach = await makeProvider('Alex Rivera')
    const me = await as(coach)('me.get', {})
    const share = me.groups.find((g) => g.key === 'you')!.rows.find((r) => r.key === 'share')!.share!
    const body = renderToStaticMarkup(createElement(SharePageView, { url: share.url, qr: await qrSvg(share.url) }))
    expect(body).toContain('>Copy link<')
    expect(body).toContain('>Text invite<')
    expect(body).toContain('role="img"')
    expect(body).toContain('data-log="share.qr"')
    expect(body).toContain('data-log="share.copy"')
    expect(body).toContain('data-log="share.textInvite"')
    expect(body).not.toContain(`value="${share.url}"`)
    expect(body).not.toContain('> Share</button>')
    expect(body).not.toMatch(/\/invite|\/q\/|\/connect/)
  })

  it('without a drawable QR the page keeps copy and text invite but shows no QR', () => {
    const body = renderToStaticMarkup(createElement(SharePageView, { url: 'http://localhost:3000/p/alex', qr: null }))
    expect(body).not.toContain('role="img"')
    expect(body).toContain('>Copy link<')
    expect(body).toContain('>Text invite<')
  })
})

describe('copyShareLink', () => {
  it('copies the exact URL once and reports copied', async () => {
    const writeText = vi.fn(async () => undefined)
    const select = vi.fn()
    expect(await copyShareLink('https://x.test/p/a', { writeText }, select)).toBe('copied')
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('https://x.test/p/a')
    expect(select).not.toHaveBeenCalled()
  })

  it('selects the field when the clipboard rejects or is missing', async () => {
    const select = vi.fn()
    expect(await copyShareLink('u', { writeText: async () => { throw new Error('denied') } }, select)).toBe('selected')
    expect(await copyShareLink('u', undefined, select)).toBe('selected')
    expect(select).toHaveBeenCalledTimes(2)
  })

  it('keeps the exact tour strings', () => {
    expect(SHARE_PAGE_COPY.title).toBe('Share my page')
    expect(SHARE_PAGE_COPY.copied).toBe('Link copied.')
    expect(SHARE_PAGE_COPY.selected).toBe('Link selected. Copy it from the field.')
  })
})
