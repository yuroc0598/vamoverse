import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { InviteCard } = await import('@/components/chat/invite-card')
import type { InviteCardData, InviteState } from '@/components/chat/invite-card'

const card: InviteCardData = { title: 'Cardio Tennis', when: 'Thu, Dec 18 · 7–8 PM', place: 'Court 4', price: '$40', inviteeFirst: 'Maya', sessionId: 'ses_1' }
// Live server shape for invite update rows: sender-null system rows carry
// mine:false for BOTH viewers; the coach/recipient side comes from
// thread.coach (coachView), never from message.mine.
const html = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(InviteCard, {
    body: 'Alex invited you to Cardio Tennis.', inviteState: 'waiting' as InviteState, coachView: false,
    card, bookingId: 'bkg_1', viewPath: '/sessions/ses_1', ...over,
  }))

describe('Invite card (b72 item b)', () => {
  it('a waiting recipient sees the lesson block plus Accept and Decline pills', () => {
    const m = html({ coachView: false })
    expect(m).toContain('Cardio Tennis')
    expect(m).toContain('Thu, Dec 18 · 7–8 PM')
    expect(m).toContain('Court 4')
    expect(m).toContain('$40')
    expect(m).toContain('>Accept</button>')
    expect(m).toContain('>Decline</button>')
    expect(m).not.toContain('Waiting for a response')
  })

  it('a waiting coach (sender-null row, mine:false) sees the status plus Cancel invite, never the recipient pills', () => {
    const m = html({ coachView: true, body: 'You invited Maya to Cardio Tennis.' })
    expect(m).toContain('Waiting for a response')
    expect(m).toContain('>Cancel invite</button>')
    expect(m).not.toContain('>Accept</button>')
    expect(m).not.toContain('>Decline</button>')
  })

  it('a cancelled card is muted with a struck title, a status line, and no buttons', () => {
    const m = html({ inviteState: 'cancelled', body: 'Alex cancelled the invite.' })
    expect(m).toContain('Alex cancelled the invite.')
    expect(m).toContain('line-through')
    expect(m).toContain('Invite cancelled')
    expect(m).not.toContain('</button>')
  })

  it('an expired card shows Invite expired, dims the block, and hides every button', () => {
    for (const coachView of [false, true]) {
      const m = html({ inviteState: 'expired', coachView, body: 'The invite expired.' })
      expect(m).toContain('Invite expired')
      expect(m).toContain('opacity-70')
      expect(m).not.toContain('Invite cancelled')
      expect(m).not.toContain('</button>')
    }
  })

  it('accepted and declined cards show the block with no action buttons', () => {
    for (const inviteState of ['accepted', 'declined'] as const) {
      const m = html({ inviteState })
      expect(m).toContain('Cardio Tennis')
      expect(m).not.toContain('</button>')
    }
  })
})
