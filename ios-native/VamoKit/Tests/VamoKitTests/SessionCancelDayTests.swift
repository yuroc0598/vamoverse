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
        #expect(manage.contains("CoachCancelDialog(title: copy.title, message: copy.body, confirmLabel: copy.confirm)"))
        #expect(manage.contains("SessionCancelCopy.rosterInput("))
        #expect(manage.contains("SessionCancelCopy.shortTime(session.startsAt"))
        #expect(!manage.contains("ReasonSheet"))
    }

    @Test(.enabled(if: !CoachCancelMoveWiringTests.source("ManageSessionScreen.swift").isEmpty)) func manageSessionOrdersEditMoveThenCancelDay() {
        let manage = Self.source("ManageSessionScreen.swift")
        guard let moveAt = manage.range(of: "CoachMoveSheet(session: s")?.lowerBound,
              let cancelAt = manage.range(of: "CancelSessionSection(session: s")?.lowerBound else {
            Issue.record("ManageSessionScreen is missing the move/cancel order anchors")
            return
        }
        #expect(moveAt < cancelAt)
        #expect(manage.contains(".accessibilityIdentifier(\"manage.move\")"))
        #expect(manage.contains(".accessibilityIdentifier(\"compact.move\")"))
    }

    @Test(.enabled(if: !CoachCancelMoveWiringTests.source("CoachMoveSheet.swift").isEmpty)) func moveSheetMatchesTheMock() {
        let sheet = Self.source("CoachMoveSheet.swift")
        #expect(sheet.contains("Just \\(dateShort)"))
        #expect(sheet.contains("All from then on"))
        #expect(sheet.contains("SessionMoveClash.isClash(reason: error.reason)"))
        #expect(sheet.contains("Button(SessionMoveClash.moveAnyway)"))
        #expect(sheet.contains("api.run(.sessionsMove, input)"))
        #expect(sheet.contains("api.run(.offeringsMoveDates, input)"))
        #expect(sheet.contains("addingTimeInterval(86400)"))
        #expect(sheet.contains("\"Moved.\""))
        #expect(sheet.contains("families are told"))
        #expect(sheet.contains("people are told"))
    }

    @Test(.enabled(if: !CoachCancelMoveWiringTests.source("CancelDayScreen.swift").isEmpty)) func cancelDayUsesTheSharedCopy() {
        let screen = Self.source("CancelDayScreen.swift")
        #expect(screen.contains("SessionCancelCopy.dayInput(preview)"))
        #expect(screen.contains("Text(copy.confirm)"))
        #expect(!screen.contains("reason"))
        #expect(!screen.contains("ReasonSheet"))
    }
}
