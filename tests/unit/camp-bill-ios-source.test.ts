import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const sheet = readFileSync('ios-native/Vamoverse/PackPaySheet.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/CampWholeCancel.swift', 'utf8')

describe('camp bill cancel box', () => {
  it('builds the same box for the later bill with the picked way', () => {
    expect(sheet).toContain('CampSignupTerms.billBox(terms: bill.data, method: method, freeUntil: bill.freeUntil)')
    expect(sheet).toContain('CampSignupTerms.billKidLines(players: bill.players')
    expect(sheet).toContain('CampSignupTerms.billPriceExcludingFees(parts: detail.parts')
    expect(sheet).toContain('.accessibilityIdentifier("packs.pay.billTerms")')
    expect(sheet).toContain('campBillTerms(detail:')
  })

  it('falls back to the server sentence without a box', () => {
    expect(sheet).toContain('if let terms = quote.terms, !terms.isEmpty, billLines == nil')
  })

  it('takes freeUntil from the server and drops the unpaid tail', () => {
    expect(kit).toContain('public static func billBox(terms: CampSignupTermsData, method: String, freeUntil: Date?')
    expect(kit).toContain('guard let freeUntil, !terms.children.isEmpty')
  })

  it('bills the open amount, never the order total', () => {
    expect(sheet).toContain('billTerms = campBillTerms(detail: detail, billCents: detail.balanceDueCents)')
    expect(sheet).toContain('let paying = detail.payFor?.players(detail.cancelQuote) ?? detail.cancelQuote?.players ?? []')
    expect(sheet).toContain('paidCents: paying.reduce(0) { $0 + $1.money.paidCents }')
    expect(sheet).not.toContain('order.totalCents')
  })
})
