import { describe, expect, test } from 'vitest'
import { flatCampPriceSuffix } from '@/lib/event-page'

describe('flatCampPriceSuffix', () => {
  test('nothing cancelled stays exactly as today', () => {
    expect(flatCampPriceSuffix(3, 3)).toBe(' for all 3 days')
  })
  test('one cancelled day names the days left', () => {
    expect(flatCampPriceSuffix(2, 3)).toBe(' for the 2 days left')
  })
  test('one day left reads the day left', () => {
    expect(flatCampPriceSuffix(1, 3)).toBe(' for the day left')
  })
  test('nothing left leaves the price bare', () => {
    expect(flatCampPriceSuffix(0, 3)).toBe('')
  })
  test('a single day leaves the price bare', () => {
    expect(flatCampPriceSuffix(1, 1)).toBe('')
  })
  test('two sessions on one day say sessions', () => {
    expect(flatCampPriceSuffix(2, 2, true)).toBe(' for the 2 sessions')
  })
})
