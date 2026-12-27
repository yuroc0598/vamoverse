import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { ThreadDateBanner } = await import('@/components/chat/thread-date-banner')
const { ThreadMenu } = await import('@/components/chat/thread-menu')

describe('top of a date chat (23-25)', () => {
  it('names the date with its time, the booked box, and General chat instead of All dates', () => {
    const m = renderToStaticMarkup(createElement(ThreadDateBanner, { date: '2026-11-22', range: '9–10 AM', seriesThreadId: 'c_series' }))
    expect(m).toContain('Sun, Nov 22 · 9–10 AM')
    expect(m).toContain('Only players booked on this date.')
    expect(m).toContain('>General chat</a>')
    expect(m).toContain('href="/messages/c_series"')
    expect(m).not.toContain('All dates')
  })

  it('says families in a juniors class', () => {
    const m = renderToStaticMarkup(createElement(ThreadDateBanner, { date: '2026-11-22', range: '9–10 AM', seriesThreadId: 'c_series', juniors: true }))
    expect(m).toContain('Only families booked on this date.')
  })

  it('shows no General chat link on the series chat itself', () => {
    const m = renderToStaticMarkup(createElement(ThreadDateBanner, { date: '2026-11-22', range: null, seriesThreadId: null }))
    expect(m).toContain('Sun, Nov 22')
    expect(m).not.toContain('General chat')
  })
})

describe('remove one date chat (134)', () => {
  it('the menu offers Remove this chat', () => {
    const m = renderToStaticMarkup(createElement(ThreadMenu, {
      searchHref: '/messages/c_1/search', settingsHref: '/messages/c_1/settings',
      dateRemove: { threadId: 'c_1', date: '2026-12-02' }, tone: 'emerald', chatBoundary: null,
    }))
    expect(m).toContain('Remove this chat…')
    expect(m).not.toContain('Remove this date')
  })
})
