import Foundation
import Testing
@testable import VamoKit

struct CalendarPendingMoveTests {
    private static func parse<T: Decodable>(_ type: T.Type, _ json: String) -> T {
        try! VamoJSON.decoder().decode(type, from: Data(json.utf8))
    }

    private static func itemJSON(pending: String) -> String {
        """
        {"today":"2026-11-30","chips":[],"empty":null,"nextDate":null,
         "items":[{"id":"booking:bk_1","kind":"lesson","startsAt":"2026-12-03T23:00:00.000Z","endsAt":"2026-12-04T00:00:00.000Z","timezone":"America/Los_Angeles","zoneNote":null,
                   "date":"2026-12-03","timeText":"3–4 PM","title":"Private lesson","place":"Fremont Tennis Center","who":"Leo Park","whose":{"key":"me","label":"I play","color":1},
                   "pay":null,"status":null,"clash":null,"path":"/b/bk_1",
                   "link":{"sessionId":"ses_1","eventId":null,"dayId":null,"bookingId":"bk_1","registrationId":null},
                   "pendingMove":\(pending)}]}
        """
    }

    @Test func aWaitingTimeChangeDecodesOnBothEntries() {
        let move = """
        {"changeId":"chg_1","version":"4","which":"current","changes":["time"],"newStartsAt":"2026-12-05T00:00:00.000Z","newEndsAt":"2026-12-05T01:00:00.000Z",
         "newPlace":null,"answerBy":"2026-12-02T00:00:00.000Z","yourTurn":true,"waitingFor":null,"counts":null}
        """
        let got = Self.parse(CalendarListResult.self, Self.itemJSON(pending: move)).items[0].pendingMove
        #expect(got?.changeId == "chg_1" && got?.which == "current" && got?.hasTimeChange == true && got?.isNewTime == false)
        #expect(got?.yourTurn == true && PendingMoveCopy.answerWord(got!) == "Answer needed")
        #expect(PendingMoveCopy.whichLabel(got?.which) == "Current time" && PendingMoveCopy.whichWord(got?.which) == "current")
    }

    @Test func aMissingPendingMoveDecodesAsNil() {
        let got = Self.parse(CalendarListResult.self, Self.itemJSON(pending: "null")).items[0]
        #expect(got.pendingMove == nil && CalendarAgenda.isDashed(got) == false)
    }

    @Test func aPlaceOnlyChangeIsNeitherDashedNorWaiting() {
        let move = #"{"changeId":"chg_2","version":"4","which":"new","changes":["place"],"newStartsAt":null,"newEndsAt":null,"newPlace":"Central Park","answerBy":null,"yourTurn":null,"waitingFor":null,"counts":null}"#
        let got = Self.parse(CalendarListResult.self, Self.itemJSON(pending: move)).items[0]
        #expect(got.pendingMove?.hasTimeChange == false && CalendarAgenda.isDashed(got) == false)
    }

    @Test func aTimeChangeIsDashed() {
        let move = #"{"changeId":"chg_3","version":"4","which":"new","changes":["time"],"newStartsAt":null,"newEndsAt":null,"newPlace":null,"answerBy":null,"yourTurn":null,"waitingFor":"Dave","counts":null}"#
        let got = Self.parse(CalendarListResult.self, Self.itemJSON(pending: move)).items[0]
        #expect(got.pendingMove?.hasTimeChange == true && CalendarAgenda.isDashed(got) == true && got.pendingMove?.isNewTime == true)
        #expect(PendingMoveCopy.answerWord(got.pendingMove!) == "Waiting for Dave")
    }

    @Test func answerWordPrefersYourTurnThenWaitingForThenCounts() {
        #expect(PendingMoveCopy.answerWord(CalendarPendingMove(yourTurn: true, waitingFor: "Dave")) == "Answer needed")
        #expect(PendingMoveCopy.answerWord(CalendarPendingMove(waitingFor: "Dave")) == "Waiting for Dave")
        #expect(PendingMoveCopy.answerWord(CalendarPendingMove(counts: PendingMoveCounts(accepted: 5, total: 6))) == "5 of 6 accepted")
        #expect(PendingMoveCopy.answerWord(CalendarPendingMove()) == nil)
        #expect(PendingMoveCopy.whichLabel(nil) == "Current time" && PendingMoveCopy.whichLabel("new") == "New time")
    }

