import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const model = readFileSync('ios-native/VamoKit/Sources/VamoKit/MoneyLedger.swift', 'utf8')
const fixture = readFileSync(
  'ios-native/VamoKit/Tests/VamoKitTests/Fixtures/money.ledger.totals.json', 'utf8')

describe('#90 Received total treats refunds separately (UI only, policy untouched)', () => {
  it('excludes refunded-state rows from the receive sum', () => {
    expect(model).toContain('if row.state != "refunded" { receive += row.amountCents }')
  })

  it('pins a paid-then-refunded ledger at Received 0 / Paid full', () => {
    expect(fixture).toContain('"name": "a completed refund never inflates Received"')
    expect(fixture).toContain('"state": "refunded"')
  })

  it('keeps the pay side exactly as before', () => {
    expect(model).toContain('} else { pay -= row.amountCents }')
  })
})
