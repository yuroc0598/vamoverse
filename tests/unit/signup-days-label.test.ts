import { describe, expect, test } from 'vitest'
import { signupDaysLabel } from '@/app/(app)/events/[id]/signups'

describe('signupDaysLabel', () => {
  test('a child off some days names its own single day', () => {
    expect(signupDaysLabel(['Dec 23'], 3, 'All 3 days')).toBe('Dec 23')
  })
  test('two own days join with and', () => {
    expect(signupDaysLabel(['Dec 21', 'Dec 23'], 3, 'All 3 days')).toBe('Dec 21 and Dec 23')
  })
  test('all option days keep the option name', () => {
    expect(signupDaysLabel(['Dec 21', 'Dec 22', 'Dec 23'], 3, 'All 3 days')).toBe('All 3 days')
  })
  test('missing labels or totals keep the option name', () => {
    expect(signupDaysLabel(undefined, 3, 'All 3 days')).toBe('All 3 days')
    expect(signupDaysLabel([], 3, 'All 3 days')).toBe('All 3 days')
    expect(signupDaysLabel(['Dec 23'], undefined, 'All 3 days')).toBe('All 3 days')
  })
})