    @Test func hourLabelDropsTopOfHourAndUsesTwelveHourClock() {
        let la = "America/Los_Angeles"
        #expect(PendingMoveCopy.hourLabel(VamoJSON.parseDate("2026-12-01T16:00:00.000Z")!, zone: la) == "8")
        #expect(PendingMoveCopy.hourLabel(VamoJSON.parseDate("2026-12-01T16:30:00.000Z")!, zone: la) == "8:30")
        #expect(PendingMoveCopy.hourLabel(VamoJSON.parseDate("2026-12-01T08:00:00.000Z")!, zone: la) == "12")
        #expect(PendingMoveCopy.hourLabel(VamoJSON.parseDate("2026-12-01T20:00:00.000Z")!, zone: la) == "12")
    }

    @Test func weekMergeJoinsShortLabelWithArrow() {
        let la = "America/Los_Angeles"
        let old = VamoJSON.parseDate("2026-12-02T00:00:00.000Z")!
        let new = VamoJSON.parseDate("2026-12-02T00:30:00.000Z")!
        #expect(PendingMoveCopy.weekMerge(short: "Jr Dev", oldStart: old, newStart: new, zone: la) == "Jr Dev 4→4:30")
    }

    @Test func monthMarksWaitingDaysPending() {
        let la = "America/Los_Angeles"
        let move = CalendarPendingMove(changeId: "chg_1", which: "current", changes: ["time"])
        let starts = VamoJSON.parseDate("2026-12-03T23:00:00.000Z")!
        let link = CalendarListLink(sessionId: "ses_1", eventId: nil, dayId: nil, bookingId: "bk_1", registrationId: nil)
        let waiting = CalendarListItem(id: "a", kind: "lesson", startsAt: starts, endsAt: starts.addingTimeInterval(3600), timezone: la, date: "2026-12-03", title: "t",
                                       whose: CalendarWhose(key: "me", label: "me", color: 1), link: link, pendingMove: move)
        let plain = CalendarListItem(id: "b", kind: "lesson", startsAt: starts, endsAt: starts.addingTimeInterval(3600), timezone: la, date: "2026-12-03", title: "t",
                                     whose: CalendarWhose(key: "me", label: "me", color: 1), link: link)
        let model = CalendarAgenda.month("2026-12-15", today: "2026-12-01", items: [waiting, plain], zone: la)
        let flat = model.weeks.joined().compactMap { $0 }
        let cell = flat.first { $0.date == "2026-12-03" }!
        #expect(cell.pendingMarks == [true, false] && cell.itemCount == 2)
        let empty = flat.first { $0.date == "2026-12-04" }!
        #expect(empty.pendingMarks.isEmpty)
    }

    @Test func clashIgnoresWaitingEntries() {
        func entry(_ id: String, start: TimeInterval, end: TimeInterval, waiting: Bool) -> GridEntry {
            GridEntry(id: id, kind: .booked, sourceId: id, start: Date(timeIntervalSince1970: start), end: Date(timeIntervalSince1970: end),
                      topMinutes: 0, heightMinutes: 60, column: 0, columnCount: 2, clippedStart: false, clippedEnd: false, cancelled: false,
                      timeText: "", visibleLabel: id, accessibilityLabel: id, startOffset: nil, endOffset: nil, fragment: nil,
                      pendingMove: waiting ? CalendarPendingMove(changeId: "c", which: "current", changes: ["time"]) : nil)
        }
        let pair = [entry("a", start: 100, end: 200, waiting: true), entry("b", start: 150, end: 250, waiting: false)]
        #expect(GridClash.clashingIds(in: pair).isEmpty)
        let live = [entry("a", start: 100, end: 200, waiting: false), entry("b", start: 150, end: 250, waiting: false)]
        #expect(GridClash.clashingIds(in: live) == ["a", "b"])
    }

    @Test func waitingWeekMergesOnlyOverlappingPairsOfTheSameChange() {
        let same = [PendingMoveWeek.Item(index: 0, changeId: "c1", top: 240, bottom: 330), PendingMoveWeek.Item(index: 1, changeId: "c1", top: 270, bottom: 360)]
        #expect(PendingMoveWeek.merges(same) == [[0, 1]])
        let apart = [PendingMoveWeek.Item(index: 0, changeId: "c1", top: 240, bottom: 300), PendingMoveWeek.Item(index: 1, changeId: "c1", top: 360, bottom: 420)]
        #expect(PendingMoveWeek.merges(apart).isEmpty)
        let mixed = [PendingMoveWeek.Item(index: 0, changeId: "c1", top: 240, bottom: 330), PendingMoveWeek.Item(index: 1, changeId: "c2", top: 270, bottom: 360)]
        #expect(PendingMoveWeek.merges(mixed).isEmpty)
    }
}
