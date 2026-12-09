import Foundation
import Testing
@testable import VamoKit

struct GridTimeTextTests {
    private let zone = "America/Los_Angeles"

    private func instant(_ iso: String) -> Date { ISO8601DateFormatter().date(from: iso) ?? Date(timeIntervalSince1970: 0) }

    private func entry(_ start: String, _ end: String, startOffset: Int? = nil, endOffset: Int? = nil, timeText: String = "", label: String = "Available") -> GridEntry {
        GridEntry(id: "e", kind: .available, sourceId: "s", start: instant(start), end: instant(end), topMinutes: 0, heightMinutes: 60, column: 0, columnCount: 1,
                  clippedStart: false, clippedEnd: false, cancelled: false, timeText: timeText, visibleLabel: label, accessibilityLabel: label,
                  startOffset: startOffset, endOffset: endOffset, fragment: nil)
    }

    @Test func anOrdinaryEntryHasNoOffsetAndTheAttestedOffsetIsTheOnlyThingThatAddsOne() {
        let ordinary = entry("2026-06-10T17:00:00Z", "2026-06-10T19:00:00Z")
        let attestedFirst = entry("2027-11-07T08:30:00Z", "2027-11-07T09:30:00Z", startOffset: -25200, endOffset: -28800)
        let secondFoldOnly = entry("2027-11-07T09:10:00Z", "2027-11-07T10:00:00Z", startOffset: -28800)
        #expect(GridTimeText.range(of: ordinary, timeZoneId: zone) == "10:00 AM – 12:00 PM")
        #expect(GridTimeText.range(of: attestedFirst, timeZoneId: zone) == "1:30 AM GMT\u{2212}7 – 1:30 AM GMT\u{2212}8")
        #expect(GridTimeText.range(of: secondFoldOnly, timeZoneId: zone) == "1:10 AM GMT\u{2212}8 – 2:00 AM")
    }

    @Test func theShortRangeMatchesTheLockedDayGridForm() {
        #expect(GridTimeText.shortRange(of: entry("2026-12-01T01:00:00Z", "2026-12-01T02:00:00Z"), timeZoneId: zone) == "5\u{2013}6 PM")
        #expect(GridTimeText.shortRange(of: entry("2026-12-01T03:00:00Z", "2026-12-01T04:30:00Z"), timeZoneId: zone) == "7\u{2013}8:30 PM")
        #expect(GridTimeText.shortRange(of: entry("2026-12-01T00:30:00Z", "2026-12-01T01:30:00Z"), timeZoneId: zone) == "4:30\u{2013}5:30 PM")
        #expect(GridTimeText.shortRange(of: entry("2026-12-01T01:00:00Z", "2026-12-01T02:00:00Z", timeText: "5\u{2013}6 PM"), timeZoneId: zone) == "5\u{2013}6 PM")
        let fold = entry("2027-11-07T08:30:00Z", "2027-11-07T09:30:00Z", startOffset: -25200, endOffset: -28800)
        #expect(GridTimeText.shortRange(of: fold, timeZoneId: zone) == GridTimeText.range(of: fold, timeZoneId: zone))
    }

    @Test func aServerTimeTextIsShortenedToTheLockedForm() {
        #expect(GridTimeText.shortServer("5:00 – 6:00 PM") == "5–6 PM")
        #expect(GridTimeText.shortServer("7:00 – 8:30 PM") == "7–8:30 PM")
        #expect(GridTimeText.shortServer("11:30 AM – 12:00 PM") == "11:30 AM – 12 PM")
        #expect(GridTimeText.shortServer("5–6 PM") == "5–6 PM")
        #expect(GridTimeText.shortServer("1:30 AM GMT-7 – 1:30 AM GMT-8") == "1:30 AM GMT-7 – 1:30 AM GMT-8")
        #expect(GridTimeText.shortServer("Evening") == "Evening")
        let booked = entry("2026-12-01T01:00:00Z", "2026-12-01T02:00:00Z", timeText: "5:00 – 6:00 PM", label: "Maya Chen")
        #expect(GridTimeText.shortRange(of: booked, timeZoneId: zone) == "5–6 PM")
    }

    @Test func aServerFormattedTimeTextIsKeptVerbatimAndNeverRecomputed() {
        let booked = entry("2026-06-10T17:00:00Z", "2026-06-10T18:00:00Z", timeText: "10:00 – 11:00 AM", label: "Alex Lee")
        #expect(GridTimeText.range(of: booked, timeZoneId: zone) == "10:00 – 11:00 AM")
        #expect(GridTimeText.spoken(of: booked, timeZoneId: zone) == "Alex Lee, 10:00 – 11:00 AM")
    }

