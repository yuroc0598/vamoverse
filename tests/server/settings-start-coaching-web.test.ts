import { readFileSync } from 'node:fs'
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
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: SettingsPage } = await import('@/app/(app)/settings/page')
const { default: MyPage } = await import('@/app/(app)/me/my-page/page')
const { default: MePage } = await import('@/app/(app)/me/page')

beforeEach(resetDb)

async function signIn(userId: string) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
}
const settings = async (userId: string) => { await signIn(userId); return renderToStaticMarkup((await SettingsPage()) as ReactElement) }
const myPage = async (userId: string) => { await signIn(userId); return renderToStaticMarkup((await MyPage()) as ReactElement) }
const mePage = async (userId: string) => { await signIn(userId); return renderToStaticMarkup((await MePage()) as ReactElement) }
const hrefs = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1])
const START_PATH = '/settings/business?welcome=1'

const STATIC_ROWS = ['/settings/notifications', '/settings/password', '/settings/privacy', '/settings/calendar', '/help', '/terms?from=settings', '/privacy?from=settings', '/settings/delete']

async function parentWithChild() {
  const dave = await makeUser('Dave Kim')
  await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } } as never)
  return dave
}

describe('Settings no longer lists the legacy Start coaching row', () => {
  it.each([
    ['a confirmed adult player who is eligible to start coaching', () => makeUser('Maya Chen')],
    ['a coach', () => makeProvider('Alex Rivera')],
    ['a parent with a child', parentWithChild],
  ] as const)('%s sees no Start coaching row, link or icon, and every other row in place', async (_who, make) => {
    const actor = await make()
    const html = await settings(actor.userId)
    expect(html).not.toContain('Start coaching')
    expect(html).not.toContain('/settings/business')
    expect(html).not.toContain('welcome=1')
    expect(html).not.toContain('lucide-rocket')
    for (const href of STATIC_ROWS) expect(hrefs(html)).toContain(href)
    expect(html.indexOf('>Notifications<')).toBeLessThan(html.indexOf('>Calendar sync<'))
    expect(html.indexOf('aria-label="security"')).toBeLessThan(html.indexOf('aria-label="services"'))
    expect(html.indexOf('aria-label="services"')).toBeLessThan(html.indexOf('>Sign out<'))
    expect(html.indexOf('>Sign out<')).toBeLessThan(html.indexOf('>Delete account<'))
  })

  it('an eligible player with the legacy server row still in me.get gets the same Settings as a coach, with no business route link', async () => {
    const maya = await makeUser('Maya Chen')
    const me = await as(maya)('me.get', {})
    const start = me.groups.find((g: { key: string }) => g.key === 'coaching')?.rows.find((r: { key: string }) => r.key === 'start')
    expect(start).toMatchObject({ key: 'start', title: 'Start coaching', path: START_PATH })
    const html = await settings(maya.userId)
    expect(hrefs(html).filter((h) => h.startsWith('/settings/business'))).toEqual([])
  })
})

describe('the other Start coaching entries are untouched', () => {
  it('My page keeps its Start coaching call to action into the same setup route, from My page', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await myPage(maya.userId)
    expect(html).toContain('data-log="myPage.startCoaching"')
    expect(hrefs(html)).toContain(`${START_PATH}&amp;from=my-page`)
    expect(html).toContain('>Start coaching<')
  })

  it('the Me page carries Start coaching for eligible adults under Money, and the setup route is still a real app route', async () => {
    const maya = await makeUser('Maya Chen')
    const me = await mePage(maya.userId)
    expect(me).toContain('data-log="me.startCoaching"')
    expect(me).toContain(`href="${START_PATH}"`)
    expect(me).toContain('>Start coaching<')
    expect(me.indexOf('>Money<')).toBeLessThan(me.indexOf('>Start coaching<'))
    expect(await mePage((await makeProvider('Alex Rivera')).userId)).not.toContain('me.startCoaching')
    expect(matchAppRoute('/settings/business')).not.toBeNull()
  })

  it('the server keeps the legacy start row in me.get for older clients and stays eligible-only', async () => {
    const maya = await makeUser('Maya Chen')
    const coach = await makeProvider('Alex Rivera')
    const rows = async (a: { userId: string }) => (await as(a as never)('me.get', {})).groups.find((g: { key: string }) => g.key === 'coaching')?.rows.map((r: { key: string }) => r.key) ?? []
    expect(await rows(maya)).toContain('start')
    expect(await rows(coach)).not.toContain('start')
  })
})

describe('the removal is Settings wiring only', () => {
  const read = (path: string) => readFileSync(path, 'utf8')
  it('the Settings page and layout carry no Start coaching label, route, icon or optional read any more', () => {
    const page = read('src/app/(app)/settings/page.tsx')
    const layout = read('src/lib/settings-layout.ts')
    for (const source of [page, layout]) expect(source).not.toMatch(/startCoaching|START_COACHING|welcome=1|Rocket/)
    expect(page).not.toContain("'start'")
    expect(page).not.toContain('start:')
    expect(layout).not.toContain("link('start'")
    expect(layout).not.toContain("rows('coaching')")
  })

  it('keeps the Me grouping filter, the server row, My page and the onboarding welcome route as they were', () => {
    expect(read('src/lib/settings-layout.ts')).toContain("if (groupKey === 'coaching') return rows.filter((r) => r.key !== 'start')")
    expect(read('src/server/modules/users/me.ts')).toContain("row('start', M.startCoaching, '/settings/business?welcome=1')")
    expect(read('src/lib/my-page.ts')).toContain("export const START_COACHING_PATH = '/settings/business?welcome=1'")
    expect(read('src/app/(app)/me/my-page/page.tsx')).toContain('START_COACHING_FROM_MY_PAGE')
    expect(read('src/app/(app)/settings/business/page.tsx')).toContain('startCoachingEligible(actor)')
  })
})
