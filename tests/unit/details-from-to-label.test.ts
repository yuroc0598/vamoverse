import { describe, expect, it } from 'vitest'
import { detailsFromToLabel, detailsIsRefund } from '@/lib/payment-details'

describe('payment details From/To (107)', () => {
  it('turns round for every refund, not only completed ones', () => {
    expect(detailsFromToLabel(true, 'due', 30000)).toBe('From')
    expect(detailsFromToLabel(false, 'due', -30000)).toBe('To')
    expect(detailsFromToLabel(true, 'sent', -3500)).toBe('To')
    expect(detailsFromToLabel(false, 'sent', 3500)).toBe('From')
    expect(detailsFromToLabel(true, 'refunded', -3500)).toBe('To')
    expect(detailsFromToLabel(false, 'refunded', 3500)).toBe('From')
    expect(detailsFromToLabel(true, 'paid', 30000)).toBe('From')
    expect(detailsFromToLabel(false, 'paid', -30000)).toBe('To')
  })

  it('spots a refund by completed state or by money against the side', () => {
    expect(detailsIsRefund(true, 'refunded', -3500)).toBe(true)
    expect(detailsIsRefund(false, 'refunded', 3500)).toBe(true)
    expect(detailsIsRefund(true, 'due', -7500)).toBe(true)
    expect(detailsIsRefund(false, 'sent', 3500)).toBe(true)
    expect(detailsIsRefund(true, 'due', 30000)).toBe(false)
    expect(detailsIsRefund(false, 'due', -30000)).toBe(false)
    expect(detailsIsRefund(true, 'paid', 30000)).toBe(false)
    expect(detailsIsRefund(true, 'due', 0)).toBe(false)
  })
})
