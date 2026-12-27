import { describe, expect, it } from 'vitest'
import { CANCEL_RULES_COPY, MONEY_LINE_LABELS, PRICES_COPY, countText } from '@/lib/format'

describe('countText: one count phrase, singular for 1', () => {
  it('picks the singular form for 1 and keeps legacy strings whole', () => {
    expect(countText('{n} lesson|{n} lessons', 1)).toBe('1 lesson')
    expect(countText('{n} lesson|{n} lessons', 10)).toBe('10 lessons')
    expect(countText('{n} lessons', 1)).toBe('1 lessons')
  })

  it('counts the coach pack, rules and month lines right', () => {
    expect(countText(PRICES_COPY.totalPrice, 1)).toBe('Total price for 1 lesson')
    expect(countText(PRICES_COPY.totalPrice, 8)).toBe('Total price for 8 lessons')
    expect(countText(CANCEL_RULES_COPY.hours, 1)).toBe('1 hour')
    expect(countText(CANCEL_RULES_COPY.hours, 24)).toBe('24 hours')
    expect(countText(MONEY_LINE_LABELS.sessionsTaught, 1)).toBe('1 lesson taught')
    expect(countText(MONEY_LINE_LABELS.sessionsTaught, 18)).toBe('18 lessons taught')
  })
})
