import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const sheet = read('PackPaySheet.swift')

describe('Held-registration Pay to confirm quotes via events.quote (205)', () => {
  it('quotes eventCheckout through the signup shape, keeping the legacy card jump as fallback', () => {
    expect(sheet).toContain('if pay.kind == .eventCheckout, let playerId = detail.registration.playerId,')
    expect(sheet).toContain('EventsQuoteInput(eventId: detail.registration.eventId, optionId: detail.registration.optionId, playerIds: [playerId])')
    expect(sheet).toContain('PackPayQuote.mapSignup(title: pay.title, subtitle: pay.subtitle,')
    expect(sheet).toContain('if quote == nil, pay.kind == .bookingCheckout || pay.kind == .eventCheckout {')
  })
})
