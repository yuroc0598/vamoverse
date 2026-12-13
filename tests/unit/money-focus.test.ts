import { describe, expect, it } from 'vitest'
import { moneyFocusHref } from '@/lib/money-focus'

describe('moneyFocusHref (web-only focus, server path frozen)', () => {
  it('appends ?focus for exact /money with a booking id', () => {
    expect(moneyFocusHref('/money', 'bkg_1', null)).toBe('/money?focus=bkg_1')
  })
  it('prefers booking over registration', () => {
    expect(moneyFocusHref('/money', 'bkg_1', 'reg_1')).toBe('/money?focus=bkg_1')
  })
  it('falls back to the registration id', () => {
    expect(moneyFocusHref('/money', null, 'reg_1')).toBe('/money?focus=reg_1')
  })
  it('leaves plain /money without ids', () => {
    expect(moneyFocusHref('/money', null, null)).toBe('/money')
  })
  it('passes other paths through untouched', () => {
    expect(moneyFocusHref('/sessions/s_1', 'bkg_1', null)).toBe('/sessions/s_1')
    expect(moneyFocusHref(null, 'bkg_1', null)).toBeNull()
  })
})
