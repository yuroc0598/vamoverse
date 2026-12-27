import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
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
const hubBackMarkup = (href: string, label: string) => toMe.replace('href="/me"', `href="${href}"`).replace('aria-label="Me"', `aria-label="${label}"`).replace(' Me</a>', ` ${label}</a>`)
const prices = async (userId: string, params: Params) => { await signIn(userId); request.pathname = '/me/prices'; return renderToStaticMarkup(await draw(PricesPage, params)) }
const cancelRules = async (userId: string, params: Params) => { await signIn(userId); request.pathname = '/me/cancel-rules'; return renderToStaticMarkup(await draw(CancelRulesPage, params)) }
const payouts = async (userId: string, params: Params) => { await signIn(userId); request.pathname = '/settings/payouts'; return renderToStaticMarkup(await draw(PayoutsPage, params)) }
const payoutsComposed = async (userId: string, params: Params) => { await signIn(userId); request.pathname = '/settings/payouts'; return renderToStaticMarkup(SettingsLayout({ children: await draw(PayoutsPage, params) }) as ReactElement) }

const PAGES: [string, (userId: string, params: Params) => Promise<string>][] = [['Cancellation rules', cancelRules], ['Packages', payoutsComposed]]
const backAttr = (anchor: string) => ({ href: /href="([^"]*)"/.exec(anchor)?.[1], label: /aria-label="([^"]*)"/.exec(anchor)?.[1] })
const loginBounce = (error: unknown) => error instanceof Error && error.name === 'AssertionError' && error.message.includes('NEXT_REDIRECT') && error.message.includes("'/log")
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function steady<T>(fn: () => Promise<T>): Promise<T> {
  let last: unknown = null
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try { return await fn() } catch (error) {
      last = error
      if (error instanceof Error && error.name === 'AssertionError' && !loginBounce(error)) throw error
      await sleep(150 * (attempt + 1))
    }
  }
  throw last
}
const t = (name: string, fn: () => Promise<void>) => it(name, () => steady(fn))

describe('the Paid hitting and Lessons hubs link their tools with their own origin', () => {
  t('Lessons carries /lessons and Paid hitting carries /hitting on exactly the three tool rows, and no other link changes', async () => {
    const coach = await makeProvider('Alex Rivera')
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    for (const [userId, Page, origin] of [[coach.userId, LessonsPage, '%2Flessons'], [hitter.userId, HittingPage, '%2Fhitting']] as const) {
      await signIn(userId)
      const element = await Page({ searchParams: Promise.resolve({}) }) as ReactElement<Record<string, unknown>>
      const html = renderToStaticMarkup(await (element.type as (props: unknown) => Promise<ReactElement>)(element.props))
      const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])
      expect(hrefs.filter((h) => h.includes('from='))).toEqual([`/settings/payouts?from=${origin}`, `/me/prices?from=${origin}`, `/me/cancel-rules?from=${origin}`, origin === '%2Fhitting' ? `/offerings/new?kind=hitting&amp;from=${origin}` : `/offerings/new?kind=private&amp;from=${origin}`])
      expect(hrefs).toContain('/calendar')
      expect(hrefs.filter((h) => h.startsWith('/settings/payouts') || h.startsWith('/me/prices') || h.startsWith('/me/cancel-rules'))).toHaveLength(3)
    }
  })
})

