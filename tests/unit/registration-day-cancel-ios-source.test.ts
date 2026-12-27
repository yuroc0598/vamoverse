import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const signup = readFileSync('ios-native/Vamoverse/EventSignup.swift', 'utf8')
const events = readFileSync('ios-native/VamoKit/Sources/VamoKit/Events.swift', 'utf8')
const copy = readFileSync('ios-native/VamoKit/Sources/VamoKit/SessionCancelCopy.swift', 'utf8')

describe('iOS per-day camp cancel from the registration Days section', () => {
  it('wires preview then cancel through the day commands with the owner and scheduled gates', () => {
    expect(events).toContain('public static var previewCancelRegistrationDay: Self { .init(.previewCancelRegistrationDay) }')
    expect(events).toContain('public static var cancelRegistrationDay: Self { .init(.cancelRegistrationDay) }')
    expect(events).toContain('public let dayLabel: String')
    expect(events).toContain('public let wholeCancelled: Bool')
    expect(signup).toContain('d.access == "owner" && ["held", "confirmed", "offered"].contains(d.registration.status) && day.status == "scheduled" && day.canCancel')
    expect(signup).toContain('.previewCancelRegistrationDays, DayCancelBulkInput(dayId: day.id, token: token)')
    expect(signup).toContain('.cancelRegistrationDays, DayCancelBulkInput(dayId: dayId, token: token, playerIds: req.playerIds, version: req.version, reasonKey: req.reasonKey, note: req.note)')
    expect(signup).toContain('try await daySend(req, dayId: day.id)')
  })

  it('renders the mock dialog copy with the shared builder and Cancel day / Back', () => {
    expect(copy).toContain('if kind == "camp" { return "camp day" }')
    expect(copy).toContain('if kind == "camp" { return "Cancel day" }')
    expect(copy).toContain('public static func campDayMessage(rule: String, refundLine: String) -> String {')
    expect(copy).toContain('public static func campDayCancelToast(hostName: String) -> String {')
    expect(signup).toContain('MoveCancelQuestionView(quote: preview.quote, sessionKind: detail.event.kind == "match" ? "tournament" : detail.event.kind, sessionTitle: detail.event.title')
    expect(signup).toContain('if showDayQuestion, let preview = dayQuote, let day = detail.days.first(where: { $0.id == preview.dayId })')
    expect(signup).toContain('Button("Cancel", role: .destructive) { Task { await previewDayCancel(day, d.event.title, reload) } }')
    expect(signup).toContain('.accessibilityIdentifier("registration.dayCancelling.\\(day.id)")')
    expect(signup).toContain('showDayQuestion = false')
    expect(signup).toContain('.accessibilityIdentifier("registration.dayCancel.\\(day.id)")')
  })
})
