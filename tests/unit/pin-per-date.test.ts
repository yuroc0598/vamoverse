import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { ChatList } = await import('@/components/chat/chat-list')

const thread = (over: Record<string, unknown> = {}) => ({
  id: 'cnv_1', kind: 'offering', title: 'Hitting with Maya', subtitle: null, lastMessage: 'See you Sunday', lastMessageAt: new Date('2030-06-12T20:37:00Z'),
  unread: 0, past: false, photoUrl: null, photoTiles: [], lastMessageMine: false, swipeLeft: 'mute', muted: false,
  offeringId: 'off_1', eventId: null, sessionId: null, dates: [], pinned: false, ...over,
})
const requests = { incoming: [], outgoing: [] }
const html = (threads: unknown[]) =>
  renderToStaticMarkup(createElement(ChatList, { threads: threads as never, requests: requests as never, timeZone: 'America/Los_Angeles', now: new Date('2026-12-24T16:00:00.000Z'), view: 'chat', chatBoundary: null }))

const date = { date: '2026-12-14', sessionId: 'ses_1', dayId: null, threadId: 'cnv_1', startsAt: null, endsAt: null, timezone: 'America/Los_Angeles', preview: null }

describe('per-date thread entries (build 83 pin follow-up)', () => {
  it('names the date on a series thread opened on one date', () => {
    const m = html([thread({ sessionId: 'ses_1', dates: [date] })])
    expect(m).toContain('Mon, Dec 14 · Hitting with Maya')
  })

  it('leaves whole-series threads untitled by date', () => {
    const m = html([thread({ dates: [date] })])
    expect(m).toContain('>Hitting with Maya<')
    expect(m).not.toContain('Mon, Dec 14')
  })

  it('ignores date rows that do not resolve', () => {
    const m = html([thread({ sessionId: 'ses_9', dates: [date] })])
    expect(m).toContain('>Hitting with Maya<')
    expect(m).not.toContain('Mon, Dec 14')
  })
})
