import { describe, expect, it } from 'vitest'
import { AGE_RANGE_MAX, AGE_RANGE_MIN, ageRangeLabel, audienceForAgeRange, clampAgeRange } from '@/lib/age-range'

describe('age range', () => {
  it('spans 5 to 18+', () => {
    expect(AGE_RANGE_MIN).toBe(5)
    expect(AGE_RANGE_MAX).toBe(18)
  })

  it('labels the range like the mock', () => {
    expect(ageRangeLabel(null, null)).toBe('All ages')
    expect(ageRangeLabel(5, 18)).toBe('All ages')
    expect(ageRangeLabel(18, 18)).toBe('18+')
    expect(ageRangeLabel(9, 9)).toBe('9')
    expect(ageRangeLabel(6, 18)).toBe('6–18+')
    expect(ageRangeLabel(6, 9)).toBe('6–9')
  })

  it('derives the audience with 18+ meaning no upper bound', () => {
    expect(audienceForAgeRange(null, null, 'adults')).toBe('adults')
    expect(audienceForAgeRange(18, 18, 'all')).toBe('adults')
    expect(audienceForAgeRange(6, 9, 'adults')).toBe('juniors')
    expect(audienceForAgeRange(5, 18, 'adults')).toBe('all')
    expect(audienceForAgeRange(10, 18, 'juniors')).toBe('all')
  })

  it('clamps and orders bounds', () => {
    expect(clampAgeRange(4, 99)).toEqual({ min: 5, max: 18 })
    expect(clampAgeRange(12, 8)).toEqual({ min: 8, max: 12 })
  })
})
