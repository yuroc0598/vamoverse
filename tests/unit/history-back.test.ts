import { readFileSync } from 'fs'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => createElement('a', { href, ...rest }, children) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn() }) }))

import { HistoryBack, shouldFromBack, shouldHistoryBack } from '@/components/history-back'
import { BackLink } from '@/components/back-to-me'

describe('history back', () => {
  it('renders a plain link with the default arrow style', () => {
    const html = renderToStaticMarkup(createElement(HistoryBack, { href: '/settings', label: 'Settings' }))
    expect(html).toContain('href="/settings"')
    expect(html).toContain('aria-label="Settings"')
    expect(html).toContain('flex h-11 w-11 items-center justify-center rounded-full text-white')
  })
  it('takes styling and content from the caller', () => {
    const html = renderToStaticMarkup(createElement(HistoryBack, { href: '/x', label: 'X', className: 'mine' }, 'Back'))
    expect(html).toContain('class="mine"')
    expect(html).toContain('>Back</a>')
  })
})

describe('shouldHistoryBack', () => {
  it('backs when the in-app previous path matches, ignoring query strings', () => {
    expect(shouldHistoryBack('/settings/legal', '', '/settings/legal')).toBe(true)
    expect(shouldHistoryBack('/settings/legal?x=1', '', '/settings/legal')).toBe(true)
    expect(shouldHistoryBack('/settings', '', '/settings/legal')).toBe(false)
    expect(shouldHistoryBack(null, '', '/settings/legal')).toBe(false)
  })
  it('falls back to the referrer and to a plain link for direct visits', () => {
    expect(shouldHistoryBack(null, 'https://app.example/settings/legal', '/settings/legal')).toBe(true)
    expect(shouldHistoryBack(null, 'https://google.example/', '/settings/legal')).toBe(false)
    expect(shouldHistoryBack(null, 'not a url', '/settings/legal')).toBe(false)
    expect(shouldHistoryBack(null, '', '/settings/legal')).toBe(false)
  })
})

describe('back link', () => {
  it('keeps the round and text looks on top of the shared helper', () => {
    const round = renderToStaticMarkup(createElement(BackLink, { href: '/me', label: 'Me', round: true }))
    expect(round).toContain('href="/me"')
    expect(round).toContain('aria-label="Me"')
    expect(round).toContain('flex h-11 w-11 items-center justify-center rounded-full bg-white')
    const text = renderToStaticMarkup(createElement(BackLink, { href: '/me', label: 'Me' }))
    expect(text).toContain('href="/me"')
    expect(text).toContain('min-h-11 w-fit')
    expect(text).toContain('Me</a>')
  })
})

describe('back across layouts keeps the scroll place', () => {
  it('marks an expected back that the shell consumes instead of scrolling to top', () => {
    const back = readFileSync('src/components/history-back.tsx', 'utf8')
    const shell = readFileSync('src/components/layout/AppShell.tsx', 'utf8')
    expect(back).toContain("sessionStorage.setItem(EXPECT_BACK_KEY, href.split('?')[0])")
    expect(shell).toContain('EXPECT_BACK_KEY')
    expect(shell).toContain('sessionStorage.getItem(EXPECT_BACK_KEY) === pathname')
    expect(shell).toContain('sessionStorage.removeItem(EXPECT_BACK_KEY)')
    expect(shell).toContain('if (!back && !expected && !window.location.hash) window.scrollTo(0, 0)')
  })
})

describe('shouldFromBack', () => {
  it('counts a matching from marker as came from there', () => {
    expect(shouldFromBack('settings', '?from=settings')).toBe(true)
    expect(shouldFromBack('legal', '?from=legal&x=1')).toBe(true)
    expect(shouldFromBack('settings', '?from=legal')).toBe(false)
    expect(shouldFromBack('settings', '')).toBe(false)
    expect(shouldFromBack(null, '?from=settings')).toBe(false)
    expect(shouldFromBack(undefined, '?from=settings')).toBe(false)
  })

  it('wires the marker from LegalReturn through BackLink', () => {
    const legal = readFileSync('src/components/legal-return.tsx', 'utf8')
    expect(legal).toContain("fromMarker={typeof from === 'string' ? from : null}")
    const back = readFileSync('src/components/back-to-me.tsx', 'utf8')
    expect(back).toContain('fromMarker={fromMarker}')
    expect(back.match(/fromMarker=\{fromMarker\}/g)).toHaveLength(2)
  })
})
