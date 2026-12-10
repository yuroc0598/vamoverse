import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'

const request = vi.hoisted(() => ({ headers: new Headers(), pathname: '/me/prices' }))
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

const { default: PricesPage } = await import('@/app/(app)/me/prices/page')
const { default: CancelRulesPage } = await import('@/app/(app)/me/cancel-rules/page')
const { default: PayoutsPage } = await import('@/app/(app)/settings/payouts/page')
const { default: SettingsLayout } = await import('@/app/(app)/settings/layout')
const { default: LessonsPage } = await import('@/app/(app)/lessons/page')
const { default: HittingPage } = await import('@/app/(app)/hitting/page')
const { BackToMe } = await import('@/components/back-to-me')

beforeEach(async () => { await resetDb() })

type From = string | string[] | undefined
type Params = { from?: From; returned?: string; refresh?: string }

async function signIn(userId: string) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
}
const draw = async (Page: unknown, params: Params) => {
  const element = await (Page as (props: unknown) => Promise<ReactElement>)({ searchParams: Promise.resolve(params) })
  return element
}
const backs = (html: string) => [...html.matchAll(/<a [^>]*>(?:(?!<\/a>).)*lucide-chevron-left(?:(?!<\/a>).)*<\/a>/gs)].map((m) => m[0])
const toMe = renderToStaticMarkup(BackToMe() as ReactElement)
const hubBackMarkup = (href: string, label: string) => toMe.replace('href="/me"', `href="${href}"`).replace(' Me</a>', ` ${label}</a>`)
const prices = async (userId: string, params: Params) => { await signIn(userId); request.pathname = '/me/prices'; return renderToStaticMarkup(await draw(PricesPage, params)) }
const cancelRules = async (userId: string, params: Params) => { await signIn(userId); request.pathname = '/me/cancel-rules'; return renderToStaticMarkup(await draw(CancelRulesPage, params)) }
const payouts = async (userId: string, params: Params) => { await signIn(userId); request.pathname = '/settings/payouts'; return renderToStaticMarkup(await draw(PayoutsPage, params)) }
const payoutsComposed = async (userId: string, params: Params) => { await signIn(userId); request.pathname = '/settings/payouts'; return renderToStaticMarkup(SettingsLayout({ children: await draw(PayoutsPage, params) }) as ReactElement) }

const PAGES: [string, (userId: string, params: Params) => Promise<string>][] = [['Prices', prices], ['Cancellation rules', cancelRules], ['Packages', payoutsComposed]]

describe('the Paid hitting and Lessons hubs link their tools with their own origin', () => {
  it('Lessons carries /lessons and Paid hitting carries /hitting on exactly the three tool rows, and no other link changes', async () => {
    const coach = await makeProvider('Alex Rivera')
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    for (const [userId, Page, origin] of [[coach.userId, LessonsPage, '%2Flessons'], [hitter.userId, HittingPage, '%2Fhitting']] as const) {
      await signIn(userId)
      const element = await Page({ searchParams: Promise.resolve({}) }) as ReactElement<Record<string, unknown>>
      const html = renderToStaticMarkup(await (element.type as (props: unknown) => Promise<ReactElement>)(element.props))
      const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])
      expect(hrefs.filter((h) => h.includes('from='))).toEqual([`/settings/payouts?from=${origin}`, `/me/prices?from=${origin}`, `/me/cancel-rules?from=${origin}`])
      expect(hrefs).toContain('/calendar')
      expect(hrefs.filter((h) => h.startsWith('/settings/payouts') || h.startsWith('/me/prices') || h.startsWith('/me/cancel-rules'))).toHaveLength(3)
    }
  })
})

