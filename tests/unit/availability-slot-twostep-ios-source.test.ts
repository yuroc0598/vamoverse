import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/AvailabilityBookScreen.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/AvailabilityBook.swift', 'utf8')
const auth = readFileSync('ios-native/VamoKit/Sources/VamoKit/Auth.swift', 'utf8')

describe('availability slot two-step (#63)', () => {
  it('declares the slotQuote read models matching the server contract', () => {
    expect(models).toContain('public struct SlotQuoteInput: Encodable, Sendable, Equatable')
    expect(models).toContain('public let slotToken: String')
    expect(models).toContain('public struct SlotQuote: Decodable, Sendable, Equatable')
    expect(models).toContain('public let payOptions: [PayOption]')
    expect(models).toContain('public let suggestedMethod: PayMethod?')
    expect(models).toContain('public let credits: Int')
    expect(models).toContain('public let bookable: Bool')
    expect(auth).toContain('.init("availability.slotQuote")')
  })

  it('advances who to a picker pay step and books with the chosen method or credit', () => {
    expect(screen).toContain('private enum Step { case who, pay }')
    expect(screen).toContain('slotQuote = try? await session.api.run(.slotQuote, SlotQuoteInput(slotToken: slot.slotToken))')
    expect(screen).toContain('PayOptionPicker(options: payOptions')
    expect(screen).toContain('PrepaidOptionRow(left: slotQuote?.credits ?? 0')
    expect(screen).toContain('step == .who ? "book.next" : "book.submit"')
    expect(screen).toContain('useCredit: creditPays ? true : nil, method: creditPays ? nil : chosen?.method')
    expect(screen).not.toContain('(invite != nil ? "Invite" : "Book"))')
  })
})
