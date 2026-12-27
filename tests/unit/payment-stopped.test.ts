import { describe, expect, it } from 'vitest'
import { detailStopped, type PaymentStopped } from '@/lib/payment-stopped'

const stopped: PaymentStopped = {
  at: '2026-12-21T09:01:00-08:00',
  reason: 'deadline_changed',
  lines: ['Free cancelling ended Mon, Dec 21 at 9 AM.', 'Nothing was booked or charged.'],
  oldTotalCents: 15000,
  newTotalCents: 18000,
}

describe('detailStopped', () => {
  it('reads the sign-up level field first', () => {
    expect(detailStopped({ paymentStopped: stopped, order: { paymentStopped: null } })).toEqual(stopped)
  })
  it('falls back to the order level field', () => {
    expect(detailStopped({ order: { paymentStopped: stopped } })).toEqual(stopped)
  })
  it('returns null when nothing stopped', () => {
    expect(detailStopped({ order: null })).toBeNull()
    expect(detailStopped({})).toBeNull()
  })
})
