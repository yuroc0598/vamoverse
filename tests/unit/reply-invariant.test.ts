import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const { Conversation } = await import('@/app/(app)/messages/[id]/conversation')

const props = { threadId: 'cnv_1', chatBoundary: 'bnd_AAAAAAAAAAAAAAAAAAAA', initial: [], group: true, replyPrivately: { providerId: 'pro_1', coach: 'Alex' } }
const ANNOUNCEMENT = 'Only Alex can post here. Your reply goes to them privately.'

describe('Reply privately is rendered only when the viewer is not blocked from sending', () => {
  it('with both cantSend and replyPrivately set (the shape the server returns for a non-host in an announcement thread) the page shows the blocker and no Reply button or composer', () => {
    const markup = renderToStaticMarkup(React.createElement(Conversation, { ...props, cantSend: ANNOUNCEMENT }))
    expect(markup).toContain(ANNOUNCEMENT)
    expect(markup).not.toContain('Reply to')
    expect(markup).not.toContain('<textarea')
    expect(markup).not.toContain('<button')
  })

  it('the Reply button needs replyPrivately set and cantSend empty (a shape the server does not produce today), and then it replaces the composer', () => {
    const markup = renderToStaticMarkup(React.createElement(Conversation, { ...props, cantSend: null }))
    expect(markup).toContain('Reply to Alex')
    expect(markup).not.toContain('<textarea')
  })

  it('an ordinary thread (no replyPrivately, no blocker) shows the composer', () => {
    const markup = renderToStaticMarkup(React.createElement(Conversation, { ...props, cantSend: null, replyPrivately: null }))
    expect(markup).toContain('<textarea')
    expect(markup).not.toContain('Reply to')
  })
})
