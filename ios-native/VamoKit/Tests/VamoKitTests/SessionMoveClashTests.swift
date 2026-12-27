import Foundation
import Testing
@testable import VamoKit

struct SessionMoveClashTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func clashCopyMatchesTheApprovedMock() {
        #expect(SessionMoveClash.title == "You're busy then")
        #expect(SessionMoveClash.moveAnyway == "Move anyway")
        #expect(SessionMoveClash.back == "Back")
    }

    @Test func onlyOverlapReasonsCountAsAClash() {        #expect(SessionMoveClash.isClash(reason: "overlap_booked"))
        #expect(SessionMoveClash.isClash(reason: "overlap_empty"))
        #expect(!SessionMoveClash.isClash(reason: "move_needed"))
        #expect(!SessionMoveClash.isClash(reason: "overlap_event"))
        #expect(!SessionMoveClash.isClash(reason: nil))
        #expect(!SessionMoveClash.isClash(reason: ""))
    }

    @Test(.enabled(if: !SessionMoveClashTests.source("ManageSessionScreen.swift").isEmpty)) func moveClashAsksBusyThenWithMoveAnywayAndBack() {
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("SessionMoveClash.isClash(reason: error.reason)"))
        #expect(manage.contains(".alert(SessionMoveClash.title, isPresented: Binding { clashMessage != nil }"))
        #expect(manage.contains("Button(SessionMoveClash.moveAnyway)"))
        #expect(manage.contains("Button(SessionMoveClash.back, role: .cancel)"))
        #expect(manage.contains(".accessibilityIdentifier(\"manage.move.anyway\")"))
        #expect(manage.contains("retry.allowOverlap = true"))
        #expect(manage.contains("Task { await commit(retry, move: move) }"))
        #expect(!manage.contains("overlapChoices = error.overlapChoices"))
        #expect(!manage.contains("Save anyway"))
    }

    private static func clashError(clash: [String: JSONValue]?) -> APIError {
        var details: [String: JSONValue] = ["reason": .string("overlap_booked")]
        if let clash { details["clash"] = .object(clash) }
        return APIError(code: "conflict", message: "You already have it at then.", status: 409, details: .object(details))
    }

    @Test func clashLineMatchesTheMock() {
        let error = Self.clashError(clash: ["title": .string("3.5 Doubles Clinic"), "startsAt": .string("2026-12-09T18:00:00-08:00"),
                                            "endsAt": .string("2026-12-09T19:30:00-08:00"), "timezone": .string("America/Los_Angeles")])
        #expect(SessionMoveClash.message(for: error) == "3.5 Doubles Clinic, 6–7:30 PM, is at the same time.")
    }

    @Test func clashRangeSpansPeriodsInFull() {
        let error = Self.clashError(clash: ["title": .string("Cardio Tennis"), "startsAt": .string("2026-12-09T11:00:00-08:00"),
                                            "endsAt": .string("2026-12-09T12:00:00-08:00"), "timezone": .string("America/Los_Angeles")])
        #expect(SessionMoveClash.message(for: error) == "Cardio Tennis, 11 AM–12 PM, is at the same time.")
    }

    @Test func missingClashFallsBackToTheServerSentence() {
        #expect(SessionMoveClash.message(for: Self.clashError(clash: nil)) == "You already have it at then.")
        #expect(SessionMoveClash.message(for: Self.clashError(clash: ["title": .string("X")])) == "You already have it at then.")
    }

    @Test(.enabled(if: !SessionMoveClashTests.source("CoachMoveSheet.swift").isEmpty)) func everyBusyDialogUsesTheClashLine() throws {
        #expect(Self.source("CoachMoveSheet.swift").contains("MoveCoachCopy.clashLine(title: clash.title, start: clash.startsAt, end: clash.endsAt, timeZone: timeZone)"))
        #expect(Self.source("ManageSessionScreen.swift").contains("SessionMoveClash.message(for: error)"))
        #expect(Self.source("OfferingScreens.swift").contains("SessionMoveClash.message(for: error)"))
        let start = try #require(ISO8601DateFormatter().date(from: "2026-12-09T18:00:00-08:00"))
        let end = try #require(ISO8601DateFormatter().date(from: "2026-12-09T19:30:00-08:00"))
        #expect(MoveCoachCopy.clashLine(title: "3.5 Doubles Clinic", start: start, end: end, timeZone: "America/Los_Angeles") == "3.5 Doubles Clinic, Wed, Dec 9 · 6–7:30 PM, is at the same time.")
    }
}
