import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
const move = readFileSync('ios-native/VamoKit/Sources/VamoKit/BookingMove.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')

describe('family reschedule (207/218)', () => {
  it('declares the moveTargets/move command models matching the server contract', () => {
    expect(move).toContain('public struct MoveTimeOption: Decodable, Sendable, Equatable, Hashable, Identifiable')
    expect(move).toContain('public let dayText: String')
    expect(move).toContain('public let timeText: String')
    expect(move).toContain('public let spotsText: String?')
    expect(move).toContain('public struct MoveTargetsResponse: Decodable, Sendable, Equatable')
    expect(move).toContain('public let allowed: Bool')
    expect(move).toContain('public struct MoveBookingInput: Encodable, Sendable, Equatable')
    expect(move).toContain('public struct MoveBookingResult: Decodable, Sendable, Equatable')
    expect(move).toContain('.init(.listBookingMoveTargets)')
    expect(move).toContain('.init(.moveBooking)')
  })

  it('tolerantly decodes the family-move banner fields on Booking', () => {
    expect(models).toContain('public let rescheduledFrom: String?')
    expect(models).toContain('public let rescheduledBy: String?')
    expect(move).toContain('public let rescheduledFrom: String?')
    expect(move).toContain('public let rescheduledBy: String?')
  })

  it('hides Reschedule once past the free-cancel deadline unless the coach moved it, plus camps and providers', () => {
    expect(move).toContain('(late == false || movedByCoach == true)')
    expect(move).toContain('movedByCoach: detail.booking.movedByCoach')
    expect(models).toContain('public let movedByCoach: Bool?')
    expect(screen).toContain('BookingReschedule.canOffer(detail: detail)')
    expect(screen).toContain('.accessibilityIdentifier("booking.reschedule")')
    expect(screen).not.toContain('booking.rescheduleAlways')
  })

  it('shows the moved-here banner only for the family mover', () => {
    expect(screen).toContain('.accessibilityIdentifier("booking.movedFrom")')
    expect(screen).toContain('showsFamilyBanner(rescheduledBy:')
    expect(screen).toContain('detail.rescheduledFrom ?? booking.rescheduledFrom')
    expect(move).toContain('Moved here from \\(fromDay).')
    expect(move).toContain('was told.')
  })
})
