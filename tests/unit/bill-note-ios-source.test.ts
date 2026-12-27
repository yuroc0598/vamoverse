import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

describe('bill cancel note on the iPhone (205)', () => {
  it('the balance sheet reads the lesson note for the chosen way', () => {
    const sheet = readFileSync('ios-native/Vamoverse/PackPaySheet.swift', 'utf8')
    const start = sheet.indexOf('private var balanceNote: String? {')
    const body = sheet.slice(start, sheet.indexOf('\n    private func load(', start))
    expect(body).toContain('pay.orderId == nil')
    expect(body).toContain('pay.kind == .bookingBalance || pay.kind == .bookingCheckout')
    expect(body).toContain('BalancePayNote.note(status: detail.booking.status, rule: detail.cancelTerms?.rule, quote: detail.cancelQuote, payFor: detail.payFor,')
    expect(body).toContain('method: chosen.method, coach: quote.payeeFirst)')
    expect(sheet).toContain('.accessibilityIdentifier("packs.pay.billNote")')
    expect(sheet.match(/balanceDetail = detail\n/g)).toHaveLength(1)
    expect(sheet.match(/case \.eventBalance, \.eventCheckout:\n\s+balanceDetail = nil\n/g)).toHaveLength(1)
  })
})
