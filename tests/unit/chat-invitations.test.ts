import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { ChatList } = await import('@/components/chat/chat-list')
const { NewMenu } = await import('@/components/chat/new-menu')

const person = (over: Record<string, unknown> = {}) => ({
  requestId: 'rq_1', note: 'Hit Saturday?',
  person: { name: 'Sam Okafor', username: 'sam', roleLabel: 'Player', photoUrl: null, city: null },
  ...over,
})
const past = (over: Record<string, unknown> = {}) => ({
  requestId: 'rq_p', note: 'Sunday hit', status: 'accepted', direction: 'incoming', decidedAt: '2026-11-28T10:00:00.000Z',
  person: { name: 'Ken Ito', username: 'ken', roleLabel: 'Coach', photoUrl: null, city: null },
  ...over,
})
const list = (req: unknown) =>
  renderToStaticMarkup(createElement(ChatList, { threads: [], requests: req as never, timeZone: 'America/Los_Angeles', now: new Date('2026-12-24T16:00:00.000Z'), view: 'requests', chatBoundary: null }))
const menu = (props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(NewMenu, props as never))

describe('Chat invitations (6.3)', () => {
  it('the chat list has no Requests card even with pending invitations', () => {
    const m = renderToStaticMarkup(createElement(ChatList, {
      threads: [], requests: { incoming: [person()], outgoing: [], past: [] } as never,
      timeZone: 'America/Los_Angeles', now: new Date('2026-12-24T16:00:00.000Z'), view: 'chat', chatBoundary: null,
    }))
    expect(m).not.toContain('/messages?view=requests')
    expect(m).not.toContain('Requests (1)')
  })

  it('the + menu gains an Invitations item with a red dot on the button and the item only when pending', () => {
    const empty = menu()
    expect(empty).toContain('href="/messages?view=requests"')
    expect(empty).toContain('Invitations')
    expect(empty).not.toContain('bg-emerald-pearl-alert-red')
    const pending = menu({ pendingInvitations: 2 })
    expect(pending.match(/bg-emerald-pearl-alert-red/g)).toHaveLength(2)
    expect(pending).toContain('aria-label="New, Unanswered invitations"')
  })

  it('an empty invitations view shows the empty state and no sections', () => {
    const m = list({ incoming: [], outgoing: [], past: [] })
    expect(m).toContain('No invitations')
    expect(m).toContain('Invitations to connect or join will show here.')
    expect(m).not.toContain('<h2')
  })

  it('pending invitations keep Accept and Decline and can be swiped to delete', () => {
    const m = list({ incoming: [person()], outgoing: [], past: [] })
    expect(m).toContain('aria-label="Pending"')
    expect(m).toContain('>Pending</')
    expect(m).toContain('Sam Okafor')
    expect(m).toContain('Hit Saturday?')
    expect(m).toContain('Accept')
    expect(m).toContain('Decline')
    expect(m).not.toContain('No invitations')
  })

  it('past invitations show status and date with a delete swipe, and pending-empty shows its line', () => {
    const m = list({ incoming: [], outgoing: [], past: [past(), past({ requestId: 'rq_d', status: 'declined', decidedAt: '2026-12-24T10:00:00.000Z' })] })
    expect(m).toContain('>Past</')
    expect(m).toContain('Ken Ito')
    expect(m).toContain('Accepted')
    expect(m).toContain('Nov 28')
    expect(m).toContain('Declined')
    expect(m).toContain('Today')
    expect(m).toContain('No pending invitations.')
    expect(m.match(/>Delete</g)).toHaveLength(2)
  })

  it('sent requests stay in their own section under the pending one', () => {
    const m = list({ incoming: [person()], outgoing: [person({ requestId: 'rq_2' })], past: [past()] })
    const headings = [...m.matchAll(/<h2 class="pb-1\.5 pt-4 text-\[13px\] font-bold[^>]*>([^<]*)</g)].map((x) => x[1])
    expect(headings).toEqual(['Pending', 'Past', 'Sent'])
  })
})
