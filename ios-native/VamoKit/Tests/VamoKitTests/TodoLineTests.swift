import Foundation
import Testing
@testable import VamoKit

struct TodoLineTests {
    static let zone = TimeZone(identifier: "UTC") ?? .current

    private func date(_ iso: String) -> Date {
        ISO8601DateFormatter().date(from: iso) ?? Date()
    }

    private func day(_ json: String) throws -> TodoThread.TodoDay {
        try VamoJSON.decoder().decode(TodoThread.TodoDay.self, from: Data(json.utf8))
    }

    private func item(_ json: String) throws -> TodoThread.Item {
        try VamoJSON.decoder().decode(TodoThread.Item.self, from: Data(json.utf8))
    }

    private func itemJSON(extra: String) -> String {
        "{\"id\":\"pay_1\",\"kind\":\"pay\",\"title\":\"Pay for Winter Camp\",\"context\":\"\",\"detail\":\"\",\"at\":\"2026-12-20T10:00:00.000Z\",\"state\":\"open\",\"manual\":false,\"path\":\"/todo/pay_1\",\"actions\":[]\(extra)}"
    }

    @Test func leafSplitsASingleDayLabel() throws {
        let pair = TodoLineFormat.leaf(days: [try day("{\"date\":\"2026-12-05\",\"label\":\"Sat 5\",\"changed\":false}")], fallback: nil, now: date("2026-12-24T12:00:00Z"), timeZone: Self.zone)
        #expect(pair?.top == "Sat" && pair?.bottom == "5")
    }

    @Test func dayKeepsTheOldAndNewPlaceWhenTheServerSendsThem() throws {
        let moved = try day("{\"date\":\"2026-12-05\",\"label\":\"Sat 5\",\"changed\":false,\"oldPlace\":\"Fremont Tennis Center\",\"newPlace\":\"Central Park Courts\"}")
        #expect(moved.oldPlace == "Fremont Tennis Center" && moved.newPlace == "Central Park Courts")
        let plain = try day("{\"date\":\"2026-12-05\",\"label\":\"Sat 5\",\"changed\":false}")
        #expect(plain.oldPlace == nil && plain.newPlace == nil)
    }

    @Test func leafFallsBackToTheDateWhenTheLabelIsMissing() throws {
        let pair = TodoLineFormat.leaf(days: [try day("{\"date\":\"2026-12-25\",\"label\":\"\",\"changed\":false}")], fallback: nil, now: date("2026-12-24T12:00:00Z"), timeZone: Self.zone)
        #expect(pair?.top == "Fri" && pair?.bottom == "25")
    }

    @Test func leafSaysTodayForAFallbackDateToday() {
        let pair = TodoLineFormat.leaf(days: nil, fallback: date("2026-12-24T18:00:00Z"), now: date("2026-12-24T12:00:00Z"), timeZone: Self.zone)
        #expect(pair?.top == "Today" && pair?.bottom == "")
    }

    @Test func leafFallsBackToAWeekdayAndNumber() {
        let pair = TodoLineFormat.leaf(days: [], fallback: date("2026-12-25T10:00:00Z"), now: date("2026-12-24T12:00:00Z"), timeZone: Self.zone)
        #expect(pair?.top == "Fri" && pair?.bottom == "25")
    }

    @Test func leafHidesWhenThereIsNoDay() {
        #expect(TodoLineFormat.leaf(days: nil, fallback: nil, now: Date(), timeZone: Self.zone) == nil)
        #expect(TodoLineFormat.leaf(days: [], fallback: nil, now: Date(), timeZone: Self.zone) == nil)
    }

    @Test func leafRangesContiguousDaysUnderTheMonth() throws {
        let days = try ["2026-12-28", "2026-12-29", "2026-12-30"].map { try day("{\"date\":\"\($0)\",\"label\":\"\",\"changed\":false}") }
        let pair = TodoLineFormat.leaf(days: days, fallback: nil, now: date("2026-12-24T12:00:00Z"), timeZone: Self.zone)
        #expect(pair?.top == "Dec" && pair?.bottom == "28–30")
    }

    @Test func leafListsSparseDaysUnderTheMonth() throws {
        let days = try ["2026-12-21", "2026-12-23"].map { try day("{\"date\":\"\($0)\",\"label\":\"\",\"changed\":false}") }
        let pair = TodoLineFormat.leaf(days: days, fallback: nil, now: date("2026-12-24T12:00:00Z"), timeZone: Self.zone)
        #expect(pair?.top == "Dec" && pair?.bottom == "21, 23")
    }

