import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
const move = readFileSync('ios-native/VamoKit/Sources/VamoKit/BookingMove.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')

describe('family reschedule (207/218)', () => {
  it('declares the moveTargets/move command models matching the server contract', () => {
    expect(move).toContain('public struct MoveTimeOption: Decodable, Sendable, Equatable, Identifiable')
    expect(move).toContain('public let dayText: String')
    expect(move).toContain('public let timeText: String')
    expect(move).toContain('public let spotsText: String?')
    expect(move).toContain('public struct MoveTargetsResponse: Decodable, Sendable, Equatable')
    expect(move).toContain('public let allowed: Bool')
    expect(move).toContain('public struct MoveBookingInput: Encodable, Sendable, Equatable')
    expect(move).toContain('public struct MoveBookingResult: Decodable, Sendable, Equatable')
    expect(move).toContain('.init("bookings.moveTargets")')
    expect(move).toContain('.init("bookings.move")')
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

  it('opens a Reschedule sheet with the mock subtitle, option rows and Message action', () => {
    expect(screen).toContain('.navigationTitle("Reschedule")')
    expect(screen).toContain('.accessibilityIdentifier("booking.rescheduleSubtitle")')
    expect(screen).toContain('.accessibilityIdentifier("booking.rescheduleOption")')
    expect(screen).toContain('.accessibilityIdentifier("booking.rescheduleMessage")')
    expect(move).toContain('’s availability')
    expect(move).toContain('has no other availability for this. Message')
  })

  it('confirms with Move to <date>, <time>? and toasts Moved to <date>', () => {
    expect(screen).toContain('Button("Move")')
    expect(screen).toContain('Button("Back", role: .cancel)')
    expect(screen).toContain('BookingReschedule.movedToast(dayText:')
    expect(move).toContain('Move to \\(dayText), \\(timeText)?')
    expect(move).toContain('My payment moves over.')
    expect(move).toContain('is told.')
  })

  it('shows the moved-here banner only for the family mover', () => {
    expect(screen).toContain('.accessibilityIdentifier("booking.movedFrom")')
    expect(screen).toContain('showsFamilyBanner(rescheduledBy:')
    expect(screen).toContain('detail.rescheduledFrom ?? booking.rescheduledFrom')
    expect(move).toContain('Moved here from \\(fromDay).')
    expect(move).toContain('was told.')
  })
})
