import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import type { FollowedPerson } from '@/api/types.gen'

const pathBox = vi.hoisted(() => ({ path: '/settings' }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => pathBox.path,
}))

const { FollowList } = await import('@/components/follow-list')
const { SettingsBack } = await import('@/app/(app)/settings/settings-back')

const person = (over: Record<string, unknown> = {}): FollowedPerson => ({
  userId: 'usr_1', name: 'Sam Lee', username: 'samlee', photoUrl: null, roleLabel: 'Player', city: 'Fremont',
  following: true, followedBy: false, connected: false, ...over,
} as FollowedPerson)
const counts = { following: 1, followers: 0, connected: 0 }
const list = (items: FollowedPerson[]) =>
  renderToStaticMarkup(createElement(FollowList, { tab: 'following', items, q: '', counts }))

describe('follow rows and settings back (302, 250)', () => {
  it('shows the username when the server flags it, even when unique', () => {
    const m = list([person({ showUsername: true })])
    expect(m).toContain('>Player · Fremont · @samlee<')
  })

  it('keeps rows unchanged without the flag, with the local duplicate fallback', () => {
    expect(list([person()])).toContain('>Player · Fremont<')
    expect(list([person()])).not.toContain('@samlee')
    const dup = list([person({ userId: 'usr_1' }), person({ userId: 'usr_2' })])
    expect(dup).toContain('@samlee')
  })

  it('hides the generic back on the connections pages', () => {
    pathBox.path = '/settings/connections'
    expect(renderToStaticMarkup(createElement(SettingsBack))).toBe('')
    pathBox.path = '/settings/connections/claude'
    expect(renderToStaticMarkup(createElement(SettingsBack))).toBe('')
    pathBox.path = '/settings/agents'
    expect(renderToStaticMarkup(createElement(SettingsBack))).not.toBe('')
  })

  it('toasts only the disconnect title', () => {
    const source = readFileSync('src/app/(app)/settings/connections/[clientId]/manage-agent.tsx', 'utf8')
    expect(source).toContain('notice ? notice.title : disconnectedToast(shown)')
    expect(source).not.toContain('${notice.title} ${notice.body}')
  })
})
