import { describe, expect, it } from 'vitest'
import { eventOptionPrice } from '@/lib/events-format'

describe('family event option price (300)', () => {
  it('hides the price on a cancelled event', () => {
    expect(eventOptionPrice(['card'], '$30', 'singles', 'cancelled')).toBeNull()
  })

  it('keeps today’s words otherwise', () => {
    expect(eventOptionPrice([], '$30', 'singles', 'open')).toBe('Free')
    expect(eventOptionPrice(['card'], '$30', 'singles', 'open')).toBe('$30')
    expect(eventOptionPrice(['card'], '$30', 'doubles', 'open')).toBe('$30 per player')
  })
})
