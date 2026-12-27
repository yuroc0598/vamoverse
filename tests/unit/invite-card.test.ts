import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { InviteCard, InviteDeclineQuestion, InviteCancelQuestion } = await import('@/components/chat/invite-card')
import type { InviteCard as Card } from '@/lib/invite-card'
import { inviteCampLeo, inviteLessonMaya, INVITE_TIME_ZONE } from './invite-card-data'

const TZ = INVITE_TIME_ZONE

const show = (invite: Card, over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(InviteCard, {
  invite,
  isCoach: false,
  timeZone: TZ,
  viewInvitePath: null,
  peerName: null,
  ...over,
}))

describe('invite card in chat (16)', () => {
  it('a waiting invitee sees the band, the three rows, the need line and both pills', () => {
    const html = show(inviteLessonMaya())
    expect(html).toContain('Alex invites you')
    expect(html).toContain('Private')
    expect(html).toContain('Private lesson')
    expect(html).toContain('DATE · TIME')
    expect(html).toContain('Thu, Dec 3 · 7–8 PM')
    expect(html).toContain('LOCATION')
    expect(html).toContain('Fremont Tennis Center')
    expect(html).toContain('PRICE')
    expect(html).toContain('$90')
    expect(html).toContain('Your answer is needed')
    expect(html).toContain('Answer by Wed, Dec 2 at 7 PM.')
    expect(html).toContain('>Accept</button>')
    expect(html).toContain('>Decline</button>')
  })
  it('a waiting coach sees the wait box and the red cancel words', () => {
    const card = inviteLessonMaya()
    card.allowed = ['cancel']
    const html = show(card, { isCoach: true, peerName: 'Maya Chen' })
    expect(html).toContain('You sent an invitation')
    expect(html).toContain('Waiting for Maya')
    expect(html).toContain('>Cancel invite</button>')
    expect(html).not.toContain('>Accept</button>')
    expect(html).not.toContain('>Decline</button>')
  })
  it('a camp opens its event and nothing else', () => {
    const html = show(inviteCampLeo(), { viewInvitePath: '/events/e_1' })
    expect(html).toContain('Junior Camp · Leo')
    expect(html).toContain('Dec 28–30 · 9 AM–noon')
    expect(html).toContain('>$255</span>')
    expect(html).not.toContain('bg-[#E8F6EF]')
    expect(html).toContain('>View invite</a>')
    expect(html).not.toContain('>Accept</button>')
    expect(html).not.toContain('>Decline</button>')
  })
  it('a cancelled camp shows the band, the title and only the grey box', () => {
    const card = inviteCampLeo()
    card.state = 'event_cancelled'
    const html = show(card, { viewInvitePath: '/events/e_1' })
    expect(html).toContain('Alex invites you')
    expect(html).toContain('Junior Camp · Leo')
    expect(html).toContain('Junior Camp was cancelled.')
    expect(html).toContain('No days remain.')
    expect(html).not.toContain('DATE · TIME')
    expect(html).not.toContain('LOCATION')
    expect(html).not.toContain('PRICE')
    expect(html).not.toContain('>View invite</a>')
  })
  it('ended cards show the answer and no buttons', () => {
    const accepted = show({ ...inviteLessonMaya(), state: 'accepted' })
    expect(accepted).toContain('You accepted')
    expect(accepted).toContain('You’re booked.')
    expect(accepted).not.toContain('</button>')
    const declined = show({ ...inviteLessonMaya(), state: 'declined' })
    expect(declined).toContain('You declined')
    expect(declined).toContain('Nothing was booked or charged.')
    expect(declined).not.toContain('</button>')
  })
})

describe('invite decline question (127)', () => {
  it('asks in the middle with the session and who is told', () => {
    const html = renderToStaticMarkup(createElement(InviteDeclineQuestion, {
      title: 'Decline this invite?', sessionLine: 'Private lesson · Thu, Dec 3 · 7–8 PM',
      toldLine: 'Alex is told. Nothing is charged.', busy: false, notice: null,
      onConfirm: () => {}, onBack: () => {},
    }))
    expect(html).toContain('Decline this invite?')
    expect(html).toContain('Private lesson · Thu, Dec 3 · 7–8 PM')
    expect(html).toContain('Alex is told. Nothing is charged.')
    expect(html).toContain('>Decline</button>')
    expect(html).toContain('>Back</button>')
    expect(html).toContain('role="dialog"')
  })
})

describe('invite cancel question (18)', () => {
  it('asks with keep invite', () => {
    const html = renderToStaticMarkup(createElement(InviteCancelQuestion, {
      title: 'Cancel the invite to Maya?', body: 'Private lesson, Thu, Dec 3 at 7 PM. Maya hasn’t accepted, so nothing was paid. Maya is told.',
      backLabel: 'Keep invite', busy: false, notice: null, onConfirm: () => {}, onBack: () => {},
    }))
    expect(html).toContain('Cancel the invite to Maya?')
    expect(html).toContain('Maya is told.')
    expect(html).toContain('>Cancel invite</button>')
    expect(html).toContain('>Keep invite</button>')
  })
})
