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

const CARDS = [
  ['security', [['Password', '/settings/password'], ['Privacy', '/settings/privacy'], ['Parental controls', '/settings/family']]],
  ['services', [['Notifications', '/settings/notifications'], ['Calendar sync', '/settings/calendar'], ['Connect AI agents', '/settings/connections']]],
  ['help', [['Help & support', '/help'], ['Terms of Service', '/terms?from=settings'], ['Privacy Policy', '/privacy?from=settings']]],
] as const
const COACHING_TITLES = (gap: string) => [['Home courts', '/settings/coaching/courts'], [gap, '/settings/coaching/gap'], ['Cancellation rules', '/me/cancel-rules']] as const
const SESSION = [['Sign out', null], ['Delete account', '/settings/delete']] as const

const text = (fragment: string) => fragment.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim()
const titleOf = (fragment: string) => (/<span class="block">([^<]*)<\/span>/.exec(fragment)?.[1] ?? text(fragment)).replace(/&amp;/g, '&')
const valueOf = (fragment: string) => /<span class="shrink-0[^"]*">([^<]*)<\/span>/.exec(fragment)?.[1] ?? null
const hrefOf = (fragment: string) => /<a [^>]*href="([^"]+)"/.exec(fragment)?.[1] ?? null
const lists = (page: string) => [...page.matchAll(/<ul\b([^>]*)>(.*?)<\/ul>/gs)].map((m) => ({ attrs: m[1], items: [...m[2].matchAll(/<li[^>]*>(.*?)<\/li>/gs)].map((i) => i[1]) }))
const summary = (items: string[]) => items.map((i) => [text(i), hrefOf(i)])

