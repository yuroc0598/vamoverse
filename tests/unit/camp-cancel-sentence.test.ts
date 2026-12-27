import { describe, expect, it } from 'vitest'
import { campCancelSentence } from '@/lib/camp-cancel-sentence'

describe('camp cancel sentence', () => {
  it('writes the L1 sentence for half', () => {
    expect(campCancelSentence({ fullRefundDaysBefore: 7, lateRefundPct: 50 })).toBe('Free to cancel until 7 days before the first day. After that, the late fee is half the price. Once it has started, it’s the full price.')
  })
  it('writes full and nothing', () => {
    expect(campCancelSentence({ fullRefundDaysBefore: 7, lateRefundPct: 0 })).toBe('Free to cancel until 7 days before the first day. After that, the late fee is the full price. Once it has started, it’s the full price.')
    expect(campCancelSentence({ fullRefundDaysBefore: 7, lateRefundPct: 100 })).toBe('Free to cancel until it starts.')
  })
  it('skips the middle clause with no late window', () => {
    expect(campCancelSentence({ fullRefundDaysBefore: 0, lateRefundPct: 50 })).toBe('Free to cancel until the first day. Once it has started, it’s the full price.')
  })
})
