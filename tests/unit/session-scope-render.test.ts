import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/lib/client/api', () => ({ call: vi.fn(), callConfirmingOverlap: vi.fn(), useCommand: () => ({ run: vi.fn(), pending: false }) }))

const { ChatList } = await import('@/components/chat/chat-list')
const { StartThreadButton } = await import('@/components/start-thread-button')
const { MoveSession } = await import('@/app/(app)/sessions/[id]/session-manage')
const { SeriesLinks } = await import('@/components/series-links')

const thread = (over: Record<string, unknown> = {}) => ({
  id: 'cnv_1', kind: 'offering', title: '3.5 Doubles Clinic · Wed Dec 16', subtitle: '6 PM · 6 players',
  lastMessage: 'Dec 16 crew, the fee is due Tuesday night.', lastMessageAt: new Date('2026-12-15T19:33:00Z'),
  unread: 0, past: false, photoUrl: null, photoTiles: [], lastMessageMine: false, swipeLeft: 'mute', muted: false, ...over,
})

describe('per-date chats render (78-2)', () => {
  it('lists a per-date chat as one unified title line with its preview and no Past box', () => {
    const m = renderToStaticMarkup(createElement(ChatList, {
      threads: [thread()] as never, requests: { incoming: [], outgoing: [] } as never,
      timeZone: 'America/Los_Angeles', view: 'chat',
    }))
    expect(m).toContain('3.5 Doubles Clinic · Wed Dec 16')
    expect(m).toContain('Dec 16 crew, the fee is due Tuesday night.')
    expect(m).not.toContain('>Past<')
  })

  it('opens the per-date chat from the booking page Group chat button', () => {
    const m = renderToStaticMarkup(createElement(StartThreadButton, { target: { sessionId: 'ses_1' } as never, label: 'Group chat' }))
    expect(m).toContain('>Group chat</button>')
  })

  it('links a series date to its group chat and its series details', () => {
    const m = renderToStaticMarkup(createElement(SeriesLinks, { sessionId: 'ses_1', offeringId: 'off_1', groupChat: true }))
    expect(m).toContain('>Group chat</button>')
    expect(m).toContain('href="/series/off_1"')
    expect(m).toContain('Series details ›')
    const plain = renderToStaticMarkup(createElement(SeriesLinks, { sessionId: 'ses_1', offeringId: null, groupChat: false }))
    expect(plain).not.toContain('Group chat')
    expect(plain).not.toContain('/series/')
  })

  it('moves a date with the form and no scope sheet until asked', () => {
    const m = renderToStaticMarkup(createElement(MoveSession, {
      sessionId: 'ses_1', date: '2026-12-16', time: '18:00', duration: 90,
      offeringId: 'off_1', lastDate: false, scopeTitle: 'Change time on Wed, Dec 16?',
    }))
    expect(m).toContain('>Move</button>')
    expect(m).not.toContain('This date only')
    expect(m).not.toContain('This and future dates')
  })
})
