import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync(new URL('../../ios-native/Vamoverse/InboxScreens.swift', import.meta.url), 'utf8')

describe('cancel names the booking player (invitee kid), fetched at tap time', () => {
  it('cancel pill fetches the booking before confirming', () => {
    expect(inbox).toContain('Button { Task { await prepareCancel(bookingId: bookingId) } }')
    expect(inbox).toContain('let detail: BookingDetail? = try? await session.api.run(.getBooking, BookingInput(bookingId: bookingId))')
  })

  it('confirm copy prefers the booking player first name', () => {
    expect(inbox).toContain('let full = detail?.booking.playerName ?? ""')
    expect(inbox).toContain('if let name = cancelName, !name.isEmpty { return name }')
    expect(inbox).toContain('return cancelFirstName')
  })
})
