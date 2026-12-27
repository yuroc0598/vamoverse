import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { matchAppRoute } from '@/lib/app-routes'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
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
vi.mock('next/image', () => ({ default: () => null }))

const { default: MyPage } = await import('@/app/(app)/me/my-page/page')
const { default: ProfilePage } = await import('@/app/(app)/settings/profile/page')
const { default: MePage } = await import('@/app/(app)/me/page')

beforeEach(resetDb)

async function signIn(userId: string) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
}
const myPage = async (userId: string) => { await signIn(userId); return renderToStaticMarkup((await MyPage()) as ReactElement) }
const profile = async (userId: string, from?: string) => { await signIn(userId); return renderToStaticMarkup((await ProfilePage({ searchParams: Promise.resolve(from ? { from } : {}) })) as ReactElement) }
const redirectOf = async (run: () => Promise<unknown>) => run().then(() => null, (e: { target?: string }) => e.target ?? 'error')
const junior = (dave: Awaited<ReturnType<typeof makeUser>>) => as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } } as never)

describe('My page: a self-only screen for a non-provider', () => {
  it('shows only the viewer’s own avatar, name, handle and real rating, with Back to Me and Edit into the existing Profile', async () => {
    const maya = await makeUser('Maya Chen')
    await db.query(`UPDATE players SET ntrp = 3.5 WHERE id = $1`, [maya.playerId])
    const html = await myPage(maya.userId)
    expect(html).toContain('Maya Chen')
    expect(html).toMatch(/@[a-z0-9._-]+/)
    expect(html).toContain('NTRP 3.5')
    expect(html).toContain('>Player<')
    expect(html).not.toContain('>Parent<')
    expect(html.indexOf('>Player<')).toBeLessThan(html.indexOf('NTRP 3.5'))
    expect(html).toContain('data-log="myPage.card"')
    expect(html).toContain('>My page<')
    expect(html).toMatch(/<a aria-label="Me"[^>]*href="\/me"/)
    expect(html).toContain('href="/settings/profile?from=my-page"')
    expect(html).toContain('data-log="myPage.edit"')
    expect(html).not.toMatch(/\/players\/|\/crew\/|ply_|usr_|\/q\//)
    expect(html).not.toContain('Add your rating')
  })

  it('draws one bordered identity card, then separate full-width outlined buttons with no icon or chevron, Edit first and Start coaching second', async () => {
    const html = await myPage((await makeUser('Maya Chen')).userId)
    const card = html.indexOf('data-log="myPage.card"')
    const edit = html.indexOf('data-log="myPage.edit"')
    const start = html.indexOf('data-log="myPage.startCoaching"')
    expect(card).toBeGreaterThan(-1)
    expect(card).toBeLessThan(edit)
    expect(edit).toBeLessThan(start)
    const portrait = html.slice(card, edit)
    expect(portrait).toMatch(/<span[^>]*class="[^"]*rounded-full[^"]*"[^>]*style="width:72px;height:72px"/)
    expect(portrait).not.toContain('border-radius:')
    const links = [...html.matchAll(/<a [^>]*data-log="myPage\.(edit|startCoaching)"[^>]*>[^<]*<\/a>/g)].map((m) => m[0])
    expect(links).toHaveLength(2)
    for (const link of links) {
      expect(link).toContain('w-full')
      expect(link).toContain('h-11')
      expect(link).toContain('border-clay-500')
      expect(link).toContain('bg-white')
      expect(link).toContain('text-clay-500')
      expect(link).not.toContain('<svg')
    }
    expect(html).toMatch(/<div class="[^"]*rounded-xl border bg-white[^"]*" data-log="myPage\.card"/)
    expect(html).not.toContain('lucide-rocket')
    expect(html).not.toContain('lucide-chevron-right')
    expect(html).not.toContain('lucide-camera')
  })

  it('offers Start coaching, pointing at the existing setup form, to a confirmed adult player', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await myPage(maya.userId)
    expect(html).toContain('href="/settings/business?welcome=1&amp;from=my-page"')
    expect(html).toContain('>Start coaching<')
    expect(html).toContain('data-log="myPage.startCoaching"')
    expect(matchAppRoute('/settings/business?welcome=1')?.route.screen).toBe('settingsBusiness')
  })

  it('routes /me/my-page/edit to the native MyPageEdit screen', async () => {
    expect(matchAppRoute('/me/my-page/edit')?.route.screen).toBe('myPageEdit')
  })

  it('offers a confirmed adult parent the same Start coaching, after Edit, to the same setup form, with the Parent label and nothing about the children', async () => {
    const dave = await makeUser('Dave Kim')
    await junior(dave)
    const html = await myPage(dave.userId)
    expect(html).toContain('Dave Kim')
    expect(html).toContain('>Parent<')
    expect(html).not.toContain('>Player<')
    expect(html).toContain('href="/settings/profile?from=my-page"')
    expect(html.match(/data-log="myPage\.(edit|startCoaching)"/g)).toEqual(['data-log="myPage.edit"', 'data-log="myPage.startCoaching"'])
    expect(html).toContain('href="/settings/business?welcome=1&amp;from=my-page"')
    expect(html).toContain('>Start coaching<')
    expect((html.match(/max-md:h-12/g) ?? []).length).toBe(2)
    expect(html).not.toContain('Noah')
    expect(html).not.toContain('Add your rating')
    expect(html).not.toContain('NTRP')
    expect(html).not.toContain('UTR')
  })

  it('shows an adult who has not confirmed adulthood no Start coaching, whether player or parent', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await myPage(maya.userId)).toContain('Start coaching')
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [maya.userId])
    expect(await myPage(maya.userId)).not.toContain('Start coaching')
    const dave = await makeUser('Dave Kim')
    await junior(dave)
    expect(await myPage(dave.userId)).toContain('Start coaching')
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [dave.userId])
    const unconfirmed = await myPage(dave.userId)
    expect(unconfirmed).not.toContain('Start coaching')
    expect(unconfirmed).toContain('data-log="myPage.edit"')
  })

  it('sends a provider to their public page, and a signed-out visitor to sign in, with no snapshot rendered either way', async () => {
    const coach = await makeProvider('Alex Rivera')
    await signIn(coach.userId)
    expect(await redirectOf(() => MyPage())).toBe('/me/public')
    request.headers = new Headers({ host: 'localhost:3000' })
    const target = await redirectOf(() => MyPage())
    expect(target).toMatch(/^\/(login|sign-?in)/)
  })
})

