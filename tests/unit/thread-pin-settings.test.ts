import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ThreadSettings } from '@/app/(app)/messages/[id]/info/thread-settings'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const props = {
  threadId: 'thr_1', name: 'Sunday Hitting', group: true, coach: true, muted: false,
  notify: 'all' as const, muteChoice: null, showName: true, mode: 'chat' as const,
  canLeave: false, leaveReason: null, canBlock: false, iBlocked: false, boundary: 'b'.repeat(22),
}

describe('thread pin to top (build 83 pin)', () => {
  it('shows a Pin chat to top switch reflecting the viewer pinned state', () => {
    const on = renderToStaticMarkup(createElement(ThreadSettings, { ...props, pinned: true }))
    expect(on).toContain('Pin chat to top')
    expect(on).toContain('data-log="chatInfo.pinTop"')
    expect(on).toContain('aria-checked="true"')
    const off = renderToStaticMarkup(createElement(ThreadSettings, { ...props, pinned: false }))
    expect(off).toContain('Pin chat to top')
    expect(off).toContain('aria-checked="false"')
  })
})
