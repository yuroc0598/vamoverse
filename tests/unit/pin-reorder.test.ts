import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { ChatList } = await import('@/components/chat/chat-list')

const thread = (over: Record<string, unknown> = {}) => ({
  id: 'cnv_1', kind: 'direct', title: 'Dave Kim', subtitle: '@davekim', lastMessage: 'See you Sunday', lastMessageAt: new Date('2030-06-12T20:37:00Z'),
  unread: 0, past: false, photoUrl: null, photoTiles: [], lastMessageMine: false, swipeLeft: 'mute', muted: false, pinned: false, ...over,
})
const requests = { incoming: [], outgoing: [] }
const html = (threads: unknown[]) =>
  renderToStaticMarkup(createElement(ChatList, { threads: threads as never, requests: requests as never, timeZone: 'America/Los_Angeles', now: new Date('2026-12-24T16:00:00.000Z'), view: 'chat', chatBoundary: null }))

describe('pinned-chat reorder handles (build 83 reorder)', () => {
  it('pinned rows carry a reorder handle; plain rows do not', () => {
    const m = html([thread({ id: 'a', pinned: true }), thread({ id: 'b' })])
    expect(m).toContain('aria-label="Reorder Dave Kim"')
    expect(m.match(/aria-label="Reorder/g)).toHaveLength(1)
    expect(m).toContain('data-log="chat.pinHandle"')
  })

  it('unpinned rows keep the exact legacy row with no handle wrapper', () => {
    const m = html([thread({ id: 'b' })])
    expect(m).not.toContain('chat.pinHandle')
    expect(m).toMatch(/<a [^>]*min-h-\[74px\][^>]*href="\/messages\/b"/)
  })
})
