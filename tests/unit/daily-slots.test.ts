import { describe, expect, it } from 'vitest'
import { compactRange, dailySlots } from '@/server/modules/calendar/coach'

describe('the daily window of a repeated paid-hitting offering', () => {
  it('counts back-to-back slots from the start, one duration each, exactly as the generator places them', () => {
    expect(dailySlots('07:00', 60, 2)).toBe(2)
    expect(compactRange('07:00', 60 * dailySlots('07:00', 60, 2))).toBe('7–9 AM')
    expect(compactRange('16:00', 60 * dailySlots('16:00', 60, 3))).toBe('4–7 PM')
  })

  it('never counts a slot that would start after midnight, as the generator drops them', () => {
    expect(dailySlots('23:00', 60, 3)).toBe(1)
    expect(dailySlots('22:30', 60, 4)).toBe(2)
    expect(compactRange('23:00', 60 * dailySlots('23:00', 60, 3))).toBe('11 PM–12 AM')
    expect(dailySlots('07:00', 60, 1)).toBe(1)
  })
})
