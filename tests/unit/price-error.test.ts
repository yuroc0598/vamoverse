import { describe, expect, it } from 'vitest'
import { PRICE_MIN_COPY, moneyCleanText, moneyTextToCents, priceErrorOfCents, priceErrorOfDollars } from '@/components/ui/field'

describe('price floor (41)', () => {
  it('rejects a negative, letters, or an empty non-free price', () => {
    expect(priceErrorOfDollars('-5', false)).toBe(PRICE_MIN_COPY)
    expect(priceErrorOfDollars('abc', false)).toBe(PRICE_MIN_COPY)
    expect(priceErrorOfDollars('12ab', false)).toBe(PRICE_MIN_COPY)
    expect(priceErrorOfDollars('', false)).toBe(PRICE_MIN_COPY)
    expect(priceErrorOfDollars('   ', false)).toBe(PRICE_MIN_COPY)
  })

  it('accepts valid prices and an empty free one', () => {
    expect(priceErrorOfDollars('45', false)).toBeNull()
    expect(priceErrorOfDollars('0', false)).toBeNull()
    expect(priceErrorOfDollars('5.5', false)).toBeNull()
    expect(priceErrorOfDollars(' 5 ', false)).toBeNull()
    expect(priceErrorOfDollars('', true)).toBeNull()
  })

  it('rejects a missing or negative cents price unless free', () => {
    expect(priceErrorOfCents(null, false)).toBe(PRICE_MIN_COPY)
    expect(priceErrorOfCents(-500, false)).toBe(PRICE_MIN_COPY)
    expect(priceErrorOfCents(4500, false)).toBeNull()
    expect(priceErrorOfCents(0, false)).toBeNull()
    expect(priceErrorOfCents(null, true)).toBeNull()
  })

  it('keeps the minus and letters visible but parses only clean numbers', () => {
    expect(moneyCleanText('-5')).toBe('-5')
    expect(moneyCleanText('12ab')).toBe('12ab')
    expect(moneyCleanText('$1,000')).toBe('1000')
    expect(moneyTextToCents('-5')).toBeNull()
    expect(moneyTextToCents('12ab')).toBeNull()
    expect(moneyTextToCents('')).toBeNull()
    expect(moneyTextToCents('1000')).toBe(100000)
    expect(moneyTextToCents('5.5')).toBe(550)
  })
})
