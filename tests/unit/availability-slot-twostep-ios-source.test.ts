import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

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
    expect(auth).toContain('.init(.quoteOpenTime)')
  })
})
