import { describe, expect, it } from 'vitest'
import { checkoutNoticeOf, returnStateOf, returnTarget } from '@/app/pay/return/return-state'

describe('payment return (199)', () => {
  it('tells paid, cancelled and still-checking apart', () => {
    expect(returnStateOf('paid')).toBe('paid')
    expect(returnStateOf('card_saved')).toBe('paid')
    expect(returnStateOf('cancelled')).toBe('cancelled')
    expect(returnStateOf(undefined)).toBe('checking')
    expect(returnStateOf('pending')).toBe('checking')
  })

  it('sends paid straight on and marks the rest on the address', () => {
    expect(returnTarget('/b/bk_1?paid=1', 'paid')).toBe('/b/bk_1?paid=1')
    expect(returnTarget('/b/bk_1', 'cancelled')).toBe('/b/bk_1?checkout=cancelled')
    expect(returnTarget('/b/bk_1', 'checking')).toBe('/b/bk_1?checkout=checking')
    expect(returnTarget('/s/ses_1?players=a', 'checking')).toBe('/s/ses_1?players=a&checkout=checking')
  })

  it('reads the banner back, old cancelled param included', () => {
    expect(checkoutNoticeOf({ checkout: 'checking' })).toBe('checking')
    expect(checkoutNoticeOf({ checkout: 'cancelled' })).toBe('cancelled')
    expect(checkoutNoticeOf({ cancelled: '1' })).toBe('cancelled')
    expect(checkoutNoticeOf({})).toBeNull()
  })
})
