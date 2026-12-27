import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { ChatList } = await import('@/components/chat/chat-list')
const { readDraft, saveDraft } = await import('@/lib/chat-drafts')

const thread = (over: Record<string, unknown> = {}) => ({
  id: 'cnv_1', kind: 'direct', title: 'Dave Kim', subtitle: '@davekim', lastMessage: 'See you Thursday', lastMessageAt: new Date('2030-06-12T20:37:00Z'),
  unread: 0, past: false, photoUrl: null, photoTiles: [], lastMessageMine: false, swipeLeft: 'mute', muted: false, ...over,
})
const requests = { incoming: [], outgoing: [] }
const html = (threads: unknown[], activeId: string | null = null) =>
  renderToStaticMarkup(createElement(ChatList, { threads: threads as never, requests: requests as never, timeZone: 'America/Los_Angeles', now: new Date('2026-12-24T16:00:00.000Z'), view: 'chat', chatBoundary: null, activeId }))

describe('Chat split view: open row', () => {
  it('marks the open chat mint with a 3px green left line, other rows stay white', () => {
    const m = html([thread(), thread({ id: 'cnv_2', title: 'Sam Okafor' })], 'cnv_2')
    const open = m.slice(m.indexOf('href="/messages/cnv_2"') - 400, m.indexOf('href="/messages/cnv_2"'))
    expect(open).toContain('bg-[#E8F6EF]')
    expect(open).toContain('shadow-[inset_3px_0_0_#4F7463]')
    const other = m.slice(m.indexOf('href="/messages/cnv_1"') - 400, m.indexOf('href="/messages/cnv_1"'))
    expect(other).not.toContain('shadow-[inset_3px_0_0_#4F7463]')
  })

  it('adds the @username when two chats share a name', () => {
    const m = html([thread({ subtitle: '@davekim' }), thread({ id: 'cnv_2', subtitle: '@davekim2' }), thread({ id: 'cnv_3', title: 'Sam Okafor', subtitle: '@sam' })])
    expect(m).toContain('Dave Kim · @davekim')
    expect(m).toContain('Dave Kim · @davekim2')
    expect(m).not.toContain('Sam Okafor · ')
  })

  it('marks nothing when no chat is open', () => {
    expect(html([thread()])).not.toContain('shadow-[inset_3px_0_0_#4F7463]')
  })

  it('titles and previews get two lines', () => {
    const m = html([thread({ title: 'Junior Development (10\u201314) \u00b7 Thursday Group' })])
    expect(m).toContain('text-[15.68px] leading-[1.35] line-clamp-2')
    expect(m).toContain('text-[13px] leading-[1.45] line-clamp-2')
  })

  it('shows the writer in front of a group preview once the server sends one', () => {
    const m = html([thread({ kind: 'offering', lastMessageSender: 'Alex Rivera' })])
    expect(m).toContain('Alex Rivera: ')
    const direct = html([thread({ lastMessageSender: 'Dave Kim' })])
    expect(direct).not.toContain('Dave Kim: ')
  })
})

describe('Chat drafts across chat switches', () => {
  it('keeps one draft per thread and clears on empty', () => {
    saveDraft('cnv_1', 'About Thursday: ')
    saveDraft('cnv_2', 'Hi Sam')
    expect(readDraft('cnv_1')).toBe('About Thursday: ')
    expect(readDraft('cnv_2')).toBe('Hi Sam')
    expect(readDraft('cnv_9')).toBe('')
    saveDraft('cnv_1', '')
    expect(readDraft('cnv_1')).toBe('')
    saveDraft('cnv_2', '')
  })
})