describe('the Me header and Settings → Profile Back', () => {
  it('opens nothing from the Me header: Edit profile and Share are the only entries, and My page still renders on its own route', async () => {
    const maya = await makeUser('Maya Chen')
    await signIn(maya.userId)
    const player = renderToStaticMarkup((await MePage()) as ReactElement)
    expect(player).not.toContain('href="/me/my-page"')
    expect(player).not.toContain('Open My page')
    expect(player).toContain('data-log="me.editProfile"')
    expect(player).toContain('data-log="me.share"')
    const coach = await makeProvider('Alex Rivera')
    await signIn(coach.userId)
    const provider = renderToStaticMarkup((await MePage()) as ReactElement)
    expect(provider).not.toContain('aria-label="Open your public page"')
    expect(provider).not.toContain('href="/me/public"')
    expect(provider).not.toContain('href="/me/my-page"')
  })

  it('Profile goes Back to My page only from the fixed my-page origin, and otherwise to Settings', async () => {
    const maya = await makeUser('Maya Chen')
    const back = (html: string) => /<a[^>]*href="([^"]+)"[^>]*data-log="me.subBack"/.exec(html)?.[1] ?? /<a[^>]*data-log="me.subBack"[^>]*href="([^"]+)"/.exec(html)?.[1]
    expect(back(await profile(maya.userId, 'my-page'))).toBe('/me/my-page')
    expect(await profile(maya.userId, 'my-page')).toContain('aria-label="My page"')
    expect(back(await profile(maya.userId))).toBe('/settings')
    expect(back(await profile(maya.userId, '/me/public'))).toBe('/settings')
    expect(back(await profile(maya.userId, 'https://evil.example'))).toBe('/settings')
  })

  it('tightens the title, name, gutters, portrait and Edit for a parent on mobile only, keeping desktop and the exact shared header', async () => {
    const dave = await makeUser('Dave Kim')
    await junior(dave)
    const html = await myPage(dave.userId)
    expect(html).toContain('max-md:[&amp;_h1]:text-[17px]')
    expect(html).toContain('max-md:[&amp;_h1]:font-bold')
    expect(html).toContain('max-md:[&amp;_h1]:tracking-normal')
    expect(html).toMatch(/<div class="space-y-3 px-4 max-md:px-0">/)
    expect(html).toContain('max-md:!h-[60px]')
    expect(html).toContain('max-md:!w-[60px]')
    expect(html).toContain('max-md:text-base')
    expect(html).toContain('max-md:text-[15px]')
    expect(html).toContain('max-md:h-12')
    expect(html).toMatch(/<a aria-label="Me"[^>]*data-log="me\.subBack"/)
    expect((html.match(/data-log="me\.subBack"/g) ?? []).length).toBe(1)
    expect((html.match(/<h1/g) ?? []).length).toBe(1)
    expect(html).toContain('text-[clamp(1.5rem,3.4vw,2.15rem)]')
    expect(html).toContain('text-[clamp(1.28rem,3.1vw,1.7rem)]')
    expect(html).toMatch(/style="[^"]*width:72px;height:72px/)
    expect(html).toContain('rounded-full')
    expect(html).not.toMatch(/lucide-camera|<time/)
  })

  it('applies the same compact mobile treatment to an eligible player as to a parent, with both actions at 48px and every desktop class intact', async () => {
    const maya = await makeUser('Maya Chen')
    await db.query(`UPDATE players SET ntrp = 3.5 WHERE id = $1`, [maya.playerId])
    const html = await myPage(maya.userId)
    const dave = await makeUser('Dave Kim')
    await junior(dave)
    const parent = await myPage(dave.userId)
    for (const token of ['max-md:[&amp;_h1]:text-[17px]', 'max-md:[&amp;_h1]:font-bold', 'max-md:[&amp;_h1]:tracking-normal', 'max-md:!h-[60px]', 'max-md:!w-[60px]', 'max-md:text-base', 'max-md:text-[15px]', 'max-md:h-12']) {
      expect(html, token).toContain(token)
      expect(parent, token).toContain(token)
    }
    expect(html).toMatch(/<div class="space-y-3 px-4 max-md:px-0">/)
    expect(html).toMatch(/<div class="[^"]*max-md:\[&amp;_h1\]:text-\[17px\][^"]*"><div class="flex items-center gap-2"><a aria-label="Me"/)
    const links = [...html.matchAll(/<a [^>]*class="([^"]*)"[^>]*data-log="myPage\.(edit|startCoaching)"/g)].map((m) => ({ cls: m[1].split(' '), log: m[2] }))
    expect(links.map((l) => l.log)).toEqual(['edit', 'startCoaching'])
    for (const link of links) for (const token of ['max-md:h-12', 'h-11', 'w-full', 'border-clay-500', 'bg-white', 'text-clay-500']) expect(link.cls, `${link.log} ${token}`).toContain(token)
    expect((html.match(/max-md:h-12/g) ?? []).length).toBe(2)
    expect(html).toContain('text-[clamp(1.5rem,3.4vw,2.15rem)]')
    expect(html).toContain('text-[clamp(1.28rem,3.1vw,1.7rem)]')
    expect(html).toMatch(/style="[^"]*width:72px;height:72px/)
    expect(html).toContain('rounded-full')
    expect(html).not.toMatch(/lucide-camera|<time/)
    expect((html.match(/data-log="me\.subBack"/g) ?? []).length).toBe(1)
    expect((html.match(/<h1/g) ?? []).length).toBe(1)
  })

  it('leaves the rating line, the links, the order, the labels and the eligibility gate exactly as they were for a player', async () => {
    const maya = await makeUser('Maya Chen')
    await db.query(`UPDATE players SET ntrp = 3.5 WHERE id = $1`, [maya.playerId])
    const html = await myPage(maya.userId)
    expect(html).toMatch(/<p class="text-sm text-muted-foreground">NTRP 3\.5<\/p>/)
    expect(html).toContain('href="/settings/profile?from=my-page"')
    expect(html).toContain('href="/settings/business?welcome=1&amp;from=my-page"')
    expect(html.indexOf('data-log="myPage.edit"')).toBeLessThan(html.indexOf('data-log="myPage.startCoaching"'))
    expect(html).toContain('>Edit<')
    expect(html).toContain('>Start coaching<')
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [maya.userId])
    const ineligible = await myPage(maya.userId)
    expect(ineligible).not.toContain('Start coaching')
    expect((ineligible.match(/max-md:h-12/g) ?? []).length).toBe(1)
    expect(ineligible).toContain('max-md:!h-[60px]')
  })

  it('keeps the old presentation when the role is unknown (stale or conflicting projection), and still offers Start coaching because it depends on the actor, not the role label', async () => {
    vi.resetModules()
    vi.doMock('@/lib/settings-layout', async (orig) => ({ ...(await orig<typeof import('@/lib/settings-layout')>()), canAddFirstChild: async () => true }))
    try {
      const { default: UnknownRolePage } = await import('@/app/(app)/me/my-page/page')
      const dave = await makeUser('Dave Kim')
      await junior(dave)
      await signIn(dave.userId)
      const html = renderToStaticMarkup((await UnknownRolePage()) as ReactElement)
      expect(html).not.toContain('max-md:')
      expect(html).toMatch(/<div class="space-y-3 px-4">/)
      expect(html).not.toContain('>Player<')
      expect(html).not.toContain('>Parent<')
      expect(html).toContain('data-log="myPage.edit"')
      expect(html).toContain('data-log="myPage.startCoaching"')
      expect(html).toContain('href="/settings/business?welcome=1&amp;from=my-page"')
    } finally {
      vi.doUnmock('@/lib/settings-layout')
      vi.resetModules()
    }
  })
})
