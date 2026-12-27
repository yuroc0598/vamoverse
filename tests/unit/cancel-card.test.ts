import { describe, expect, it } from 'vitest'
import { cancelLiveSentence, campPreviewSentence, lateFeeTail } from '@/lib/camp-form-price'

describe('cancelling card', () => {
  it('writes the half tail with the fee', () => {
    expect(lateFeeTail(50, 25500)).toBe('After that, the late fee is half the price: $127.50. The rest comes back.')
  })
  it('writes the full and nothing tails', () => {
    expect(lateFeeTail(0, 25500)).toBe('After that, the late fee is the full price. Nothing comes back.')
    expect(lateFeeTail(100, null)).toBe('Free to cancel until it starts.')
  })
  it('writes the live sentence with camp numbers', () => {
    expect(cancelLiveSentence({ totalCents: 25500, lateRefundPct: 50, isMatch: false }).text).toBe('A family that cancels late owes $127.50 of $255 for each child.')
    expect(cancelLiveSentence({ totalCents: null, lateRefundPct: 50, isMatch: false }).text).toBe('A family that cancels late owes half the price.')
    expect(cancelLiveSentence({ totalCents: 3000, lateRefundPct: 50, isMatch: true }).text).toBe('A family that cancels late owes $15 of $30 for each entry.')
  })
  it('writes the preview from the spec', () => {
    expect(campPreviewSentence({
      days: ['2026-12-28', '2026-12-29', '2026-12-30'], startTime: '09:00', endTime: '12:00', free: false,
      mode: 'full', figureCents: 25500, fullRefundDaysBefore: 7, lateRefundPct: 50,
    })).toBe('3 days · Mon, Dec 28 – Wed, Dec 30 · 9 AM–12 PM · $255 for all 3 days ($85 a day). Free to cancel until 7 days before the first day. After that, the late fee is half the price: $127.50. The rest comes back.')
  })
})
