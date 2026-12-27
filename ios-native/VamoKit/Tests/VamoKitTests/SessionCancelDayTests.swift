import Foundation
import Testing
@testable import VamoKit

struct SessionCancelDayTests {
    private static func date(_ hour: Int, _ minute: Int) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Los_Angeles")!
        return calendar.date(from: DateComponents(year: 2026, month: 12, day: 7, hour: hour, minute: minute))!
    }

    @Test func shortTimeMatchesTheMockClock() {
        #expect(SessionCancelCopy.shortTime(Self.date(18, 0), timeZone: "America/Los_Angeles") == "6 PM")
        #expect(SessionCancelCopy.shortTime(Self.date(17, 30), timeZone: "America/Los_Angeles") == "5:30 PM")
    }

    private static func preview() -> DayCancelPreview {
        DayCancelPreview(
            dayText: "Monday, December 7", lessons: 2, campDays: 0,
            items: [
                DayCancelPreview.Item(kind: "lesson", title: "Private lesson", timeText: "5 PM", namesText: "Maya"),
                DayCancelPreview.Item(kind: "lesson", title: "3.5 Doubles Clinic", timeText: "6 PM", namesText: "Maya, Ken"),
            ],
            directRefunds: [], text: "8 will be told.",
            dateShort: "Mon, Dec 7", dayLessons: nil, told: 8,
            toldNames: ["Maya", "Ken", "Sam"], names: nil, cardRefunds: nil,
            cardCount: 6, directCount: 2, unpaidNames: []
        )
    }

    @Test func dayInputUsesTheLockedPreviewFields() {
        let input = SessionCancelCopy.dayInput(Self.preview())
        #expect(input.isDay)
        #expect(input.dateShort == "Mon, Dec 7")
        #expect(input.told == 8)
        #expect(input.cardCount == 6)
        #expect(input.directCount == 2)
        let copy = SessionCancelCopy.make(input)
        #expect(copy.title == "Cancel everything on Mon, Dec 7?")
        #expect(copy.body == "Private lesson at 5 PM and 3.5 Doubles Clinic at 6 PM. 8 players will be told. 6 paid by card get a full refund. 2 paid by Venmo or Zelle: You’ll need to send the refund yourself.")
        #expect(copy.confirm == "Cancel day")
    }

    @Test func dayInputFallsBackToItemsAndNames() {
        let old = DayCancelPreview(
            dayText: "Mon, Dec 7", lessons: 1, campDays: 0,
            items: [DayCancelPreview.Item(kind: "lesson", title: "Private lesson", timeText: "5 PM", namesText: "Maya")],
            directRefunds: [DayCancelPreview.DirectRefund(name: "Ken", method: "venmo", amountText: "$40")],
            text: "1 will be told.",
            dateShort: nil, dayLessons: nil, told: nil,
            toldNames: nil, names: ["Maya Chen"], cardRefunds: DayCancelPreview.CardRefunds(count: 1),
            cardCount: nil, directCount: nil, unpaidNames: nil
        )
        let copy = SessionCancelCopy.make(SessionCancelCopy.dayInput(old))
        #expect(copy.title == "Cancel everything on Mon, Dec 7?")
        #expect(copy.body == "Private lesson at 5 PM. 1 player will be told: Maya. 1 paid by card gets a full refund. 1 paid by Venmo or Zelle: You’ll need to send the refund yourself.")
    }

    private static func versioned(version: String? = "v1") -> DayCancelPreview {
        DayCancelPreview(
            dayText: "Mon, Dec 7", lessons: 1, campDays: 0,
            items: [DayCancelPreview.Item(kind: "lesson", title: "Private lesson", timeText: "5 PM", namesText: "Maya")],
            directRefunds: [], text: "1 will be told.",
            dateShort: nil, dayLessons: nil, told: 1,
            toldNames: ["Maya Chen"], names: nil, cardRefunds: nil,
            cardCount: nil, directCount: nil, unpaidNames: nil, version: version
        )
    }

    @Test func inputSendsReasonAndVersionTogether() throws {
        let input = CancelDayInput(date: "2026-12-07", reason: "Court closed", reasonKey: "court_availability", note: nil, version: "v1")
        let json = try JSONDecoder().decode([String: JSONValue].self, from: JSONEncoder().encode(input))
        #expect(json["version"] == .string("v1"))
        #expect(json["reason"] == .string("Court closed"))
        #expect(json["reasonKey"] == .string("court_availability"))
        let bare = CancelDayInput(date: "2026-12-07", reason: nil)
        let bareJson = try JSONDecoder().decode([String: JSONValue].self, from: JSONEncoder().encode(bare))
        #expect(bareJson["version"] == nil)
    }

    @Test func previewDecodesItsVersion() throws {
        let json = #"{"dayText":"d","lessons":1,"campDays":0,"items":[],"directRefunds":[],"text":"t","version":"v9"}"#
        let preview = try JSONDecoder().decode(DayCancelPreview.self, from: Data(json.utf8))
        #expect(preview.version == "v9")
        let old = try JSONDecoder().decode(DayCancelPreview.self, from: Data(#"{"dayText":"d"}"#.utf8))
        #expect(old.version == nil)
    }

    @Test func changedLinesNameWhatMoved() {
        let before = Self.versioned()
        #expect(DayCancelChange.lines(old: before, new: before) == [])
        let added = DayCancelPreview(dayText: before.dayText, lessons: 1, campDays: 1, items: before.items + [DayCancelPreview.Item(kind: "camp_day", title: "Junior Camp day 2", timeText: "9 AM", namesText: "Ken")], directRefunds: [], text: before.text, dateShort: nil, dayLessons: nil, told: 2, toldNames: ["Maya Chen", "Ken"], names: nil, cardRefunds: nil, cardCount: nil, directCount: nil, unpaidNames: nil, version: "v2")
        let lines = DayCancelChange.lines(old: before, new: added)
        #expect(lines.contains(DayCancelChange.listChanged))
        #expect(lines.contains("2 players will now be told."))
    }

    @Test func freshPreviewReadsTheReasonNotTheCode() throws {
        let payload = #"{"dayText":"d","lessons":1,"campDays":0,"items":[],"directRefunds":[],"text":"t","version":"v2"}"#
        let detail = try JSONDecoder().decode(JSONValue.self, from: Data(payload.utf8))
        let conflict = APIError(code: "conflict", message: "Something changed. Check the list again.", status: 409, details: .object(["reason": .string("version_changed"), "preview": detail]))
        #expect(DayCancelChange.freshPreview(from: conflict)?.version == "v2")
        let codeOnly = APIError(code: "conflict", message: "m", status: 409, details: .object(["reason": .string("stale_quote")]))
        #expect(DayCancelChange.freshPreview(from: codeOnly) == nil)
        let noReason = APIError(code: "conflict", message: "m", status: 409)
        #expect(DayCancelChange.freshPreview(from: noReason) == nil)
    }

    @Test func idempotencyKeyStaysPerQuestionVersion() {
        var keys = DayCancelKeys()
        #expect(keys.key(for: "v1") == keys.key(for: "v1"))
        #expect(keys.key(for: "v1") != keys.key(for: "v2"))
        #expect(keys.key(for: nil) == keys.key(for: nil))
    }

    @Test func toldNamesNameEachFamilyOnce() {
        let base = Self.versioned()
        let preview = DayCancelPreview(dayText: base.dayText, lessons: base.lessons, campDays: base.campDays, items: base.items, directRefunds: base.directRefunds, text: base.text, dateShort: base.dateShort, dayLessons: base.dayLessons, told: 3, toldNames: nil, names: ["Maya Chen", "Maya Patel", "Ken"], cardRefunds: base.cardRefunds, cardCount: base.cardCount, directCount: base.directCount, unpaidNames: base.unpaidNames, version: base.version)
        #expect(SessionCancelCopy.dayInput(preview).toldNames == ["Maya", "Ken"])
    }
}

struct CoachCancelMoveWiringTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !CoachCancelMoveWiringTests.source("ManageSessionScreen.swift").isEmpty)) func manageSessionUsesTheSharedCancelDialog() {
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("SessionCancelSheet(sessionId: session.id"))
        #expect(manage.contains("timeLabel: SessionCancelCopy.shortTime(session.startsAt"))
        #expect(manage.contains("SessionCancelCopy.shortTime(session.startsAt"))
        #expect(!manage.contains("ReasonSheet"))
    }

    @Test(.enabled(if: !CoachCancelMoveWiringTests.source("ManageSessionScreen.swift").isEmpty)) func manageSessionOrdersEditMoveThenCancelDay() {
        let manage = Self.source("ManageSessionScreen.swift")
        guard let moveAt = manage.range(of: "CoachMoveSheet(sessionId: s.id")?.lowerBound,
              let cancelAt = manage.range(of: "CancelSessionSection(session: s")?.lowerBound else {
            Issue.record("ManageSessionScreen is missing the move/cancel order anchors")
            return
        }
        #expect(moveAt < cancelAt)
        #expect(manage.contains(".accessibilityIdentifier(\"manage.move\")"), "V1 re-aim: one Move button (PM: the compact page is gone)")
    }

    @Test(.enabled(if: !CoachCancelMoveWiringTests.source("CoachMoveSheet.swift").isEmpty)) func moveSheetMatchesTheMock() {
        let sheet = Self.source("CoachMoveSheet.swift")
        #expect(sheet.contains("Just " + "\\" + "(VamoFormat.monthDay(startsAt, timeZone: timeZone))"))
        #expect(sheet.contains(".tag(\"one\")"))
        #expect(sheet.contains("Text(MoveCoachCopy.allFromThenOn).tag(\"from_then_on\")"))
        #expect(sheet.contains("MoveCoachCopy.clashLine(title: clash.title, start: clash.startsAt, end: clash.endsAt, timeZone: timeZone)"))
        #expect(sheet.contains("MoveBoxButton(title: moveNow ? MoveCoachCopy.moveAnyway : MoveCoachCopy.askAnyway"))
        #expect(sheet.contains("api.run(.dayMoveNow, input"))
        #expect(sheet.contains("api.run(.coachMoveNow, input"))
        #expect(sheet.contains("onDone(sentToast(preview: preview, moveNow: moveNow, result: result))"))
        #expect(MoveCoachCopy.moved == "Moved.")
    }

    @Test(.enabled(if: !CoachCancelMoveWiringTests.source("CancelDayScreen.swift").isEmpty)) func cancelDayUsesTheSharedCopy() {
        let screen = Self.source("CancelDayScreen.swift")
        #expect(screen.contains("SessionCancelCopy.dayInput(preview)"))
        #expect(screen.contains("Text(copy.confirm)"))
        #expect(screen.contains("MoveReasonField"))
        #expect(!screen.contains("ReasonSheet"))
    }
}