describe('Cancellation rules and Packages return to the hub that opened them', () => {
  t('shows exactly one Back to Paid hitting from the Paid hitting hub, with that label and route', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    for (const [name, render] of PAGES) {
      const html = await render(hitter.userId, { from: '/hitting' })
      if (name === 'Cancellation rules') {
        expect(backs(html), name).toHaveLength(1)
        expect(backAttr(backs(html)[0]), name).toEqual({ href: '/hitting', label: 'Paid hitting' })
      } else {
        expect(backs(html), name).toEqual([hubBackMarkup('/hitting', 'Paid hitting')])
      }
      expect(html, name).not.toContain('href="/me"')
    }
  })

  t('shows exactly one Back to Lessons from the Lessons hub', async () => {
    const coach = await makeProvider('Alex Rivera')
    for (const [name, render] of PAGES) {
      const html = await render(coach.userId, { from: '/lessons' })
      if (name === 'Cancellation rules') {
        expect(backs(html), name).toHaveLength(1)
        expect(backAttr(backs(html)[0]), name).toEqual({ href: '/lessons', label: 'Lessons' })
      } else {
        expect(backs(html), name).toEqual([hubBackMarkup('/lessons', 'Lessons')])
      }
      expect(html, name).not.toContain('href="/me"')
    }
  })

  t('keeps the existing Back to Me, byte for byte, when opened from Me or by a direct link', async () => {
    const coach = await makeProvider('Alex Rivera')
    for (const [name, render] of PAGES) {
      if (name === 'Cancellation rules') {
        expect(backAttr(backs(await render(coach.userId, {}))[0]), name).toEqual({ href: '/settings', label: 'Settings' })
        expect(backAttr(backs(await render(coach.userId, { from: undefined }))[0]), name).toEqual({ href: '/settings', label: 'Settings' })
      } else {
        expect(backs(await render(coach.userId, {})), name).toEqual([toMe])
        expect(backs(await render(coach.userId, { from: undefined })), name).toEqual([toMe])
      }
    }
  })

  t('treats any other origin, a repeated origin or a look-alike as no origin and keeps Me', async () => {
    const coach = await makeProvider('Alex Rivera')
    const others: From[] = ['/HITTING', '/hitting/', '/hitting?x=1', '//evil.example', 'https://evil.example', '/calendar', '/me', '/money', '', ' /hitting', ['/hitting', '/lessons'], ['/hitting', '/hitting'], ['/lessons']]
    for (const [name, render] of PAGES) {
      for (const from of others) {
        const html = await render(coach.userId, { from })
        if (name === 'Cancellation rules') {
          expect(backAttr(backs(html)[0]), `${name} ${JSON.stringify(from)}`).toEqual({ href: '/settings', label: 'Settings' })
        } else {
          expect(backs(html), `${name} ${JSON.stringify(from)}`).toEqual([toMe])
        }
        expect(html, `${name} ${JSON.stringify(from)}`).not.toContain('evil')
      }
    }
  })

  t('Packages keeps its content and its payout return and refresh redirects with any origin', async () => {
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

  t('Packages draws its own Back first in the same space-y-4 frame, and the shared Settings wrapper adds no second one', async () => {
    const coach = await makeProvider('Alex Rivera')
    const composed = await payoutsComposed(coach.userId, { from: '/lessons' })
    expect(backs(composed)).toHaveLength(1)
    expect(composed.startsWith(`<div class="mx-auto max-w-3xl space-y-4 has-[[data-ep-page]]:max-w-none has-[[data-ep-page]]:space-y-0"><div class="space-y-6 has-[[data-ep-page]]:space-y-0"><div class="space-y-4">${hubBackMarkup('/lessons', 'Lessons')}<`)).toBe(true)
    const direct = await payouts(coach.userId, { from: '/lessons' })
    expect(direct.startsWith(`<div class="space-y-4">${hubBackMarkup('/lessons', 'Lessons')}<`)).toBe(true)
  })

  t('leaves the other Settings pages with the wrapper Back to Me, so only Packages changed', async () => {
    const { SettingsBack } = await import('@/app/(app)/settings/settings-back')
    for (const path of ['/settings/payments', '/settings/getting-paid']) {
      request.pathname = path
      expect(renderToStaticMarkup(SettingsBack() as ReactElement)).toBe(toMe)
    }
    for (const path of ['/settings/payouts', '/settings/privacy/find', '/settings/notifications/reminders', '/settings/notifications/quiet-hours']) {
      request.pathname = path
      expect(renderToStaticMarkup(SettingsBack() as ReactElement)).toBe('')
    }
  })

  t('labels every converted Settings back with its destination, never the Me tab', async () => {
    const { ME_COPY, NOTIFICATIONS_COPY, PRIVACY_COPY, SETTINGS_PAGE_COPY } = await import('@/lib/format')
    expect([ME_COPY.settings, SETTINGS_PAGE_COPY.title]).toEqual(['Settings', 'Settings'])
    const backs: [string, string][] = [
      ['src/app/(app)/settings/privacy/page.tsx', 'label={C.title}'],
      ['src/app/(app)/settings/privacy/find/page.tsx', 'label={C.privacy}'],
      ['src/app/(app)/settings/notifications/page.tsx', 'label={SETTINGS_PAGE_COPY.title}'],
      ['src/app/(app)/settings/notifications/reminders/page.tsx', 'label={ME_COPY.notifications}'],
      ['src/app/(app)/settings/notifications/quiet-hours/page.tsx', 'label={ME_COPY.notifications}'],
      ['src/app/(app)/settings/delete/delete-verify-view.tsx', 'label={ME_COPY.settings}'],
    ]
    for (const [file, label] of backs) {
      const source = readFileSync(file, 'utf8')
      expect(source, file).toContain(label)
      expect(source, file).not.toContain('ME_TABS_COPY')
      expect(source, file).not.toContain('label="Me"')
    }
    expect(PRIVACY_COPY.findYou).toBe('Who can find you')
    expect(NOTIFICATIONS_COPY.reminders).toBe('Reminders')
  })

  t('Cancellation rules keeps its heading and form with an origin', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    const rulesPlain = await cancelRules(hitter.userId, {})
    const rulesFrom = await cancelRules(hitter.userId, { from: '/hitting' })
    expect(rulesPlain).toContain('>Cancellation rules<')
    expect(backs(rulesPlain)).toHaveLength(1)
    expect(backs(rulesFrom)).toHaveLength(1)
    expect(backAttr(backs(rulesPlain)[0])).toEqual({ href: '/settings', label: 'Settings' })
    expect(backAttr(backs(rulesFrom)[0])).toEqual({ href: '/hitting', label: 'Paid hitting' })
    expect(rulesFrom.replace(backs(rulesFrom)[0], backs(rulesPlain)[0])).toBe(rulesPlain)
  })
})

