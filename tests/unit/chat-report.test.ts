import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { ReportReasons } = await import('@/app/(app)/messages/[id]/report/report-reasons')
const { ReportMessages } = await import('@/app/(app)/messages/[id]/report/messages/report-messages')

const items = [
  { id: 'm1', body: 'Hello there', senderName: 'Dave Kim', createdAt: '2026-12-20T10:00:00.000Z', mine: false },
  { id: 'm2', body: 'Hi Dave', senderName: 'Alex Rivera', createdAt: '2026-12-20T10:01:00.000Z', mine: true },
]

describe('report flow (79, 80)', () => {
  it('lists three reasons that lead to the message picker', () => {
    const m = renderToStaticMarkup(createElement(ReportReasons, { threadId: 't1', select: null }))
    expect(m).toContain('Spam')
    expect(m).toContain('Harassment')
    expect(m).toContain('Something else')
    expect(m).toContain('/messages/t1/report/messages?reason=spam')
  })

  it('asks for at least one message from the other person before sending', () => {
    const m = renderToStaticMarkup(createElement(ReportMessages, { threadId: 't1', reason: 'spam', name: 'Dave Kim', first: 'Dave', items, zone: 'UTC', chatBoundary: null, sentCopy: 'Report sent.' }))
    expect(m).toContain('Select the messages to include in your report.')
    expect(m).toContain('Select at least one message from Dave.')
    expect(m).toContain('disabled')
    expect(m).toContain('Hello there')
  })
})

describe('report flow entry from a message (304)', () => {
  it('forwards the reported message into the picker', () => {
    const conversation = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    expect(conversation).toContain('reportHref={group ? `/messages/${threadId}/settings/report` : `/messages/${threadId}/report?select=${menuMessage.id}`}')
    const m = renderToStaticMarkup(createElement(ReportReasons, { threadId: 't1', select: 'm1' }))
    expect(m).toContain('/messages/t1/report/messages?reason=spam&amp;select=m1')
    const p = renderToStaticMarkup(createElement(ReportMessages, { threadId: 't1', reason: 'spam', name: 'Dave Kim', first: 'Dave', items, zone: 'UTC', initial: ['m1'], chatBoundary: null, sentCopy: 'Report sent.' }))
    expect(p).toContain('1 selected')
    expect(p).not.toContain('Select at least one message from Dave.')
  })
})
