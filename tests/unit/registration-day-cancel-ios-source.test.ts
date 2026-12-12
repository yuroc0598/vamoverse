import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const signup = readFileSync('ios-native/Vamoverse/EventSignup.swift', 'utf8')
const events = readFileSync('ios-native/VamoKit/Sources/VamoKit/Events.swift', 'utf8')
const copy = readFileSync('ios-native/VamoKit/Sources/VamoKit/SessionCancelCopy.swift', 'utf8')

describe('iOS per-day camp cancel from the registration Days section', () => {
  it('wires preview then cancel through the day commands with the owner and scheduled gates', () => {
    expect(events).toContain('public static var eventsCancelSignupDayPreview: Self { .init("events.cancelSignupDayPreview") }')
    expect(events).toContain('public static var eventsCancelSignupDay: Self { .init("events.cancelSignupDay") }')
    expect(events).toContain('public let dayLabel: String')
    expect(events).toContain('public let wholeCancelled: Bool')
    expect(signup).toContain('d.access == "owner" && ["held", "confirmed", "offered"].contains(d.registration.status) && day.status == "scheduled" && day.canCancel')
    expect(signup).toContain('.eventsCancelSignupDayPreview, SignupDayCancelInput(registrationId: registrationId, dayId: day.id, token: token)')
    expect(signup).toContain('.eventsCancelSignupDay, SignupDayCancelInput(registrationId: registrationId, dayId: preview.dayId, token: token)')
    expect(signup).toContain('toasts.success(SessionCancelCopy.campDayCancelToast(hostName: hostName))')
  })

  it('renders the mock dialog copy with the shared builder and Cancel day / Back', () => {
    expect(copy).toContain('if kind == "camp" { return "camp day" }')
    expect(copy).toContain('if kind == "camp" { return "Cancel day" }')
    expect(copy).toContain('public static func campDayMessage(rule: String, refundLine: String) -> String {')
    expect(copy).toContain('public static func campDayCancelToast(hostName: String) -> String {')
    expect(signup).toContain('Text(SessionCancelCopy.playerTitle(kind: "camp")).font(.headline)')
    expect(signup).toContain('Text(SessionCancelCopy.campDayMessage(rule: preview.rule, refundLine: preview.refundLine))')
    expect(signup).toContain('Text(SessionCancelCopy.playerConfirm(kind: "camp")).frame(maxWidth: .infinity)')
    expect(signup).toContain('.accessibilityIdentifier("registration.dayCancelConfirm")')
    expect(signup).toContain('.accessibilityIdentifier("registration.dayCancelBack")')
    expect(signup).toContain('.accessibilityIdentifier("registration.dayCancel.\\(day.id)")')
  })
})
