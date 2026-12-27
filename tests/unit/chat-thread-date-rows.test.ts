import { readFileSync } from 'fs'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { ThreadDateRows, generalUnread } = await import('@/components/chat/thread-date-rows')

const dates = [
  { date: '2026-12-06', dayId: null, endsAt: '2026-12-06T10:00:00-08:00', preview: null, sessionId: 'ses_1', startsAt: '2026-12-06T09:00:00-08:00', threadId: 'c_dec6', timezone: 'America/Los_Angeles', archived: false, past: false },
  { date: '2026-11-22', dayId: null, endsAt: '2026-11-22T10:00:00-08:00', preview: 'That’s Max’s, thank you!', sessionId: 'ses_0', startsAt: '2026-11-22T09:00:00-08:00', threadId: 'c_nov22', timezone: 'America/Los_Angeles', archived: false, past: true },
]
const html = () =>
  renderToStaticMarkup(createElement(ThreadDateRows, {
    threadId: 'c_series', chatBoundary: null, dates: dates as never, archivedCount: 2, seriesThreadId: 'c_series', generalSub: 'Me: Courts 3 and 4 this Saturday.',
  }))

describe('dates under a class row (23-25, 306)', () => {
  it('lists General chat, coming dates, past dates in grey, and Archived last', () => {
    const m = html()
    const general = m.indexOf('General chat')
    const coming = m.indexOf('Sun, Dec 6 · 9–10 AM')
    const past = m.indexOf('Sun, Nov 22 · 9–10 AM')
    const archived = m.indexOf('>Archived<')
    expect(general).toBeGreaterThan(-1)
    expect(coming).toBeGreaterThan(general)
    expect(past).toBeGreaterThan(coming)
    expect(archived).toBeGreaterThan(past)
    expect(m).toContain('No messages yet')
    expect(m).toContain('Me: Courts 3 and 4 this Saturday.')
    expect(m).toContain('That’s Max’s, thank you!')
    expect(m).toContain('font-semibold')
    expect(m).toContain('2 chats')
    expect(m).toContain('href="/messages/c_series"')
    expect(m).toContain('href="/messages/c_dec6?date=2026-12-06"')
    expect(m).toContain('href="/messages/c_series/dates/archived"')
  })
})

describe('unread numbers on the date rows', () => {
  const row = (date: string, threadId: string, unread: number) => ({
    date, dayId: null, endsAt: `${date}T10:00:00-08:00`, preview: null, sessionId: 'ses_1',
    startsAt: `${date}T09:00:00-08:00`, threadId, timezone: 'America/Los_Angeles', archived: false, past: false, unread,
  })
  const shot = (seriesUnread: number | null, unread: [number, number]) =>
    renderToStaticMarkup(createElement(ThreadDateRows, {
      threadId: 'c_series', chatBoundary: null, seriesThreadId: 'c_series', generalSub: null, seriesUnread,
      dates: [row('2026-12-01', 'c_dec1', unread[0]), row('2026-12-03', 'c_dec3', unread[1])] as never,
    }))

  it('one date unread: the number stands on that row only', () => {
    const m = shot(1, [1, 0])
    expect(m).toContain('aria-label="1 unread"')
    expect(m.match(/aria-label="\d+ unread"/g)).toHaveLength(1)
    expect(m.indexOf('aria-label="1 unread"')).toBeGreaterThan(m.indexOf('c_dec1'))
    expect(generalUnread(1, [{ unread: 1 }, { unread: 0 }])).toBe(0)
  })

  it('general unread: the class rest minus the dates, never below zero', () => {
    expect(generalUnread(2, [{ unread: 1 }, { unread: 0 }])).toBe(1)
    expect(generalUnread(1, [{ unread: 1 }, { unread: 1 }])).toBe(0)
    expect(generalUnread(null, [{ unread: 1 }])).toBe(0)
    const m = shot(2, [1, 0])
    expect(m.match(/aria-label="\d+ unread"/g)).toHaveLength(2)
  })

  it('all read: no number anywhere', () => {
    const m = shot(0, [0, 0])
    expect(m).not.toContain('unread"')
    expect(m).not.toContain('alert-red')
  })

  it('above 99 it reads 99+, and after opening the row the numbers are gone', () => {
    const m = shot(120, [120, 0])
    expect(m).toContain('>99+<')
    const after = shot(0, [0, 0])
    expect(after).not.toContain('unread"')
  })
})

describe('the calls of a class row', () => {
  it('asks for the archived chats only once the class is opened, because the list asks for every class each time Chat opens', () => {
    const row = readFileSync('src/components/chat/series-thread-row.tsx', 'utf8')
    const [atOnce, whenOpen] = row.split('useEffect(() => {').slice(1)
    expect(atOnce).toContain('send(listThreadDates, ')
    expect(atOnce).not.toContain('archived: true')
    expect(whenOpen.trimStart().startsWith('if (!open) return')).toBe(true)
    expect(whenOpen).toContain('query: { archived: true }')
    expect(whenOpen).toContain('[open, thread.id, chatBoundary]')
  })
})
