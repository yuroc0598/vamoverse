import { describe, expect, it } from 'vitest'
import { followBannerCopy, followBannerKind, quotaCounterText, quotaLimitText, sendRefusalText } from '@/lib/chat-quota'

describe('chat before two people are connected (88)', () => {
  it('shows no banner once connected, with a coming booking, or outside a 1:1 chat', () => {
    expect(followBannerKind({ following: true, followedBy: true, connected: true }, false)).toBeNull()
    expect(followBannerKind({ following: false, followedBy: false, connected: false }, true)).toBeNull()
    expect(followBannerKind(null, false)).toBeNull()
  })

  it('picks the banner by follow state', () => {
    expect(followBannerKind({ following: false, followedBy: false, connected: false }, false)).toBe('stranger')
    expect(followBannerKind({ following: true, followedBy: false, connected: false }, false)).toBe('following')
    expect(followBannerKind({ following: false, followedBy: true, connected: false }, false)).toBe('followedBy')
  })

  it('words each banner as approved', () => {
    expect(followBannerCopy('stranger', 'Priya')).toEqual({
      title: 'You’re not connected yet',
      body: 'Follow each other to connect. Until then, each of you can send 3 messages.',
      button: 'Follow',
    })
    expect(followBannerCopy('following', 'Priya')).toEqual({
      title: 'You follow Priya',
      body: 'You’re connected when Priya follows you back. Until then, each of you can send 3 messages.',
      button: null,
    })
    expect(followBannerCopy('followedBy', 'Maya')).toEqual({
      title: 'Maya follows you',
      body: 'Follow back to connect. Until then, each of you can send 3 messages.',
      button: 'Follow back',
    })
  })

  it('counts the messages down and names when writing opens again', () => {
    expect(quotaCounterText(3)).toBe('3 of 3 messages left until you’re connected')
    expect(quotaCounterText(1)).toBe('1 of 3 messages left until you’re connected')
    expect(quotaLimitText('Priya')).toBe('You sent 3 messages. You can write more once you and Priya follow each other.')
  })

  it('keeps the spec copy for a refused send and leaves the rest to the server text', () => {
    expect(sendRefusalText('limit_reached', 'Priya')).toBe('You sent 3 messages. You can write more once you and Priya follow each other. Nothing was sent.')
    expect(sendRefusalText('blocked_pair', 'Jordan')).toBe('You can’t message Jordan any more. Nothing was sent.')
    expect(sendRefusalText('limit_rich', 'Priya')).toBeNull()
    expect(sendRefusalText(undefined, 'Priya')).toBeNull()
  })
})
