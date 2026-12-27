import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { ChatList } = await import('@/components/chat/chat-list')
const { StartThreadButton } = await import('@/components/start-thread-button')
const { MoveButton, Roster } = await import('@/app/(app)/sessions/[id]/session-manage')
const { ViewClassLink } = await import('@/components/series-links')
const { PlayersListHead } = await import('@/components/class-waitlist')

const thread = (over: Record<string, unknown> = {}) => ({
  id: 'cnv_1', kind: 'offering', title: '3.5 Doubles Clinic · Wed Dec 16', subtitle: '6 PM · 6 players',
  lastMessage: 'Dec 16 crew, the fee is due Tuesday night.', lastMessageAt: new Date('2026-12-15T19:33:00Z'),
  unread: 0, past: false, photoUrl: null, photoTiles: [], lastMessageMine: false, swipeLeft: 'mute', muted: false, ...over,
})

describe('per-date chats render (78-2)', () => {
  it('lists a per-date chat as one unified title line with its preview and no Past box', () => {
    const m = renderToStaticMarkup(createElement(ChatList, {
      threads: [thread()] as never, requests: { incoming: [], outgoing: [] } as never,
      timeZone: 'America/Los_Angeles', now: new Date('2026-12-24T16:00:00.000Z'), view: 'chat', chatBoundary: null,
    }))
    expect(m).toContain('3.5 Doubles Clinic · Wed Dec 16')
    expect(m).toContain('Dec 16 crew, the fee is due Tuesday night.')
    expect(m).not.toContain('>Past<')
  })

  it('opens the per-date chat from the booking page Group chat button', () => {
    const m = renderToStaticMarkup(createElement(StartThreadButton, { target: { sessionId: 'ses_1' } as never, label: 'Group chat' }))
    expect(m).toContain('>Group chat</button>')
  })

  it('links a series date to its class page as plain words', () => {
    const m = renderToStaticMarkup(createElement(ViewClassLink, { offeringId: 'off_1' }))
    expect(m).toContain('href="/series/off_1"')
    expect(m).toContain('View class ›')
    expect(m).not.toContain('Series details')
  })

  it('hides the empty roster line once somebody is invited', () => {
    const empty = renderToStaticMarkup(createElement(Roster, { entries: [], timeZone: 'America/Los_Angeles' }))
    expect(empty).toContain('No one yet.')
    const invited = renderToStaticMarkup(createElement(Roster, { entries: [], timeZone: 'America/Los_Angeles', invitedCount: 1 }))
    expect(invited).not.toContain('No one yet.')
  })

  it('keeps the only spot for the invitee instead of Full', () => {
    const m = renderToStaticMarkup(createElement(PlayersListHead, { taken: 1, capacity: 1, waiting: 0, offered: 0, booked: 0, keptFor: 'Sarah' }))
    expect(m).toContain('Kept for Sarah')
    expect(m).not.toContain('>Full<')
    const open = renderToStaticMarkup(createElement(PlayersListHead, { taken: 0, capacity: 1, waiting: 0, offered: 0, booked: 0, keptFor: 'Sarah' }))
    expect(open).not.toContain('Kept for Sarah')
  })

  it('opens the move sheet from the Move button', () => {
    const m = renderToStaticMarkup(createElement(MoveButton, {
      target: { sessionId: 'ses_1', repeats: true, lastDate: false, sessionKind: 'group', current: { startsAt: '2026-12-16T18:00:00Z', endsAt: '2026-12-16T19:30:00Z', place: 'Courts', timezone: 'America/Los_Angeles' } },
    }))
    expect(m).toContain('>Move</button>')
  })
})
