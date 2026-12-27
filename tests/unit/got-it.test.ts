import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { gotItFallbackTitle } from '@/lib/got-it-confirm'

const row = readFileSync('src/app/(app)/money/money-ledger-row.tsx', 'utf8')

describe('got it', () => {
  it('runs at once for the family, asks the coach', () => {
    expect(row).toContain("if (refundGotItDirect(action) || row.side === 'pay') void run(action, action.defaultMethod ?? undefined)")
  })
  it('never writes for Refund for', () => {
    expect(gotItFallbackTitle({ amountText: '$35', person: 'Alex', methodLabel: 'Venmo', title: 'Refund for Leo’s private lesson' })).toBe('Received $35 from Alex by Venmo Refund for Leo’s private lesson?')
    expect(gotItFallbackTitle({ amountText: '$90', person: 'Dave', methodLabel: null, title: 'Private lesson · Mia' })).toBe('Received $90 from Dave for Private lesson · Mia?')
  })
})
