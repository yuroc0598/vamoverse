import { beforeEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SessionAccount } from '@/api/types.gen'

const h = vi.hoisted(() => ({ current: null as null | typeof createElement }))
h.current = createElement
vi.mock('next/link', () => ({
  default: (props: { href: string | { pathname?: string }; children?: import('react').ReactNode; className?: string }) =>
    h.current!('a', { href: String(typeof props.href === 'string' ? props.href : (props.href.pathname ?? '/')), className: props.className }, props.children),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/find',
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))
const sdk = vi.hoisted(() => {
  const getSignedIn = () => null
  const getAccount = () => null
  const getCoachSettings = () => null
  const listPlayers = () => null
  return { getSignedIn, getAccount, getCoachSettings, listPlayers }
})
vi.mock('@/api/sdk.gen', () => sdk)
vi.mock('@/web/ask', () => ({
  ask: async (fn: unknown) => {
    if (fn === sdk.getSignedIn) {
      return { tabs: [
        { key: 'calendar', label: 'Calendar', path: '/calendar', badge: null },
        { key: 'chat', label: 'Chat', path: '/messages', badge: null },
        { key: 'find', label: 'Find', path: '/find', badge: null },
        { key: 'me', label: 'Me', path: '/me', badge: null },
      ] }
    }
    if (fn === sdk.getAccount) return { photoUrl: null }
    return { items: [] }
  },
}))
vi.mock('@/components/layout/AppShell', () => ({
  AppShell: (props: { user: { tabs: { label: string; path: string }[] }; children?: import('react').ReactNode }) =>
    h.current!('div', null,
      h.current!('nav', { 'aria-label': 'Main' }, props.user.tabs.map((t) => h.current!('a', { href: t.path, key: t.path }, t.label))),
      props.children),
}))
const session = vi.hoisted(() => ({ actor: null as SessionAccount | null }))
vi.mock('@/web/session', () => ({
  currentActor: async () => session.actor,
}))

const { default: PublicLayout } = await import('@/app/(public)/layout')
const { LegalReturn } = await import('@/components/legal-return')
const { AppFrame } = await import('@/components/layout/app-frame')

function actor(over: Partial<SessionAccount> = {}): SessionAccount {
  return {
    userId: 'usr_skip', displayName: 'Sam Skip', username: 'samskip', isAdmin: false, playerId: 'ply_skip', providerId: null,
    onboarded: true, needsRatingOrTier: true, setupOpen: true, phoneVerified: true, next: 'done', ...over,
  } as SessionAccount
}

beforeEach(() => {
  session.actor = null
})

const pages = [
  ['Find', 'Find coaches, clubs and courts near you'],
  ['a coach page', 'Alex Rivera'],
  ['Terms', 'Terms of Service'],
] as const

for (const [name, words] of pages) {
  it(`keeps the tabs on ${name} while the setup is open`, async () => {
    session.actor = actor()
    const layout = await PublicLayout({ children: createElement('p', null, words) })
    expect(layout.type).toBe(AppFrame)
    const html = renderToStaticMarkup(await AppFrame(layout.props))
    expect(html).toContain(words)
    expect(html).toContain('aria-label="Main"')
    expect(html).toContain('>Find<')
    expect(html).not.toContain('My account')
  })
}

it('shows the signed-out frame on public pages once the setup is closed without a level', async () => {
  session.actor = actor({ setupOpen: false })
  const html = renderToStaticMarkup(await PublicLayout({ children: createElement('p', null, 'Find coaches') }))
  expect(html).toContain('My account')
  expect(html).not.toContain('aria-label="Main"')
})

it('shows the signed-out frame to visitors', async () => {
  session.actor = null
  const html = renderToStaticMarkup(await PublicLayout({ children: createElement('p', null, 'Find coaches') }))
  expect(html).toContain('Sign in')
  expect(html).not.toContain('aria-label="Main"')
})

it('links back from Terms while the setup is open, and stays quiet once it is closed', async () => {
  session.actor = actor()
  const open = renderToStaticMarkup(await LegalReturn({ from: 'settings' }))
  expect(open).toContain('href="/settings"')
  session.actor = actor({ setupOpen: false })
  expect(renderToStaticMarkup(await LegalReturn({ from: 'settings' }))).toBe('')
})
