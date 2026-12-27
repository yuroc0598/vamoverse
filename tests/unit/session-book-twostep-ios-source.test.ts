import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/SessionScreen.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')
const panel = screen.slice(screen.indexOf('private struct BookPanel'), screen.indexOf('private struct PrepaidOptionRow'))

describe('56 two-step booking (Next, payment method, Book)', () => {
  it('reads the suggested method off sessions.view with an additive model field', () => {
    expect(models).toContain('public let suggestedMethod: String?')
    expect(panel).toContain('private var suggestedDefault: PayMethod? { page.suggestedMethod.flatMap')
    expect(panel).toContain('payOptions.contains { $0.method == m }')
    expect(panel).toContain('private func applySuggested() { if method == nil { method = suggestedDefault } }')
  })

  it('splits who and pay into two steps with Next and Back', () => {
    expect(panel).toContain('private enum Step { case who, pay }')
    expect(panel).toContain('@State private var step = Step.who')
    expect(panel).toContain('private var whoSection: some View')
    expect(panel).toContain('private var paySection: some View')
    expect(panel).toContain('.accessibilityIdentifier("book.next")')
    expect(panel).toContain('.accessibilityIdentifier("book.back")')
    expect(panel).toContain('Button { step = .who }')
    expect(panel).toContain('private func next() {')
    expect(panel).toContain('if full { book(); return }')
    expect(panel).toContain('applySuggested()')
    expect(panel).toContain('step = .pay')
  })

  it('keeps the payment contract: prepaid boolean without a method, method from payOptions, forced choice without a suggestion', () => {
    expect(panel).toContain('PrepaidOptionRow(left: page.credits, selected: creditPays) { prepaid = true }')
    expect(panel).toContain('PayOptionPicker(options: payOptions, selection:')
    expect(panel).toContain('method: creditPays ? nil : chosen?.method')
    expect(panel).toContain('useCredit: creditPays,')
    expect(panel).toContain('private var needsChoice: Bool { !creditPays && payOptions.count > 1 && chosen == nil }')
    expect(panel).toContain('.accessibilityIdentifier("book.submit")')
    expect(panel).toContain('QuoteLines(quote: quote)')
  })

  it('tells prepaid payers the cancel rule under the prepaid total', () => {
    expect(panel).toContain('Text(prepaidCancelSentence)')
    expect(panel).toContain('PrepaidLesson.lateSentence(windowHours: window)')
    expect(panel).toContain('PrepaidLesson.cancelSentence(windowHours: window)')
    expect(panel).toContain('.accessibilityIdentifier("book.pay.prepaidCancel")')
  })
})
