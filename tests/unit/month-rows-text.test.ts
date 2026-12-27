import { describe, expect, it } from 'vitest'
import { monthRowsText } from '@/lib/format'

describe('month rows line (200)', () => {
  it('counts rows and says refunds are included', () => {
    expect(monthRowsText(125)).toBe('125 rows · refunds included')
    expect(monthRowsText(1)).toBe('1 row · refunds included')
    expect(monthRowsText(0)).toBe('0 rows · refunds included')
  })
})
