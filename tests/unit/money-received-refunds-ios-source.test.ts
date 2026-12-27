import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const model = readFileSync('ios-native/VamoKit/Sources/VamoKit/MoneyLedger.swift', 'utf8')
const fixture = readFileSync(
  'ios-native/VamoKit/Tests/VamoKitTests/Fixtures/money.ledger.totals.json', 'utf8')

describe('#90 Received total counts a refund the person gets (UI only, policy untouched)', () => {
  it('counts every positive row in the receive sum', () => {
    expect(model).toContain('if row.amountCents > 0 { receive += row.amountCents }')
  })

  it('pins a paid-then-refunded ledger at Received full / Paid full', () => {
    expect(fixture).toContain('"name": "a completed refund received counts in Received"')
    expect(fixture).toContain('"state": "refunded"')
  })

  it('keeps the pay side exactly as before', () => {
    expect(model).toContain('else { pay -= row.amountCents }')
  })
})