describe('Prices, Cancellation rules and Packages return to the hub that opened them', () => {
  it('shows exactly one Back to Paid hitting from the Paid hitting hub, with that label and route', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    for (const [name, render] of PAGES) {
      const html = await render(hitter.userId, { from: '/hitting' })
      expect(backs(html), name).toEqual([hubBackMarkup('/hitting', 'Paid hitting')])
      expect(html, name).not.toContain('href="/me"')
    }
  })

  it('shows exactly one Back to Lessons from the Lessons hub', async () => {
    const coach = await makeProvider('Alex Rivera')
    for (const [name, render] of PAGES) {
      const html = await render(coach.userId, { from: '/lessons' })
      expect(backs(html), name).toEqual([hubBackMarkup('/lessons', 'Lessons')])
      expect(html, name).not.toContain('href="/me"')
    }
  })

  it('keeps the existing Back to Me, byte for byte, when opened from Me or by a direct link', async () => {
    const coach = await makeProvider('Alex Rivera')
    for (const [name, render] of PAGES) {
      expect(backs(await render(coach.userId, {})), name).toEqual([toMe])
      expect(backs(await render(coach.userId, { from: undefined })), name).toEqual([toMe])
    }
  })

  it('treats any other origin, a repeated origin or a look-alike as no origin and keeps Me', async () => {
    const coach = await makeProvider('Alex Rivera')
    const others: From[] = ['/HITTING', '/hitting/', '/hitting?x=1', '//evil.example', 'https://evil.example', '/calendar', '/me', '/money', '', ' /hitting', ['/hitting', '/lessons'], ['/hitting', '/hitting'], ['/lessons']]
    for (const [name, render] of PAGES) {
      for (const from of others) {
        const html = await render(coach.userId, { from })
        expect(backs(html), `${name} ${JSON.stringify(from)}`).toEqual([toMe])
        expect(html, `${name} ${JSON.stringify(from)}`).not.toContain('evil')
      }
    }
  })

  it('Packages keeps its content and its payout return and refresh redirects with any origin', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    const plain = await payouts(hitter.userId, {})
    const marked = await payouts(hitter.userId, { from: '/hitting' })
    expect(marked.replace(hubBackMarkup('/hitting', 'Paid hitting'), toMe)).toBe(plain)
    expect(plain).toContain('Packages')
    await signIn(hitter.userId)
    await expect(draw(PayoutsPage, { from: '/hitting', returned: '1' })).rejects.toMatchObject({ target: '/money?returned=1#card' })
    await expect(draw(PayoutsPage, { from: '/hitting', refresh: '1' })).rejects.toMatchObject({ target: '/money#card' })
    await expect(draw(PayoutsPage, { returned: '1' })).rejects.toMatchObject({ target: '/money?returned=1#card' })
    await expect(draw(PayoutsPage, { refresh: '1' })).rejects.toMatchObject({ target: '/money#card' })
  })

  it('Packages draws its own Back first in the same space-y-4 frame, and the shared Settings wrapper adds no second one', async () => {
    const coach = await makeProvider('Alex Rivera')
    const composed = await payoutsComposed(coach.userId, { from: '/lessons' })
    expect(backs(composed)).toHaveLength(1)
    expect(composed.startsWith(`<div class="mx-auto max-w-3xl space-y-4 has-[[data-ep-page]]:max-w-none has-[[data-ep-page]]:space-y-0"><div class="space-y-6 has-[[data-ep-page]]:space-y-0"><div class="space-y-4">${hubBackMarkup('/lessons', 'Lessons')}<`)).toBe(true)
    const direct = await payouts(coach.userId, { from: '/lessons' })
    expect(direct.startsWith(`<div class="space-y-4">${hubBackMarkup('/lessons', 'Lessons')}<`)).toBe(true)
  })

  it('leaves the other Settings pages with the wrapper Back to Me, so only Packages changed', async () => {
    const { SettingsBack } = await import('@/app/(app)/settings/settings-back')
    for (const path of ['/settings/payments', '/settings/getting-paid']) {
      request.pathname = path
      expect(renderToStaticMarkup(SettingsBack() as ReactElement)).toBe(toMe)
    }
    request.pathname = '/settings/payouts'
    expect(renderToStaticMarkup(SettingsBack() as ReactElement)).toBe('')
  })

  it('Prices and Cancellation rules keep their headings and forms with an origin', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    const pricesPlain = await prices(hitter.userId, {})
    const pricesFrom = await prices(hitter.userId, { from: '/hitting' })
    expect(pricesFrom.replace(hubBackMarkup('/hitting', 'Paid hitting'), toMe)).toBe(pricesPlain)
    const rulesPlain = await cancelRules(hitter.userId, {})
    const rulesFrom = await cancelRules(hitter.userId, { from: '/hitting' })
    expect(rulesFrom.replace(hubBackMarkup('/hitting', 'Paid hitting'), toMe)).toBe(rulesPlain)
    expect(pricesPlain).toContain('>Prices<')
    expect(rulesPlain).toContain('>Cancellation rules<')
  })
})
