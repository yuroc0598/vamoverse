import { describe, expect, it } from 'vitest'
import { lastMonthKey } from '@/app/(app)/money/money-ledger-screen'

describe('month by month (200)', () => {
  it('opens the last month', () => {
    expect(lastMonthKey(new Date(2026, 11, 24))).toBe('2026-11')
    expect(lastMonthKey(new Date(2027, 0, 1))).toBe('2026-12')
  })
})
