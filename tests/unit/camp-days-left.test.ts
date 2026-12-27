import { describe, expect, test } from 'vitest'
import { daysLeftLine } from '@/app/(app)/r/[id]/camp-day-cancel'

describe('daysLeftLine', () => {
  test('one day left', () => {
    expect(daysLeftLine(1)).toBe("The day that's left")
  })
  test('two and more days left', () => {
    expect(daysLeftLine(2)).toBe('The 2 days that are left')
    expect(daysLeftLine(3)).toBe('The 3 days that are left')
  })
})
