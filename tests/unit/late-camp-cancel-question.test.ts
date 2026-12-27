import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

import { CancelMoneyView, cancelQuestionLabel } from '@/app/(public)/b/[id]/cancel-with-quote'
import type { CancelMoney } from '@/lib/moves-api'

const unpaid = {
  freeUntil: '2026-12-16T17:00:00.000Z', freeBecause: null, started: false, windowHours: 168, feePercent: 50, prepaidUsed: false,
  owedCents: 15000, paidCents: 0, chargedCents: 0, reportedCents: null, lateFeeCents: 7500, cardFeeKeptCents: 0, remainingBillCents: 22500,
  back: { totalCents: 7500, lines: [{ way: 'off_bill', method: null, priceCents: 7500, cardFeeCents: 0, lessons: 0 }] },
} as unknown as CancelMoney

const lines = (money: CancelMoney) => renderToStaticMarkup(createElement(CancelMoneyView, { money, coachFirst: 'Alex', timeZone: 'America/Los_Angeles', kind: 'camp', forDay: 'Dec 23' }))
  .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('a late camp day with a bill that is not paid yet', () => {
  it('names the day, the fee, what comes off and what is left', () => {
    expect(lines(unpaid)).toBe('Free cancelling ended Wed, Dec 16 at 9 AM. Alex keeps half of this day’s price. For Dec 23 $150 Late fee $75 Comes off your bill $75 Remaining camp bill $225 before card fee')
    expect(cancelQuestionLabel(unpaid, false, 'camp')).toBe('Cancel with a $75 late fee')
  })
  it('names the fee on the last day as well', () => {
    const last = { ...unpaid, remainingBillCents: 7500 } as CancelMoney
    expect(lines(last)).toContain('For Dec 23 $150 Late fee $75 Comes off your bill $75 Remaining camp bill $75')
  })
  it('is free until it starts when the coach moved the day', () => {
    const moved = { ...unpaid, freeBecause: 'coach_moved', lateFeeCents: 0, back: { totalCents: 15000, lines: [{ way: 'off_bill', method: null, priceCents: 7500, cardFeeCents: 0 }, { way: 'off_bill', method: null, priceCents: 7500, cardFeeCents: 0 }] } } as unknown as CancelMoney
    expect(lines(moved)).toBe('Alex moved this, so cancelling is free until it starts. $75 + $75 comes off your bill. $225 is left to pay.')
  })
  it('shows the charged total of a paid lesson, or what was paid when an older server leaves it out', () => {
    const paid = { ...unpaid, paidCents: 9000, chargedCents: 9300, lateFeeCents: 4500, cardFeeKeptCents: 300, remainingBillCents: null, back: { totalCents: 4500, lines: [{ way: 'card', method: null, priceCents: 4500, cardFeeCents: 0 }] } } as unknown as CancelMoney
    expect(lines(paid)).toContain('Paid for Dec 23 $93 Late fee $45')
    expect(lines({ ...paid, chargedCents: null } as CancelMoney)).toContain('Paid for Dec 23 $90 Late fee $45')
  })
  it('keeps the paid card question as it was', () => {
    const paid = { ...unpaid, paidCents: 15463, chargedCents: 15463, cardFeeKeptCents: 463, remainingBillCents: null, back: { totalCents: 7500, lines: [{ way: 'card', method: null, priceCents: 7500, cardFeeCents: 0 }] } } as unknown as CancelMoney
    expect(lines(paid)).toContain('Paid for Dec 23 $154.63 Late fee $75 Card fee $4.63 · not given back Back to your card $75')
  })
})

describe('a late lesson that is not paid yet', () => {
  const lesson = {
    ...unpaid, freeUntil: '2026-11-30T02:00:00.000Z', windowHours: 24, owedCents: 9000, lateFeeCents: 4500, remainingBillCents: null,
    back: { totalCents: 4500, lines: [{ way: 'off_bill', method: null, priceCents: 4500, cardFeeCents: 0, lessons: 0 }] },
  } as unknown as CancelMoney
  const words = (kind: string, money = lesson) => renderToStaticMarkup(createElement(CancelMoneyView, { money, coachFirst: 'Alex', timeZone: 'America/Los_Angeles', kind }))
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  it('says only how late it is and what is still owed, never what a camp says', () => {
    for (const kind of ['private', 'group', 'semi_private', 'hitting']) {
      expect(words(kind)).toBe('It’s less than 24 hours away. Late fee $45')
      expect(cancelQuestionLabel(lesson, false, kind)).toBe('Cancel and still pay $45')
    }
  })
  it('says the same for two children in one lesson', () => {
    const both = { ...lesson, owedCents: 18000, lateFeeCents: 9000, back: { totalCents: 9000, lines: [...lesson.back.lines, ...lesson.back.lines] } } as CancelMoney
    expect(words('group', both)).toBe('It’s less than 24 hours away. Late fee $90')
    expect(cancelQuestionLabel(both, true, 'group')).toBe('Cancel and still pay $90')
  })
})
