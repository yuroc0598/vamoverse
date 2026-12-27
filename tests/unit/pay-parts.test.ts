import { describe, expect, it } from 'vitest'
import { billParts, payDayLine } from '@/lib/pay-parts'

describe('pay parts', () => {
  it('writes the per-day line from the server parts', () => {
    expect(payDayLine([
      { child: 'Leo Kim', day: 'Mon, Dec 21', dayId: 'evd_1', amountCents: 7500, lateFeeCents: 0 },
      { child: 'Leo Kim', day: 'Wed, Dec 23', dayId: 'evd_2', amountCents: 0, lateFeeCents: 3750 },
      { child: 'Noah Kim', day: 'Mon, Dec 21', dayId: 'evd_1', amountCents: 7500, lateFeeCents: 0 },
      { child: 'Noah Kim', day: 'Wed, Dec 23', dayId: 'evd_2', amountCents: 0, lateFeeCents: 3750 },
    ], 7500, 'Alex')).toBe('Alex · Dec 21 and Dec 23 · 2 children × $75 a day')
    expect(payDayLine([
      { child: 'Leo Kim', day: 'Mon, Dec 21', dayId: 'evd_1', amountCents: 7500, lateFeeCents: 0 },
    ], 7500, 'Alex')).toBe('Alex · Dec 21 · 1 child × $75 a day')
    expect(payDayLine(null, 7500, 'Alex')).toBeNull()
    expect(payDayLine([], 7500, 'Alex')).toBeNull()
    expect(payDayLine([{ child: 'Leo Kim', day: 'Mon, Dec 21', dayId: 'evd_1', amountCents: 7500, lateFeeCents: 0 }], null, 'Alex')).toBeNull()
  })
  it('writes one fee line per part', () => {
    expect(billParts([
      { child: 'Noah', day: 'Dec 21', dayId: 'd1', amountCents: 0, lateFeeCents: 3750 },
      { child: 'Leo', day: 'Dec 21', dayId: 'd1', amountCents: 0, lateFeeCents: 3750 },
    ])).toEqual({
      parts: [
        { label: 'Noah · Dec 21 · late fee', amountText: '$37.50' },
        { label: 'Leo · Dec 21 · late fee', amountText: '$37.50' },
      ],
      feeOnly: true,
    })
  })
  it('mixes day and fee lines', () => {
    const mixed = billParts([
      { child: 'Noah', day: 'Dec 21', dayId: 'd1', amountCents: 7500, lateFeeCents: 0 },
      { child: 'Noah', day: 'Dec 23', dayId: 'd2', amountCents: 0, lateFeeCents: 3750 },
    ])
    expect(mixed.parts).toEqual([
      { label: 'Noah · Dec 21', amountText: '$75' },
      { label: 'Noah · Dec 23 · late fee', amountText: '$37.50' },
    ])
    expect(mixed.feeOnly).toBe(false)
  })
  it('names the time when two sessions share one day', () => {
    const days = [
      { id: 'd1', startsAt: '2026-12-23T17:00:00.000Z' },
      { id: 'd2', startsAt: '2026-12-23T23:00:00.000Z' },
    ]
    expect(billParts([
      { child: 'Noah Kim', day: 'Wed, Dec 23', dayId: 'd1', amountCents: 15000, lateFeeCents: 0 },
      { child: 'Noah Kim', day: 'Wed, Dec 23', dayId: 'd2', amountCents: 15000, lateFeeCents: 0 },
    ], days, 'America/Los_Angeles').parts).toEqual([
      { label: 'Noah Kim · Wed, Dec 23 · 9 AM', amountText: '$150' },
      { label: 'Noah Kim · Wed, Dec 23 · 3 PM', amountText: '$150' },
    ])
    expect(billParts([
      { child: 'Noah Kim', day: 'Wed, Dec 23', dayId: 'd1', amountCents: 7500, lateFeeCents: 0 },
      { child: 'Leo Kim', day: 'Wed, Dec 23', dayId: 'd1', amountCents: 7500, lateFeeCents: 0 },
    ], days, 'America/Los_Angeles').parts).toEqual([
      { label: 'Noah Kim · Wed, Dec 23', amountText: '$75' },
      { label: 'Leo Kim · Wed, Dec 23', amountText: '$75' },
    ])
  })
})

describe('pay day order', () => {
  it('lists days by date, not by child', () => {
    expect(payDayLine([
      { child: 'Noah Kim', day: 'Wed, Dec 23', dayId: 'evd_2', amountCents: 7500, lateFeeCents: 0 },
      { child: 'Leo Kim', day: 'Mon, Dec 21', dayId: 'evd_1', amountCents: 7500, lateFeeCents: 0 },
      { child: 'Leo Kim', day: 'Wed, Dec 23', dayId: 'evd_2', amountCents: 7500, lateFeeCents: 0 },
    ], 7500, 'Alex')).toBe('Alex · Dec 21 and Dec 23 · 2 children × $75 a day')
    expect(payDayLine([
      { child: 'Noah Kim', day: 'Sat, Jan 2', dayId: 'evd_9', amountCents: 7500, lateFeeCents: 0 },
      { child: 'Noah Kim', day: 'Wed, Dec 30', dayId: 'evd_8', amountCents: 7500, lateFeeCents: 0 },
    ], 7500, 'Alex')).toBe('Alex · Dec 30 and Jan 2 · 1 child × $75 a day')
  })
})
