import { describe, expect, it } from 'vitest'
import { lateRuleLine } from '@/lib/move-format'
import { cancelQuestionLabel } from '@/app/(public)/b/[id]/cancel-with-quote'
import type { CancelMoney } from '@/lib/moves-api'

const lateBoth = { freeUntil: null, freeBecause: null, paidCents: 0, lateFeeCents: 3750, cardFeeKeptCents: 0, prepaidUsed: false, windowHours: 168, feePercent: null, started: false, remainingBillCents: 11250, back: { totalCents: 11250, lines: [{ way: 'off_bill', method: null, priceCents: 11250, cardFeeCents: 0 }] } } as CancelMoney

describe('late rule line', () => {
  it('names the end of free cancelling for camps', () => {
    expect(lateRuleLine(168, 'camp', '2026-12-14T17:00:00.000Z', 'America/Los_Angeles')).toBe('Free cancelling ended Mon, Dec 14 at 9 AM.')
  })
  it('keeps the hours sentence for lessons', () => {
    expect(lateRuleLine(24, 'private', '2026-12-14T17:00:00.000Z', 'America/Los_Angeles')).toBe('It’s less than 24 hours away.')
  })
  it('names the remaining bill for both', () => {
    expect(cancelQuestionLabel(lateBoth, true, 'camp')).toBe('Cancel · $112.50 left to pay')
  })
  it('keeps the fee sentence for one', () => {
    expect(cancelQuestionLabel(lateBoth, false, 'camp')).toBe('Cancel with a $37.50 late fee')
    const unpaidLesson = { ...lateBoth, back: { totalCents: 0, lines: [{ way: 'nothing', method: null, priceCents: 0, cardFeeCents: 0 }] } } as unknown as Parameters<typeof cancelQuestionLabel>[0]
    expect(cancelQuestionLabel(unpaidLesson, false, 'private')).toBe('Cancel and still pay $37.50')
  })
})
