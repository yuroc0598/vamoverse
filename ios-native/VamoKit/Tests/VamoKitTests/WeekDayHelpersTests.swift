import Foundation
import Testing
@testable import VamoKit

struct WeekDayHelpersTests {
    private static func entry(_ id: String, start: TimeInterval, end: TimeInterval, kind: GridEntryKind = .booked, cancelled: Bool = false) -> GridEntry {
        GridEntry(id: id, kind: kind, sourceId: id, start: Date(timeIntervalSince1970: start), end: Date(timeIntervalSince1970: end),
                  topMinutes: 0, heightMinutes: 60, column: 0, columnCount: 1, clippedStart: false, clippedEnd: false, cancelled: cancelled,
                  timeText: "", visibleLabel: id, accessibilityLabel: id, startOffset: nil, endOffset: nil, fragment: nil)
    }

    @Test func onlyLiveSessionsThatStrictlyOverlapClash() {
        let live = [Self.entry("a", start: 100, end: 200), Self.entry("b", start: 150, end: 250), Self.entry("c", start: 300, end: 400)]
        #expect(GridClash.clashingIds(in: live) == ["a", "b"])
        let touching = [Self.entry("a", start: 100, end: 200), Self.entry("b", start: 200, end: 300)]
        #expect(GridClash.clashingIds(in: touching).isEmpty)
        let cancelled = [Self.entry("a", start: 100, end: 200), Self.entry("b", start: 150, end: 250, cancelled: true)]
        #expect(GridClash.clashingIds(in: cancelled).isEmpty)
        let open = [Self.entry("a", start: 100, end: 200), Self.entry("b", start: 150, end: 250, kind: .available)]
        #expect(GridClash.clashingIds(in: open).isEmpty)
    }

    @Test func weekMergesOnlyTransitiveOverlapsWithMoreThanOneColumn() {
        let boxes = [WeekBox(top: 0, bottom: 60, count: 1), WeekBox(top: 120, bottom: 180, count: 2), WeekBox(top: 150, bottom: 210, count: 2), WeekBox(top: 300, bottom: 360, count: 2)]
        #expect(WeekOverlap.merges(boxes) == [[1, 2]])
        let chain = [WeekBox(top: 0, bottom: 100, count: 3), WeekBox(top: 50, bottom: 150, count: 3), WeekBox(top: 120, bottom: 220, count: 3)]
        #expect(WeekOverlap.merges(chain) == [[0, 1, 2]])
        let single = [WeekBox(top: 0, bottom: 60, count: 2)]
        #expect(WeekOverlap.merges(single).isEmpty)
    }

    @Test func weekShortLabelsNameThePlayerForOneOnOneAndTruncateClasses() {
        #expect(WeekLabel.short(title: "Private lesson · 1 player · Maya Chen", who: "Maya Chen", kind: "lesson", kindDetail: nil, teach: true) == "Maya")
        #expect(WeekLabel.short(title: "Private lesson · 1 player · Maya Chen", who: nil, kind: "lesson", kindDetail: nil, teach: true) == "Maya")
        #expect(WeekLabel.short(title: "Paid hitting · Ken Ito", who: "2 of 8", kind: "hitting", kindDetail: nil, teach: true) == "Ken")
        #expect(WeekLabel.short(title: "Private lesson", who: nil, kind: "lesson", kindDetail: nil, teach: true) == "1:1")
        #expect(WeekLabel.short(title: "Leo · Private lesson · 1 player", who: "Leo", kind: "lesson", kindDetail: "private", teach: false) == "Leo")
        #expect(WeekLabel.short(title: "Adult Advanced Group (UTR 6–8) · up to 8 players", who: "2 of 8", kind: "group_lesson", kindDetail: nil, teach: true) == "Adult Advanced Group (UTR 6–8)")
        #expect(WeekLabel.short(title: "Noah and Leo · Group lesson · 2 players", who: "Noah and Leo", kind: "group", kindDetail: nil, teach: false) == "Noah and Leo · Group lesson · 2 players")
        #expect(WeekLabel.firstName("No one yet") == nil && WeekLabel.firstName("2 of 8") == nil && WeekLabel.firstName("Noah Kim") == "Noah")
    }
}
