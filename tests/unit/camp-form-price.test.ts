import { describe, expect, it } from 'vitest'
import { campPreviewSentence, convertCampFigure, formTimePart } from '@/lib/camp-form-price'

describe('camp form price (44, 146)', () => {
  it('keeps the total when the pricing mode switches', () => {
    expect(convertCampFigure('per_day', 8500, 3)).toBe(25500)
    expect(convertCampFigure('full', 25500, 3)).toBe(8500)
    expect(convertCampFigure('full', 25000, 3)).toBe(8333)
  })

  it('writes times without :00', () => {
    expect(formTimePart('09:00')).toBe('9 AM')
    expect(formTimePart('12:00')).toBe('12 PM')
    expect(formTimePart('09:30')).toBe('9:30 AM')
  })

  it('previews what families will see', () => {
    const base = { days: ['2026-12-02', '2026-12-03', '2026-12-04'], startTime: '09:00', endTime: '12:00', free: false, fullRefundDaysBefore: 7, lateRefundPct: 50 }
    expect(campPreviewSentence({ ...base, mode: 'full', figureCents: 25500 })).toBe(
      '3 days · Wed, Dec 2 – Fri, Dec 4 · 9 AM–12 PM · $255 for all 3 days ($85 a day). Free to cancel until 7 days before the first day. After that, the late fee is half the price: $127.50. The rest comes back.')
    expect(campPreviewSentence({ ...base, mode: 'per_day', figureCents: 8500 })).toBe(
      '3 days · Wed, Dec 2 – Fri, Dec 4 · 9 AM–12 PM · $255 for all 3 days ($85 a day). Free to cancel until 7 days before the first day. After that, the late fee is half the price: $127.50. The rest comes back.')
  })

  it('leaves the price out until it is entered, with no refund rule yet', () => {
    const base = { days: ['2026-12-02', '2026-12-03', '2026-12-04'], startTime: '09:00', endTime: '12:00', free: false, mode: 'full' as const, figureCents: null, fullRefundDaysBefore: 3 }
    expect(campPreviewSentence({ ...base, lateRefundPct: 75 })).toBe(
      '3 days · Wed, Dec 2 – Fri, Dec 4 · 9 AM–12 PM.')
    expect(campPreviewSentence({ ...base, lateRefundPct: 0 })).toBe(
      '3 days · Wed, Dec 2 – Fri, Dec 4 · 9 AM–12 PM.')
    expect(campPreviewSentence({ ...base, lateRefundPct: 100 })).toBe(
      '3 days · Wed, Dec 2 – Fri, Dec 4 · 9 AM–12 PM.')
    expect(campPreviewSentence({ ...base, free: true, lateRefundPct: 50 })).toBe(
      '3 days · Wed, Dec 2 – Fri, Dec 4 · 9 AM–12 PM · Free.')
  })

  it('starts from the lowest group price when groups have their own prices', () => {
    const base = { days: ['2026-12-02', '2026-12-03', '2026-12-04'], startTime: '09:00', endTime: '12:00', free: false, mode: 'groups' as const, fullRefundDaysBefore: 7, lateRefundPct: 50 }
    expect(campPreviewSentence({ ...base, figureCents: 8500 })).toBe(
      '3 days · Wed, Dec 2 – Fri, Dec 4 · 9 AM–12 PM · from $85. Free to cancel until 7 days before the first day. After that, the late fee is half the price. The rest comes back.')
    expect(campPreviewSentence({ ...base, figureCents: null })).toBe(
      '3 days · Wed, Dec 2 – Fri, Dec 4 · 9 AM–12 PM.')
  })
})