describe.each(Object.entries(ROLES))('Web Settings index cards for the %s', (role, make) => {
  const coaching = role === 'coach' || role === 'hitter'
  it('has five white cards without titles by role, every row in the approved order with its destination, session last', async () => {
    const actor = await make()
    const page = await html(actor.userId)
    expect([...page.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)]).toEqual([])
    const cards = [...page.matchAll(/<section aria-label="([a-z]+)" class="rounded-2xl bg-white px-4">/g)].map((m) => m[1])
    expect(cards).toEqual(coaching ? ['security', 'coaching', 'services', 'help', 'session'] : ['security', 'services', 'help', 'session'])
    expect(page).toContain('data-settings-index="true" class="space-y-5"')
    const found = lists(page)
    expect(found).toHaveLength(coaching ? 5 : 4)
    const order = coaching ? [CARDS[0], ['coaching', COACHING_TITLES(role === 'hitter' ? 'Time between sessions' : 'Time between lessons')] as const, CARDS[1], CARDS[2]] : [...CARDS]
    order.forEach(([, rows], n) => {
      if (n === 1 && coaching) {
        expect(found[n].items.map((i) => [titleOf(i), hrefOf(i)])).toEqual(rows.map(([name, href]) => [name, href]))
      } else {
        expect(found[n].items.map((i) => [titleOf(i), hrefOf(i)])).toEqual(rows.map(([name, href]) => [name, href]))
      }
    })
    expect(summary(found.at(-1)!.items)).toEqual(SESSION.map(([name, href]) => [name, href]))
    expect(page).not.toMatch(/Change password|Start coaching|Add your child/)
    expect(page.indexOf('Privacy Policy')).toBeLessThan(page.indexOf('>Sign out<'))
  })

  it('shows values on the right in grey: children for parents, courts/gap/cancel for coaches, none for plain players', async () => {
    const actor = await make()
    const page = await html(actor.userId)
    const found = lists(page)
    const parental = valueOf(found[0].items.at(-1)!)
    if (role === 'parent') {
      expect(parental).toBe('1 child')
    } else {
      expect(parental).toBeNull()
    }
    if (coaching) {
      const values = found[1].items.map(valueOf)
      expect(values).toHaveLength(3)
      for (const item of found[1].items) {
        expect(item).toMatch(/<span class="shrink-0[^"]*text-emerald-pearl-readable[^"]*">/)
      }
      expect(values[0]).toMatch(/Add|1 court|\d+ courts/)
    }
  })

  it('centres the session card and keeps Delete account red', async () => {    const page = await html((await make()).userId)
    const session = lists(page).at(-1)!.items
    expect(session).toHaveLength(2)
    for (const item of session) expect(item).toContain('text-center')
    expect(session[1]).toContain('text-emerald-pearl-alert-red')
    expect(session[0]).toContain('<button type="button"')
    expect(session[0]).not.toContain('<svg')
  })

  it('makes Sign out a centred confirm button and Delete account a plain centred destructive link, with no inline commit', async () => {
    const actor = await make()
    const page = await html(actor.userId)
    expect(page).toMatch(/<button type="button"[^>]*text-center[^>]*><span>Sign out<\/span><\/button>/)
    expect(page).toMatch(/<a [^>]*text-center[^>]*text-emerald-pearl-alert-red[^>]*href="\/settings\/delete"/)
    expect(page).not.toMatch(/<form\b|method="post"/i)
  })

  it('draws the divider from the words on card lists and full-width on the session card, with an icon on every card row and no raw colour', async () => {
    const actor = await make()
    const page = await html(actor.userId)
    const found = lists(page)
    for (const l of found.slice(0, -1)) {
      expect(l.attrs).toContain('after:left-9')
      expect(l.attrs).toContain('after:bg-emerald-pearl-line')
      for (const item of l.items) expect(item).toMatch(/<(?:a|button)\b[^>]*>(?:<svg[^>]*aria-hidden="true")/)
    }
    expect(found.at(-1)!.attrs).toContain('[&amp;&gt;li:not(:last-child)&gt;*]:!border-b')
    expect(page.replace(/#B9BFC2/g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('sizes the rows to the spec: 56px rows, 24px ink icons, 17px titles, 15px grey values, light-grey arrows except in the session card', async () => {
    const actor = await make()
    const page = await html(actor.userId)
    const found = lists(page)
    for (const l of found.slice(0, -1)) {
      for (const item of l.items) {
        expect(item).toContain('min-h-[56px]')
        expect(item).toContain('text-[17px]')
        expect(item).toMatch(/<svg[^>]*h-6 w-6[^>]*text-emerald-pearl-text-on-white[^>]*aria-hidden="true"/)
        expect(item).toMatch(/<svg[^>]*lucide-chevron-right[^>]*text-\[#B9BFC2\]/)
      }
    }
    for (const item of found.at(-1)!.items) {
      expect(item).toContain('min-h-[56px]')
      expect(item).not.toContain('lucide-chevron-right')
    }
    expect(page).toContain('text-emerald-pearl-text-on-white')
  })

  it('uses the spec icons (shield for Privacy, key for Password) and gives Delete account an alert-red label', async () => {
    const actor = await make()
    const page = await html(actor.userId)
    expect(/href="\/settings\/privacy"[^>]*><svg[^>]*lucide-shield/.test(page)).toBe(true)
    expect(/href="\/settings\/password"[^>]*><svg[^>]*lucide-key-round/.test(page)).toBe(true)
    expect(/href="\/settings\/family"[^>]*><svg[^>]*lucide-user-round-cog/.test(page)).toBe(true)
    expect(/href="\/settings\/calendar"[^>]*><svg[^>]*lucide-calendar-check/.test(page)).toBe(true)
    expect(/<a [^>]*href="\/settings\/delete"[^>]*>Delete account<\/a>/.test(page)).toBe(true)
  })

  it('keeps a visible focus ring on every row so focus is not only a pearl fill', async () => {
    const actor = await make()
    const rows = [...(await html(actor.userId)).matchAll(/<(?:a|button)\b[^>]*min-h-\[56px\][^>]*>/g)].map((m) => m[0])
    expect(rows).toHaveLength(coaching ? 14 : 11)
    for (const row of rows) expect(row).toContain('focus-visible:outline-emerald-pearl-emerald-green')
  })

  it('opens every destination as a real route for this role, each with Back to the same Settings index; the index itself goes back to Me', async () => {
    const actor = await make()
    for (const href of [...CARDS.flatMap(([, rows]) => rows.map(([, h]) => h)), '/settings/delete']) {
      const file = href.startsWith('/terms') || href.startsWith('/privacy') ? `src/app/(public)${href.split('?')[0]}/page.tsx` : `src/app/(app)${href}/page.tsx`
      expect(existsSync(file), href).toBe(true)
    }
    const index = await html(actor.userId)
    expect(/<a [^>]*data-log="me\.subBack"[^>]*>/.exec(index)?.[0]).toMatch(/href="\/me"[^>]*aria-label="Me"|aria-label="Me"[^>]*href="\/me"/)
    const dest: [string, () => Promise<{ default: unknown }>][] = [
      ['/settings/profile', () => import('@/app/(app)/settings/profile/page')],
      ['/settings/notifications', () => import('@/app/(app)/settings/notifications/page')],
      ['/settings/privacy', () => import('@/app/(app)/settings/privacy/page')],
      ['/settings/password', () => import('@/app/(app)/settings/password/page')],
      ['/settings/family', () => import('@/app/(app)/settings/family/page')],
      ['/settings/delete', () => import('@/app/(app)/settings/delete/page')],
      ['/help', () => import('@/app/(app)/help/page')],
    ]
    for (const [href, load] of dest) expect(await html(actor.userId, (await load()).default), href).toMatch(/<a [^>]*href="\/settings"/)
  })
})
