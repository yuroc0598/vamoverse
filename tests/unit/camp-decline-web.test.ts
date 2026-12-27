import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  campDeclineChanged, campDeclineDayRange, campDeclineRemoved, campDeclineSession, campDeclineTitle, campDeclineTold,
  changedPreviewOf,
} from '@/lib/camp-decline'
import type { DeclineInvitePreview, RegistrationDetail } from '@/api/types.gen'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const { CampDeclineDialog } = await import('@/components/camp-decline-dialog')

const TZ = 'America/Los_Angeles'
const preview = (over: Record<string, unknown> = {}): DeclineInvitePreview => ({
  registrationId: 'reg_1', playerName: 'Leo Kim', eventTitle: 'Junior Camp',
  days: [
    { dayId: 'd1', dayLabel: 'Dec 28', startsAt: '2026-12-28T17:00:00.000Z' },
    { dayId: 'd2', dayLabel: 'Dec 30', startsAt: '2026-12-30T17:00:00.000Z' },
  ],
  spotsLine: 'Both spots will be released.', message: 'Decline the invite?', version: 'v1', ...over,
} as unknown as DeclineInvitePreview)
const detail = (over: Record<string, unknown> = {}): RegistrationDetail => ({
  hosts: [{ name: 'Alex Rivera', slug: null }],
  days: [
    { id: 'd1', endsAt: '2026-12-28T20:00:00.000Z' },
    { id: 'd2', endsAt: '2026-12-30T20:00:00.000Z' },
  ],
  payByCard: { amountCents: 30000 },
  balanceDueCents: 0, howToPay: null, ...over,
} as unknown as RegistrationDetail)

describe('camp decline question (280)', () => {
  it('titles one, two and three days', () => {
    expect(campDeclineTitle('Leo Kim', 1)).toBe('Decline Leo’s invite?')
    expect(campDeclineTitle('Leo Kim', 2)).toBe('Decline Leo’s invite for both days?')
    expect(campDeclineTitle('Leo Kim', 3)).toBe('Decline Leo’s invite for all 3 days?')
  })

  it('ranges the day from the invite and joins the session line', () => {
    const days = [
      { dayId: 'd1', dayLabel: 'Dec 28', startsAt: '2026-12-28T17:00:00.000Z', endsAt: '2026-12-28T20:00:00.000Z' },
      { dayId: 'd2', dayLabel: 'Dec 30', startsAt: '2026-12-30T17:00:00.000Z', endsAt: '2026-12-30T20:00:00.000Z' },
    ]
    expect(campDeclineDayRange(days, TZ)).toBe('9 AM–noon')
    expect(campDeclineDayRange([{ ...days[0]!, endsAt: null }], TZ)).toBeNull()
    expect(campDeclineSession('Junior Camp', ['Dec 28', 'Dec 30'], '9 AM–noon')).toBe('Junior Camp · Dec 28 and Dec 30 · 9 AM–noon')
  })

  it('tells one day differently from several', () => {
    expect(campDeclineTold('Alex', 1, 'The spot will be released.')).toBe('Alex is told, and someone else can have the spot. Nothing is charged.')
    expect(campDeclineTold('Alex', 2, 'Both spots will be released.')).toBe('Alex is told. Both spots will be released. Nothing is charged.')
    expect(campDeclineTold('Alex', 3, 'All 3 spots will be released.')).toBe('Alex is told. All 3 spots will be released. Nothing is charged.')
  })

  it('boxes what changed with the new days and price', () => {
    const fresh = preview({ days: [{ dayId: 'd2', dayLabel: 'Dec 30', startsAt: '2026-12-30T17:00:00.000Z' }], version: 'v2' })
    expect(campDeclineRemoved(preview().days, fresh)).toEqual(['Dec 28'])
    expect(campDeclineChanged(['Dec 28'], ['Dec 30'], '$85')).toBe('What changed · Dec 28 was cancelled. The invite is now for Dec 30, $85. Nothing was declined.')
    expect(campDeclineChanged(['Dec 28'], ['Dec 30'], null)).toBe('What changed · Dec 28 was cancelled. The invite is now for Dec 30. Nothing was declined.')
  })

  it('takes the fresh preview only from a 409 that carries days', () => {
    const fresh = preview({ version: 'v2' })
    expect(changedPreviewOf({ status: 409, details: { declinePreview: fresh } })).toBe(fresh)
    expect(changedPreviewOf({ status: 409, details: {} })).toBeNull()
    expect(changedPreviewOf({ status: 409, details: { declinePreview: { ...fresh, days: [] } } })).toBeNull()
    expect(changedPreviewOf({ status: 422, details: { declinePreview: fresh } })).toBeNull()
    expect(changedPreviewOf(new Error('nope'))).toBeNull()
  })

  it('renders the full question with Decline and Back', () => {
    const m = renderToStaticMarkup(createElement(CampDeclineDialog, {
      preview: preview(), detail: detail(), timeZone: TZ, onDone: () => undefined, onBack: () => undefined,
    }))
    expect(m).toContain('Decline Leo’s invite for both days?')
    expect(m).toContain('Junior Camp · Dec 28 and Dec 30 · 9 AM–noon')
    expect(m).toContain('Alex is told. Both spots will be released. Nothing is charged.')
    expect(m).toContain('>Decline</button>')
    expect(m).toContain('>Back</button>')
  })
})
