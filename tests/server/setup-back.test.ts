import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db, resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { addJunior, getMePage } from '@/api/sdk.gen'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers(), pathname: '/settings/business', failMe: false }))
vi.mock('@/web/ask', async (original) => {
  const mod = await original<typeof import('@/web/ask')>()
  const { getMePage } = await import('@/api/sdk.gen')
  return {
    ...mod,
    ask: ((operation: unknown, wish?: unknown) => {
      if (operation !== getMePage || !request.failMe) return (mod.ask as (op: unknown, w?: unknown) => Promise<unknown>)(operation, wish)
      return Promise.reject(new Error('offline'))
    }) as typeof mod.ask,
  }
})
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
  usePathname: () => request.pathname,
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))
vi.mock('next/image', () => ({ default: () => null }))

const { default: BusinessPage } = await import('@/app/(app)/settings/business/page')
const { default: SettingsLayout } = await import('@/app/(app)/settings/layout')
const { default: MePage } = await import('@/app/(app)/me/page')
const { BackToMe } = await import('@/components/back-to-me')

beforeEach(async () => { request.failMe = false; await resetDb() })

type Params = { welcome?: string | string[]; next?: string | string[]; from?: string | string[] }
async function signIn(userId: string) {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
}
const page = async (userId: string, params: Params) => { await signIn(userId); request.pathname = '/settings/business'; return (await BusinessPage({ searchParams: Promise.resolve(params) as never })) as ReactElement }
const business = async (userId: string, params: Params) => renderToStaticMarkup(await page(userId, params))
const composed = async (userId: string, params: Params) => renderToStaticMarkup(SettingsLayout({ children: await page(userId, params) }) as ReactElement)
const backs = (html: string) => [...html.matchAll(/<a [^>]*>(?:(?!<\/a>).)*lucide-chevron-left(?:(?!<\/a>).)*<\/a>/gs)].map((m) => m[0])
const toMe = renderToStaticMarkup(BackToMe() as ReactElement)
const junior = (dave: Awaited<ReturnType<typeof makeUser>>) => as(dave)(addJunior, { body: { displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } } })

const MARKED: Params = { welcome: '1', from: 'my-page' }

function expectOnlyMyPageBack(html: string) {
  const all = backs(html)
  expect(all).toHaveLength(1)
  expect(all[0]).toContain('href="/me/my-page"')
  expect(all[0]).toContain('My page')
  expect(all[0]).not.toContain('href="/me"')
}
function expectOnlySetupBack(html: string) {
  const all = backs(html)
  expect(all).toHaveLength(1)
  expect(all[0]).toContain('href="/today"')
  expect(html).not.toContain('href="/me/my-page"')
}
function expectOnlyMeBack(html: string) {
  expect(backs(html)).toEqual([toMe])
  expect(html).not.toContain('href="/me/my-page"')
}

describe('the setup Back for an eligible player entering from My page', () => {
  it('renders exactly one accessible My page Back to the exact root-relative route, not the Me Back', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await business(maya.userId, MARKED)
    expectOnlyMyPageBack(html)
    expect(html).toContain('Coach or offer paid hitting')
    expect(html).toContain('Get started')
    expect(html.indexOf('lucide-chevron-left')).toBeLessThan(html.indexOf('<section'))
  })

  it('stays exactly one Back inside the shared Settings layout, with the layout fallback delegated to the route', async () => {
    const maya = await makeUser('Maya Chen')
    expectOnlyMyPageBack(await composed(maya.userId, MARKED))
    expectOnlyMeBack(await composed(maya.userId, { welcome: '1' }))
  })

  it('keeps the previous Business frame: the Back first, then the same space-y-6 content stack', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await composed(maya.userId, { welcome: '1' })
    expect(html.startsWith('<div class="mx-auto max-w-3xl space-y-4 has-[[data-ep-page]]:max-w-none has-[[data-ep-page]]:space-y-0"><div class="space-y-6 has-[[data-ep-page]]:space-y-0"><div class="space-y-4">' + toMe + '<div class="space-y-6"><section')).toBe(true)
  })

  it('opens from the real My page link target', async () => {
    const maya = await makeUser('Maya Chen')
    await signIn(maya.userId)
    const url = new URL('/settings/business?welcome=1&from=my-page', 'http://localhost')
    expectOnlyMyPageBack(await business(maya.userId, { welcome: url.searchParams.get('welcome')!, from: url.searchParams.getAll('from')[0] }))
  })
})

describe('markers that must never produce the My page Back', () => {
  const spoofs: [string, Params][] = [
    ['absent marker', { welcome: '1' }],
    ['repeated marker', { welcome: '1', from: ['my-page', 'my-page'] }],
    ['marker with another origin', { welcome: '1', from: ['my-page', 'profile'] }],
    ['upper case', { welcome: '1', from: 'My-Page' }],
    ['trailing space', { welcome: '1', from: 'my-page ' }],
    ['leading space', { welcome: '1', from: ' my-page' }],
    ['empty', { welcome: '1', from: '' }],
    ['route as marker', { welcome: '1', from: '/me/my-page' }],
    ['absolute URL', { welcome: '1', from: 'https://evil.example' }],
    ['protocol relative URL', { welcome: '1', from: '//evil.example' }],
    ['old origin', { welcome: '1', from: 'profile' }],
    ['no welcome', { from: 'my-page' }],
    ['welcome zero', { welcome: '0', from: 'my-page' }],
    ['repeated welcome', { welcome: ['1', '1'], from: 'my-page' }],
    ['onboarding next', { welcome: '1', from: 'my-page', next: '/today' }],
    ['empty next', { welcome: '1', from: 'my-page', next: '' }],
    ['next as the only target', { welcome: '1', next: '/me/my-page' }],
  ]
  it.each(spoofs)('%s keeps the single Me Back and builds no link from the input', async (_name, params) => {
    const maya = await makeUser('Maya Chen')
    const html = await composed(maya.userId, params)
    expectOnlyMeBack(html)
    expect(html).not.toContain('evil.example')
  })
})

