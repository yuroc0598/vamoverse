import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const detail = readFileSync('ios-native/VamoKit/Sources/VamoKit/MoneyPaymentDetail.swift', 'utf8')

describe('order day rows skip fee-only days', () => {
  it('aggregates only days without a late fee', () => {
    expect(detail).toContain('let dated = mine.filter { $0.lateFeeCents == 0')
  })
})
