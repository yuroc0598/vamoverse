import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { ArchivedDateList } = await import('@/components/chat/archived-date-list')

const dates = [
  { date: '2026-11-15', dayId: null, endsAt: '2026-11-15T10:00:00-08:00', preview: null, sessionId: 'ses_0', startsAt: '2026-11-15T09:00:00-08:00', threadId: 'c_nov15', timezone: 'America/Los_Angeles', archived: true, past: true },
  { date: '2026-11-08', dayId: null, endsAt: '2026-11-08T10:00:00-08:00', preview: 'See you next week!', sessionId: 'ses_9', startsAt: '2026-11-08T09:00:00-08:00', threadId: null, timezone: 'America/Los_Angeles', archived: true, past: true },
]

describe('archived chats (306)', () => {
  it('lists archived dates newest first with their chats', () => {
    const m = renderToStaticMarkup(createElement(ArchivedDateList, { dates: dates as never }))
    expect(m).toContain('Sun, Nov 15 · 9–10 AM')
    expect(m).toContain('href="/messages/c_nov15?date=2026-11-15"')
    expect(m).toContain('See you next week!')
    expect(m.indexOf('Nov 15')).toBeLessThan(m.indexOf('Nov 8'))
  })

  it('an empty archive says so', () => {
    expect(renderToStaticMarkup(createElement(ArchivedDateList, { dates: [] }))).toContain('No archived chats.')
  })
})
