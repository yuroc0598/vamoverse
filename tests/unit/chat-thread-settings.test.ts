import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ThreadSettings } from '@/app/(app)/messages/[id]/info/thread-settings'
import { ChatModeControls } from '@/app/(app)/messages/[id]/info/chat-mode-controls'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const props = {
  threadId: 'thr_1', name: 'Little Aces', group: true, coach: true, muted: false,
  notify: 'all' as const, muteChoice: null, showName: true, mode: 'chat' as const,
  canLeave: false, leaveReason: null, canBlock: false, iBlocked: false, boundary: 'b'.repeat(22),
}
const settings = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(ThreadSettings, { ...props, pinned: false, ...over } as never))

describe('chat settings sections (128, 305, 306)', () => {
  it('the coach settings split into Just for you and For the whole group', () => {
    const m = settings()
    expect(m).toContain('Just for you')
    expect(m).toContain('For the whole group')
    expect(m.indexOf('Just for you')).toBeLessThan(m.indexOf('chatInfo.pinTop'))
    expect(m.indexOf('For the whole group')).toBeLessThan(m.indexOf('chatInfo.posting'))
  })

  it('members get no headings', () => {
    const m = settings({ coach: false })
    expect(m).not.toContain('Just for you')
    expect(m).not.toContain('For the whole group')
    expect(m).toContain('chatInfo.showName')
  })

  it('the host picks one chat or one per date with the archive choice (305)', () => {
    const m = settings({ chatMode: { chat: 'dates', archiveAfterWeeks: 2, offeringId: 'off_1' }, series: true, archivedCount: 2 })
    expect(m).toContain('One chat for all dates')
    expect(m).toContain('One chat per date')
    expect(m).toContain('Plus a General chat for everyone')
    expect(m).toContain('Archive old date chats')
    expect(m).toContain('After 2 weeks')
  })

  it('everybody gets Archived chats with the count, nobody gets the host rows (306)', () => {
    const m = settings({ coach: false, archivedCount: 2, series: true })
    expect(m).toContain('Archived chats')
    expect(m).toContain('/messages/thr_1/dates/archived')
    expect(m).not.toContain('One chat per date')
  })

  it('no archived line without archived chats', () => {
    expect(settings({ series: true, archivedCount: 0 })).not.toContain('Archived chats')
  })
})

describe('chat mode controls (305)', () => {
  it('marks the current choice and hides the archive picker in one-chat mode', () => {
    const m = renderToStaticMarkup(createElement(ChatModeControls, { offeringId: 'off_1', chat: 'one', archiveAfterWeeks: null, boundary: null }))
    expect(m).toContain('One chat for all dates')
    expect(m).toContain('aria-checked="true"')
    expect(m).not.toContain('Archive old date chats')
  })
})
