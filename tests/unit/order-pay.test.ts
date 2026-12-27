import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const row = readFileSync('src/app/(app)/money/money-ledger-row.tsx', 'utf8')

describe('order pay', () => {
  it('opens the sheet for order rows through their destination', () => {
    expect(row).toContain('const match = /^\\/(r|b)\\/([^/?]+)/.exec(row.destination?.path ??')
    expect(row).toContain("kind = match[1] === 'r' ? 'registration' : 'booking'")
  })
})