describe('current eligibility is re-checked on the existing non-provider entry', () => {
  it('gives a confirmed adult parent with a managed child the same single My page Back as a player', async () => {
    const dave = await makeUser('Dave Kim')
    await junior(dave)
    const html = await composed(dave.userId, MARKED)
    expectOnlyMyPageBack(html)
    expect(html).toContain('Coach or offer paid hitting')
    expect(html).toContain('Get started')
    expectOnlyMeBack(await composed(dave.userId, { welcome: '1' }))
  })

  it('gives a confirmed adult whose role label is unknown (a failed or contradictory me.get) the same My page Back, because it depends on the actor only', async () => {
    const maya = await makeUser('Maya Chen')
    request.failMe = true
    try {
      expectOnlyMyPageBack(await composed(maya.userId, MARKED))
    } finally {
      request.failMe = false
    }
    await junior(maya)
    expectOnlyMyPageBack(await composed(maya.userId, MARKED))
  })

  it('keeps the Me Back for an adult who has not confirmed adulthood, player or parent', async () => {
    const maya = await makeUser('Maya Chen')
    expectOnlyMyPageBack(await composed(maya.userId, MARKED))
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [maya.userId])
    expectOnlyMeBack(await composed(maya.userId, MARKED))
    const dave = await makeUser('Dave Kim')
    await junior(dave)
    expectOnlyMyPageBack(await composed(dave.userId, MARKED))
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [dave.userId])
    expectOnlyMeBack(await composed(dave.userId, MARKED))
  })

  it('follows a change in adult confirmation between requests, not a change in role', async () => {
    const maya = await makeUser('Maya Chen')
    expectOnlyMyPageBack(await composed(maya.userId, MARKED))
    await junior(maya)
    expectOnlyMyPageBack(await composed(maya.userId, MARKED))
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [maya.userId])
    expectOnlyMeBack(await composed(maya.userId, MARKED))
    await db.query(`UPDATE users SET adult_confirmed_at = now() WHERE id = $1`, [maya.userId])
    expectOnlyMyPageBack(await composed(maya.userId, MARKED))
  })

  it('keeps the Me Back and the provider form for a provider who carries the marker', async () => {
    const alex = await makeProvider('Alex Rivera')
    const html = await composed(alex.userId, MARKED)
    expectOnlySetupBack(html)
    expect(html).not.toContain('Get started')
    const settings = await composed(alex.userId, {})
    expectOnlyMeBack(settings)
    expect(settings).toContain('Your public page')
    expect(settings).toContain('Business settings')
  })
})

describe('Settings, onboarding and provider origins keep the Me Back and flow', () => {
  it('shows one Me Back for the legacy Settings entry and the onboarding next entry', async () => {
    const maya = await makeUser('Maya Chen')
    expectOnlyMeBack(await composed(maya.userId, { welcome: '1' }))
    expectOnlyMeBack(await composed(maya.userId, { welcome: '1', next: '/today' }))
    expectOnlyMeBack(await composed(maya.userId, {}))
  })

  it('opens the five steps for a coach who is setting up, with one way back and the page to return to', async () => {
    const alex = await makeProvider('Alex Rivera')
    const welcome = await composed(alex.userId, { welcome: '1' })
    expectOnlySetupBack(welcome)
    expect(welcome).toContain('data-log="setup.offerings.start"')
    expect(welcome).toContain('data-log="setup.offerings.skip"')
    const next = await composed(alex.userId, { welcome: '1', next: '/students' })
    expectOnlySetupBack(next)
    expect(next).toMatch(/href="[^"]*next=%2Fstudents[^"]*"/)
  })

  it('keeps the legacy Me row pointing at the unchanged setup path', async () => {
    const maya = await makeUser('Maya Chen')
    const me = await as(maya)(getMePage)
    const start = me.groups.find((g: { key: string; rows?: { key: string }[] }) => g.key === 'coaching')?.rows.find((r: { key: string }) => r.key === 'start')
    expect(start?.path).toBe('/settings/business?welcome=1')
    await signIn(maya.userId)
    const meHtml = renderToStaticMarkup((await MePage()) as ReactElement)
    expect(meHtml).not.toContain('from=my-page')
  })
})

describe('the shared Settings Back', () => {
  it('still shows exactly one Me Back on the other settings pages and none where a page owns its header', async () => {
    const maya = await makeUser('Maya Chen')
    await signIn(maya.userId)
    for (const path of ['/settings/getting-paid']) {
      request.pathname = path
      expect(backs(renderToStaticMarkup(SettingsLayout({ children: 'page' }) as ReactElement))).toEqual([toMe])
    }
    for (const path of ['/settings', '/settings/account', '/settings/password', '/settings/legal', '/settings/profile', '/settings/profile/player', '/settings/profile/name', '/settings/profile/email', '/settings/calendar', '/settings/notifications', '/settings/privacy', '/settings/delete', '/settings/family', '/settings/business', '/settings/business/', '/settings/payouts', '/settings/payouts/']) {
      request.pathname = path
      expect(backs(renderToStaticMarkup(SettingsLayout({ children: 'page' }) as ReactElement))).toEqual([])
    }
  })
})
