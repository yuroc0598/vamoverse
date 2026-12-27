import { describe, expect, it } from 'vitest'
import { eventYear } from '@/lib/events-format'

describe('tournament year (240)', () => {
  it('reads the year off the start date, and nothing without one', () => {
    expect(eventYear('2026-12-12')).toBe(2026)
    expect(eventYear(null)).toBeNull()
    expect(eventYear('')).toBeNull()
  })
})
