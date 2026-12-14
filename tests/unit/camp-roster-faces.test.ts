import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/lib/client/api', () => ({ call: vi.fn(), useCommand: () => ({ run: vi.fn(), pending: false }) }))
vi.mock('@/components/start-thread-button', () => ({ StartThreadButton: () => null }))
vi.mock('@/app/(app)/money/remind-button', () => ({ FixPaidButton: () => null, MarkPaidButton: () => null, RefundSentButton: () => null }))
vi.mock('@/lib/client/ask', () => ({ ask: vi.fn() }))
vi.mock('@/components/sent-claim', () => ({ SentClaimLine: () => null }))

const { Signups } = await import('@/app/(app)/events/[id]/signups')

const PHOTO = '/api/photos/pho_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
const row = (over: Record<string, unknown> = {}) => ({
  registrationId: 'reg_1', playerId: 'ply_1', playerName: 'Maya Chen', junior: true, ageText: 'U12',
  ratings: [], tier: null, whoText: 'Maya Chen', statusLabel: 'Confirmed', paymentText: null, owedCents: 0,
  closed: false, noPhotos: false, optionId: 'opt_1', optionLabel: 'U12 Singles', seed: null,
  partnerRegistrationId: null, partnerName: null, lookingForPartner: false, waiver: null,
  sentClaim: null, refundSent: null, refundDirect: null, paidFix: null, remindedText: null,
  refundOptions: null, freedText: null, admitLabel: null, admitConfirm: null, actions: {}, ...over,
})
const html = (rows: unknown[]) =>
  renderToStaticMarkup(createElement(Signups, { eventId: 'ev_1', rows: rows as never, canExport: false, canMessage: false, timeZone: 'America/Los_Angeles', optionNoun: 'event' }))

describe('Camp roster faces (§12 second bank)', () => {
  it('the roster player gets a 24pt face, photo or locked-tones initials', () => {
    const m = html([row({ photoUrl: PHOTO })])
    expect(m).toContain(PHOTO)
    expect(m).toContain('width:24px;height:24px')
    const bare = html([row({ photoUrl: null })])
    expect(bare).not.toContain('/api/photos/')
    expect(bare).toContain('width:24px;height:24px')
    expect(bare).toContain('bg-[#E8EFEB]')
    expect(bare).toContain('text-[#4F7463]')
    expect(bare).toContain('>MC<')
  })

  it('the partner gets a 24pt face next to the partner name', () => {
    const m = html([row({ partnerName: 'Dave Kim', partnerPhotoUrl: PHOTO })])
    expect(m).toContain('partner')
    expect(m).toContain('Dave Kim')
    expect(m).toContain(PHOTO)
    expect(m).toContain('width:24px;height:24px')
  })

  it('an unconsented partner renders initials, never a photo path', () => {
    const m = html([row({ partnerName: 'Dave Kim', partnerPhotoUrl: null })])
    expect(m).toContain('Dave Kim')
    expect(m).not.toContain('/api/photos/')
    expect(m).toContain('>DK<')
  })
})
