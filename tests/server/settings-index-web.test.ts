import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { existsSync } from 'node:fs'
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
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/settings',
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: SettingsPage } = await import('@/app/(app)/settings/page')

beforeEach(resetDb)

async function html(userId: string, page: unknown = SettingsPage): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await (page as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve({}) })) as ReactElement)
}

const ROLES = {
  coach: () => makeProvider('Alex Rivera'),
  parent: async () => {
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } } as never)
    return dave
  },
  player: () => makeUser('Maya Chen'),
  hitter: () => makeProvider('Sam Shultz', { coaching: false, hitting: true }),
} as const

const SECTIONS = [
  ['Account', [['Profile', '/settings/profile'], ['Notifications', '/settings/notifications'], ['Privacy', '/settings/privacy'], ['Password', '/settings/password']]],
  ['General', [['Calendar sync', '/settings/calendar'], ['Connect an AI agent', '/settings/connections']]],
  ['Help', [['Help & support', '/help'], ['Terms & privacy', '/settings/legal']]],
] as const
const COACHING = ['Coaching', [['Home courts', '/settings/coaching/courts'], ['Time between lessons', '/settings/coaching/gap'], ['Cancellation rules', '/me/cancel-rules']]] as const
const ACTIONS = [['Sign out', null], ['Delete account', '/settings/delete']] as const

const text = (fragment: string) => fragment.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim()
const hrefOf = (fragment: string) => /<a [^>]*href="([^"]+)"/.exec(fragment)?.[1] ?? null
const lists = (page: string) => [...page.matchAll(/<ul\b([^>]*)>(.*?)<\/ul>/gs)].map((m) => ({ attrs: m[1], items: [...m[2].matchAll(/<li[^>]*>(.*?)<\/li>/gs)].map((i) => i[1]) }))
const summary = (items: string[]) => items.map((i) => [text(i), hrefOf(i)])

describe.each(Object.entries(ROLES))('Web Settings index (r6 p. 15) for the %s', (role, make) => {
  const coaching = role === 'coach' || role === 'hitter'
  it('has every row by role and name in the approved order with its actual destination, and the action block below Help', async () => {
    const actor = await make()
    const page = await html(actor.userId)
    expect([...page.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => text(m[1]))).toEqual(coaching ? ['Account', 'Coaching', 'General', 'Help'] : ['Account', 'General', 'Help'])
    const found = lists(page)
    expect(found).toHaveLength(coaching ? 5 : 4)
    const sections = coaching ? [SECTIONS[0], COACHING, SECTIONS[1], SECTIONS[2]] : [...SECTIONS]
    sections.forEach(([, rows], n) => expect(summary(found[n].items)).toEqual(rows.map(([name, href]) => [name, href])))
    expect(summary(found.at(-1)!.items)).toEqual(ACTIONS.map(([name, href]) => [name, href]))
    expect(found[2].items.map(text)).not.toContain('Delete account')
    expect(page).not.toMatch(/Change password|Start coaching|Add your child/)
    expect(page.indexOf('Terms &amp; privacy')).toBeLessThan(page.indexOf('>Sign out<'))
  })

  it('makes Sign out a confirm button and Delete account a plain destructive link, with no inline commit', async () => {
    const actor = await make()
    const page = await html(actor.userId)
    expect(page).toMatch(/<button type="button"[^>]*>(?:<svg[^>]*>.*?<\/svg>)?<span[^>]*>Sign out<\/span><\/button>/s)
    expect(page).toMatch(/<a [^>]*text-emerald-pearl-alert-red[^>]*href="\/settings\/delete"/)
    expect(page).not.toMatch(/<form\b|method="post"/i)
  })

  it('draws a hairline under every row but the last of each list, with an icon on every row and no raw colour', async () => {
    const actor = await make()
    const page = await html(actor.userId)
    for (const l of lists(page)) {
      expect(l.attrs).toContain('[&amp;&gt;li:not(:last-child)&gt;*]:!border-b')
      for (const item of l.items) expect(item).toMatch(/<(?:a|button)\b[^>]*>(?:<svg[^>]*aria-hidden="true")/)
    }
    expect(page).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('uses the r6 icons (eye for Privacy, shield for Password) in Ink, and gives Delete account the r6 shield icon with an alert-red label', async () => {
    const actor = await make()
    const page = await html(actor.userId)
    expect(/href="\/settings\/privacy"[^>]*><svg[^>]*lucide-eye/.test(page)).toBe(true)
    expect(/href="\/settings\/password"[^>]*><svg[^>]*lucide-shield-check/.test(page)).toBe(true)
    expect(page).toContain('[&amp;_svg]:!text-emerald-pearl-text-on-white')
    expect(page).not.toContain('lucide-trash')
    expect(/href="\/settings\/delete"[^>]*><svg[^>]*lucide-shield-check/.test(page)).toBe(true)
  })

  it('keeps a visible focus ring on every row so focus is not only a pearl fill', async () => {
    const actor = await make()
    const rows = [...(await html(actor.userId)).matchAll(/<(?:a|button)\b[^>]*min-h-\[53px\][^>]*>/g)].map((m) => m[0])
    expect(rows).toHaveLength(coaching ? 13 : 10)
    for (const row of rows) expect(row).toContain('focus-visible:outline-emerald-pearl-emerald-green')
  })

  it('opens every destination as a real route for this role, each with Back to the same Settings index; the index itself goes back to Me', async () => {
    const actor = await make()
    for (const href of [...SECTIONS.flatMap(([, rows]) => rows.map(([, h]) => h)), '/settings/delete']) expect(existsSync(`src/app/(app)${href}/page.tsx`), href).toBe(true)
    const index = await html(actor.userId)
    expect(/<a [^>]*data-log="me\.subBack"[^>]*>/.exec(index)?.[0]).toMatch(/href="\/me"[^>]*aria-label="Me"|aria-label="Me"[^>]*href="\/me"/)
    const dest: [string, () => Promise<{ default: unknown }>][] = [
      ['/settings/profile', () => import('@/app/(app)/settings/profile/page')],
      ['/settings/notifications', () => import('@/app/(app)/settings/notifications/page')],
      ['/settings/privacy', () => import('@/app/(app)/settings/privacy/page')],
      ['/settings/password', () => import('@/app/(app)/settings/password/page')],
      ['/settings/legal', () => import('@/app/(app)/settings/legal/page')],
      ['/settings/delete', () => import('@/app/(app)/settings/delete/page')],
      ['/help', () => import('@/app/(app)/help/page')],
    ]
    for (const [href, load] of dest) expect(await html(actor.userId, (await load()).default), href).toMatch(/<a [^>]*href="\/settings"/)
  })
})
