import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { FollowBanner } = await import('@/components/chat/follow-banner')
const { QuotaNote } = await import('@/components/chat/quota-note')
import type { DirectFollow } from '@/lib/chat-quota'

const banner = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(FollowBanner, {
    follow: { following: false, followedBy: false, connected: false } as DirectFollow,
    peerFirst: 'Priya', peerUserId: 'usr_1', comingBooking: false, ...over,
  }))
const note = (messagesLeft: number | null, peerFirst = 'Priya') =>
  renderToStaticMarkup(createElement(QuotaNote, { messagesLeft, peerFirst }))

describe('follow banner in chat (88)', () => {
  it('strangers get the banner with Follow', () => {
    const m = banner()
    expect(m).toContain('You’re not connected yet')
    expect(m).toContain('Follow each other to connect.')
    expect(m).toContain('>Follow</button>')
  })

  it('after following there is no button', () => {
    const m = banner({ follow: { following: true, followedBy: false, connected: false } })
    expect(m).toContain('You follow Priya')
    expect(m).not.toContain('</button>')
  })

  it('a follower gets Follow back', () => {
    const m = banner({ follow: { following: false, followedBy: true, connected: false }, peerFirst: 'Maya' })
    expect(m).toContain('Maya follows you')
    expect(m).toContain('>Follow back</button>')
  })

  it('renders nothing once connected or with a coming booking', () => {
    expect(banner({ follow: { following: true, followedBy: true, connected: true } })).toBe('')
    expect(banner({ comingBooking: true })).toBe('')
    expect(banner({ follow: null })).toBe('')
  })

  it('renders no button without a peer user id', () => {
    const m = banner({ peerUserId: null })
    expect(m).toContain('You’re not connected yet')
    expect(m).not.toContain('</button>')
  })
})

describe('quota note in chat (88)', () => {
  it('counts down while messages are left and stays silent when unlimited', () => {
    expect(note(3)).toContain('3 of 3 messages left until you’re connected')
    expect(note(1)).toContain('1 of 3 messages left until you’re connected')
    expect(note(null)).toBe('')
  })

  it('names when writing opens again after the third', () => {
    expect(note(0)).toContain('You sent 3 messages. You can write more once you and Priya follow each other.')
  })
})
