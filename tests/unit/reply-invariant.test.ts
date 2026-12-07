import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const { Conversation } = await import('@/app/(app)/messages/[id]/conversation')

const props = { threadId: 'cnv_1', chatBoundary: 'bnd_AAAAAAAAAAAAAAAAAAAA', initial: [], group: true, replyPrivately: { providerId: 'pro_1', coach: 'Alex' } }
const ANNOUNCEMENT = 'Only Alex Rivera can post here. Your reply goes to them privately.'
const BLOCKED = 'Alex Rivera isn’t taking bookings or messages from you.'
const count = (markup: string, token: string) => markup.split(token).length - 1

const REPLY_BUTTON = /<button[^>]*data-log="chat\.replyPrivately"[^>]*>Reply<\/button>/

describe('Reply privately is offered only for the announcement-only case, and any other blocker still wins', () => {
  it('with replyPrivately set (the announcement-only shape) the footer keeps the server explanation and shows one button labeled exactly Reply, with no composer and no Send', () => {
    const markup = renderToStaticMarkup(React.createElement(Conversation, { ...props, cantSend: ANNOUNCEMENT }))
    expect(markup).toContain(ANNOUNCEMENT)
    expect(markup).toMatch(REPLY_BUTTON)
    expect(count(markup, '<button')).toBe(1)
    expect(markup).not.toContain('Reply to')
    expect(markup).not.toContain('<textarea')
    expect(markup).not.toContain('Send')
  })

  it('names the coach in the footer explanation, never in the action label, using the server value when there is no blocker text', () => {
    const markup = renderToStaticMarkup(React.createElement(Conversation, { ...props, initial: [], replyPrivately: { providerId: 'pro_1', coach: 'Priya' }, cantSend: null }))
    expect(markup).toContain('Only Priya can post here. Your reply goes to them privately.')
    expect(markup).toMatch(REPLY_BUTTON)
    expect(markup).not.toContain('Reply to')
    expect(markup).not.toContain('Alex')
  })

  it('with a blocker and no replyPrivately (blocked, removed, disconnected) the page shows only the blocker, with no Reply and no composer', () => {
    const markup = renderToStaticMarkup(React.createElement(Conversation, { ...props, replyPrivately: null, cantSend: BLOCKED }))
    expect(markup).toContain(BLOCKED)
    expect(markup).not.toContain('Reply to')
    expect(markup).not.toContain('<textarea')
    expect(markup).not.toContain('<button')
  })

  it('the Reply does not need server blocker text to render, and it replaces the composer', () => {
    const markup = renderToStaticMarkup(React.createElement(Conversation, { ...props, cantSend: null }))
    expect(markup).toMatch(REPLY_BUTTON)
    expect(markup).not.toContain('<textarea')
  })

  it('an ordinary thread (no replyPrivately, no blocker) shows the composer', () => {
    const markup = renderToStaticMarkup(React.createElement(Conversation, { ...props, cantSend: null, replyPrivately: null }))
    expect(markup).toContain('<textarea')
    expect(markup).not.toContain('Reply to')
  })
})
