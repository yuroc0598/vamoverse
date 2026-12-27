import Foundation
import Testing
@testable import VamoKit

struct ChosenDayTests {
    static let zone = "America/Los_Angeles"

    static func day(_ id: String, from: String, to: String, status: String, reason: String?, label: String?) throws -> EventDayView {
        func quoted(_ text: String?) -> String { text.map { "\"\($0)\"" } ?? "null" }
        return try VamoJSON.decoder().decode(EventDayView.self, from: Data("""
        {"id":"\(id)","date":"2026-12-22","startsAt":"\(from)","endsAt":"\(to)","status":"\(status)","cancelReason":\(quoted(reason)),
         "seatsTaken":0,"canCancel":false,"plan":null,"planSkills":[],"planNote":null,"movedByCoach":false,"movedFrom":null,"sessionLabel":\(quoted(label))}
        """.utf8))
    }

    @Test func itNamesTheDayAndThatItIsCancelled() throws {
        let morning = try Self.day("evd_1", from: "2026-12-22T17:00:00Z", to: "2026-12-22T20:00:00Z", status: "scheduled", reason: nil, label: "9 AM")
        let afternoon = try Self.day("evd_2", from: "2026-12-22T23:00:00Z", to: "2026-12-23T02:00:00Z", status: "cancelled", reason: "Weather", label: "3 PM")
        let alone = try Self.day("evd_2", from: "2026-12-22T23:00:00Z", to: "2026-12-23T02:00:00Z", status: "cancelled", reason: nil, label: nil)
        let chosen = try #require(ChosenDay(id: "evd_2", in: [morning, afternoon], timeZone: Self.zone))
        #expect((chosen.day, chosen.status) == ("Tue, Dec 22", "Cancelled · 3–6 PM · Weather"))
        #expect(ChosenDay(alone, timeZone: Self.zone).status == "Cancelled")
        #expect(ChosenDay(morning, timeZone: Self.zone).status == "9 AM–12 PM")
    }

    @Test func aDayThatIsNotInTheSignUpShowsNothing() throws {
        let morning = try Self.day("evd_1", from: "2026-12-22T17:00:00Z", to: "2026-12-22T20:00:00Z", status: "scheduled", reason: nil, label: nil)
        #expect(ChosenDay(id: "evd_other", in: [morning], timeZone: Self.zone) == nil)
        #expect(ChosenDay(id: nil, in: [morning], timeZone: Self.zone) == nil)
    }
}
