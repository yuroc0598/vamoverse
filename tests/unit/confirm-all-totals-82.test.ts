import { describe, expect, it } from 'vitest'
import { processingFeeCents } from '@/lib/fees'
import { confirmAllTotals } from '@/server/modules/bookings/invite-texts'

describe('confirmAllTotals (Total for N lessons)', () => {
  it('treats the card fee per session under the preferred method', () => {
    const fee = processingFeeCents(6000)
    expect(fee).toBeGreaterThan(0)
    expect(confirmAllTotals([6000, 6000], 'card')).toEqual({
      subtotalCents: 12000, feeCents: 2 * fee, totalCents: 12000 + 2 * fee, even: true, unitCents: 6000 + fee,
    })
  })

  it('carries no fee for non-card methods', () => {
    expect(confirmAllTotals([6000, 6000], 'venmo')).toEqual({
      subtotalCents: 12000, feeCents: 0, totalCents: 12000, even: true, unitCents: 6000,
    })
    expect(confirmAllTotals([6000, 6000], null)).toMatchObject({ feeCents: 0, totalCents: 12000 })
  })

  it('leaves unitCents null for uneven series (never an average)', () => {
    const out = confirmAllTotals([6000, 4500], 'card')
    expect(out).toMatchObject({ subtotalCents: 10500, even: false, unitCents: null })
    expect(out.totalCents).toBe(10500 + out.feeCents)
  })
})