describe('Prices uses the Edit profile bar and returns to the hub that opened it', () => {
  t('shows one arrow back to the hub, with that label, and nothing else to Me', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    for (const [from, href, label] of [['/hitting', '/hitting', 'Paid hitting'], ['/lessons', '/lessons', 'Lessons']] as const) {
      const html = await prices(hitter.userId, { from })
      expect(backs(html)).toHaveLength(1)
      expect(backAttr(backs(html)[0])).toEqual({ href, label })
      expect(html).not.toContain('href="/me"')
      expect(html).toContain('data-log="me.subBack"')
    }
  })

  t('goes back to Edit profile from its own link, a direct link or any other origin', async () => {
    const coach = await makeProvider('Alex Rivera')
    const others: From[] = [undefined, '/HITTING', '/hitting/', '/hitting?x=1', '//evil.example', 'https://evil.example', '/calendar', '/me', '/money', '', ' /hitting', ['/hitting', '/lessons'], ['/hitting', '/hitting'], ['/lessons']]
    for (const from of others) {
      const html = await prices(coach.userId, { from })
      expect(backs(html), JSON.stringify(from)).toHaveLength(1)
      expect(backAttr(backs(html)[0]), JSON.stringify(from)).toEqual({ href: '/settings/profile', label: 'Edit profile' })
      expect(html, JSON.stringify(from)).not.toContain('evil')
    }
  })

  t('keeps its heading and form with an origin, only the back target changes', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    const plain = await prices(hitter.userId, {})
    const from = await prices(hitter.userId, { from: '/hitting' })
    expect(plain).toContain('>Hitting and prices<')
    expect(from.replace('aria-label="Paid hitting"', 'aria-label="Edit profile"').replace('href="/hitting"><svg', 'href="/settings/profile"><svg')).toBe(plain)
  })
})