    @Test func theSpokenFormIsTheWordThenTheTimeSoAvailableAndBusyNeverSpeakAnEmptyTime() {
        let available = entry("2026-06-10T17:00:00Z", "2026-06-10T19:00:00Z")
        let busy = entry("2026-06-10T17:00:00Z", "2026-06-10T19:00:00Z", label: "Busy")
        #expect(GridTimeText.spoken(of: available, timeZoneId: zone) == "Available, 10:00 AM – 12:00 PM")
        #expect(GridTimeText.spoken(of: busy, timeZoneId: zone) == "Busy, 10:00 AM – 12:00 PM")
    }

    @Test func aSlotLabelCarriesAnOffsetOnEachEndpointThatIsInTheRepeatedHourAndOnNoOther() {
        let first = GridTimeText.slot(instant("2027-11-07T08:00:00Z"), instant("2027-11-07T09:00:00Z"), timeZoneId: zone)
        let second = GridTimeText.slot(instant("2027-11-07T09:00:00Z"), instant("2027-11-07T10:00:00Z"), timeZoneId: zone)
        let insideFirst = GridTimeText.slot(instant("2027-11-07T08:00:00Z"), instant("2027-11-07T08:30:00Z"), timeZoneId: zone)
        let ordinary = GridTimeText.slot(instant("2027-11-07T11:00:00Z"), instant("2027-11-07T12:00:00Z"), timeZoneId: zone)
        #expect(first == "1:00 AM GMT\u{2212}7 \u{2013} 1:00 AM GMT\u{2212}8")
        #expect(second == "1:00 AM GMT\u{2212}8 \u{2013} 2:00 AM")
        #expect(insideFirst == "1:00 AM GMT\u{2212}7 \u{2013} 1:30 AM GMT\u{2212}7")
        #expect(ordinary == "3:00 AM \u{2013} 4:00 AM")
    }

    private func foldDay() throws -> DayGridLayout {
        let early = GridBusyBlock(id: "early", startsAt: instant("2027-11-07T07:30:00Z"), endsAt: instant("2027-11-07T11:00:00Z"), timeText: "", weekly: false, repeatText: nil)
        return try #require(DayGridLayout.make(date: "2027-11-07", timeZoneId: zone, items: [], blocks: [early]))
    }

    @Test func aFallBackGutterLabelsBothOccurrencesOfTheRepeatedHourAndNothingElse() throws {
        let day = try foldDay()
        let labels = try #require(GutterLabels.labels(for: day.rows, timeZoneId: zone))
        let withOffsets = day.rows.filter { (labels[$0.offsetMinutes] ?? "").contains("GMT") }
        let repeatedRows = day.rows.filter(\.repeatedWallHour)
        let texts = withOffsets.compactMap { labels[$0.offsetMinutes] }
        let sevens = texts.filter { $0.hasSuffix("GMT\u{2212}7") }
        let eights = texts.filter { $0.hasSuffix("GMT\u{2212}8") }
        let plainRows = day.rows.filter { !(labels[$0.offsetMinutes] ?? "").contains("GMT") }
        let plainMatches = plainRows.map { labels[$0.offsetMinutes] == $0.label }
        #expect(withOffsets.count == 2 && repeatedRows.count == 1)
        #expect(sevens.count == 1 && eights.count == 1)
        #expect(plainMatches == [Bool](repeating: true, count: plainRows.count))
    }

    @Test func anOrdinaryDayAndASpringForwardDayHaveNoOffsetsInTheGutter() throws {
        let ordinary = try #require(DayGridLayout.make(date: "2027-06-10", timeZoneId: zone, items: [], blocks: []))
        let spring = try #require(DayGridLayout.make(date: "2027-03-14", timeZoneId: zone, items: [], blocks: []))
        let ordinaryLabels = try #require(GutterLabels.labels(for: ordinary.rows, timeZoneId: zone))
        let springLabels = try #require(GutterLabels.labels(for: spring.rows, timeZoneId: zone))
        let ordinaryWithOffset = ordinaryLabels.values.filter { $0.contains("GMT") }
        let springWithOffset = springLabels.values.filter { $0.contains("GMT") }
        #expect(ordinaryWithOffset.isEmpty)
        #expect(springWithOffset.isEmpty)
    }

    @Test func aGutterWhoseRepeatedRowsDoNotPairUpIsRefusedSoTheScreenFallsBackToTheList() throws {
        let day = try foldDay()
        let withoutFirst = day.rows.filter { !$0.repeatedWallHour }
        let unknownZone = GutterLabels.labels(for: day.rows, timeZoneId: "Not/AZone")
        let broken = GutterLabels.labels(for: withoutFirst, timeZoneId: zone)
        let whole = GutterLabels.labels(for: day.rows, timeZoneId: zone)
        #expect(unknownZone == nil)
        #expect(broken == nil)
        #expect(whole != nil)
    }
}