    @Test func leafCountsThreeOrMoreSparseDays() throws {
        let days = try ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"].map { try day("{\"date\":\"\($0)\",\"label\":\"\",\"changed\":false}") }
        let pair = TodoLineFormat.leaf(days: days, fallback: nil, now: date("2026-12-24T12:00:00Z"), timeZone: Self.zone)
        #expect(pair?.top == "Nov" && pair?.bottom == "30 +3")
    }

    @Test func leafFallsBackToLabelsWhenDatesDoNotParse() throws {
        let days = try ["A", "B"].map { try day("{\"date\":\"\",\"label\":\"\($0)\",\"changed\":false}") }
        let pair = TodoLineFormat.leaf(days: days, fallback: nil, now: date("2026-12-24T12:00:00Z"), timeZone: Self.zone)
        #expect(pair?.top == "" && pair?.bottom == "A, B")
    }

    @Test func leafShowsOnlyTheFirstDateWhenAsked() throws {
        let days = try ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"].map { try day("{\"date\":\"\($0)\",\"label\":\"\",\"changed\":false}") }
        let pair = TodoLineFormat.leaf(days: days, fallback: nil, now: date("2026-12-24T12:00:00Z"), timeZone: Self.zone, firstOnly: true)
        #expect(pair?.top == "Nov" && pair?.bottom == "30")
        let today = TodoLineFormat.leaf(days: days, fallback: nil, now: date("2026-11-30T12:00:00Z"), timeZone: TimeZone(identifier: "UTC") ?? Self.zone, firstOnly: true)
        #expect(today?.top == "Today" && today?.bottom == "30")
    }

    @Test func billsSayPayByADateWithoutTime() {
        #expect(TodoLineFormat.dueText(dueAt: date("2026-12-14T10:00:00Z"), now: date("2026-12-10T10:00:00Z"), timeZone: Self.zone, kind: "pay") == "Pay by Mon, Dec 14")
    }

    @Test func invitesSayAnswerByAndOthersSayDue() {
        let answer = TodoLineFormat.dueText(dueAt: date("2026-12-27T17:00:00Z"), now: date("2026-12-24T12:00:00Z"), timeZone: Self.zone, kind: "invite")
        #expect(answer.hasPrefix("Answer by "))
        #expect(TodoLineFormat.dueText(dueAt: date("2026-12-14T10:00:00Z"), now: date("2026-12-10T10:00:00Z"), timeZone: Self.zone, kind: "remind") == "Due Mon, Dec 14")
    }

    @Test func urgentMeansDueSoonOrWithinADay() {
        #expect(TodoLineFormat.urgent(dueAt: date("2026-12-30T10:00:00Z"), now: date("2026-12-24T12:00:00Z"), dueSoon: true))
        #expect(TodoLineFormat.urgent(dueAt: date("2026-12-24T13:00:00Z"), now: date("2026-12-24T12:00:00Z"), dueSoon: false))
        #expect(!TodoLineFormat.urgent(dueAt: date("2026-12-26T12:00:01Z"), now: date("2026-12-24T12:00:00Z"), dueSoon: nil))
    }

    @Test func itemsCarryAPayee() throws {
        let withPayee = try item(itemJSON(extra: ",\"payee\":{\"name\":\"Alex Rivera\",\"photoUrl\":null}"))
        #expect(withPayee.payee?.name == "Alex Rivera" && withPayee.payee?.photoUrl == nil)
        #expect(try item(itemJSON(extra: "")).payee == nil)
    }

    @Test func itemsSurviveABadPayee() throws {
        let survived = try item(itemJSON(extra: ",\"payee\":{\"name\":42}"))
        #expect(survived.payee == nil && survived.id == "pay_1")
    }

    @Test func itemsKeepSplitTitlesWithAbsentFallback() throws {
        let split = try item(itemJSON(extra: ",\"titleMain\":\"Junior Camp\",\"titleFor\":\"for Leo\""))
        #expect(split.titleMain == "Junior Camp" && split.titleFor == "for Leo")
        let plain = try item(itemJSON(extra: ""))
        #expect(plain.titleMain == nil && plain.titleFor == nil)
    }

    @Test func heldSpotsReadTheTimeNotTheDate() throws {
        let held = try item(itemJSON(extra: ",\"dueKind\":\"spot_held\",\"held\":true"))
        #expect(held.dueKind == "spot_held" && held.held == true)
        let zone = TimeZone(identifier: "America/Los_Angeles")!
        let at = date("2026-11-30T17:01:00-08:00")
        #expect(TodoLineFormat.dueText(dueAt: at, now: date("2026-11-30T09:00:00-08:00"), timeZone: zone, kind: "pay", dueKind: "spot_held", held: true) == "Spot held until 5:01 PM")
        #expect(TodoLineFormat.dueText(dueAt: at, now: date("2026-11-30T09:00:00-08:00"), timeZone: zone, kind: "pay", held: true) == "Held until 5:01 PM")
        #expect(TodoLineFormat.dueText(dueAt: at, now: date("2026-11-30T09:00:00-08:00"), timeZone: zone, kind: "pay") == "Pay by Mon, Nov 30")
    }
}
