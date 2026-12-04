import Foundation
import Testing
@testable import VamoKit

struct DayGridLayoutTests {
    private typealias D = CalendarTestData
    private let normal = "2026-12-07"

    private func layout(_ date: String, items: [CalendarItem] = [], blocks: [CalendarBlock]? = []) throws -> DayGridLayout {
        try #require(DayGridLayout.make(date: date, timeZoneId: D.zoneId, items: items, blocks: blocks))
    }

    @Test func anOrdinaryDayHasTheDefaultSevenToNineWindowAndPlacesItemsByElapsedMinutes() throws {
        let lesson = try D.item("a", D.at(normal, 10), D.at(normal, 11, 30))
        let shown = try layout(normal, items: [lesson])
        #expect(shown.dayLengthMinutes == 1440 && shown.windowStartMinutes == 420 && shown.windowEndMinutes == 1260 && shown.windowMinutes == 840)
        #expect(shown.rows.count == 14 && shown.rows.first?.label == "7 AM" && shown.rows.last?.label == "8 PM" && shown.rows.contains { $0.label == "12 PM" })
        #expect(shown.rows.allSatisfy { !$0.repeatedWallHour })
        let entry = try #require(shown.entries.first)
        #expect(entry.topMinutes == 180 && entry.heightMinutes == 90 && entry.column == 0 && entry.columnCount == 1 && !entry.clippedStart && !entry.clippedEnd)
        #expect(entry.id == "item:a" && entry.kind == .booked && entry.visibleLabel == "Private lesson" && entry.accessibilityLabel == "Private lesson, 10 – 11 AM")
        #expect(shown.busyKnown && shown.outsideDay == 0)
    }

    @Test func theWindowGrowsByWholeHoursToKeepEarlyAndLateItemsVisible() throws {
        let early = try D.item("early", D.at(normal, 5, 30), D.at(normal, 6, 15))
        let late = try D.item("late", D.at(normal, 22, 10), D.at(normal, 23, 20))
        let shown = try layout(normal, items: [early, late])
        #expect(shown.windowStartMinutes == 300 && shown.windowEndMinutes == 1440)
        #expect(shown.rows.first?.label == "5 AM" && shown.rows.last?.label == "11 PM")
        let tops = shown.entries.map(\.topMinutes)
        #expect(tops == [30, 1030] && shown.entries.map(\.heightMinutes) == [45, 70])
        #expect(shown.entries.allSatisfy { $0.topMinutes >= 0 && $0.topMinutes + $0.heightMinutes <= shown.windowMinutes })
    }

    @Test func springForwardIsATwentyThreeHourDayWithoutATwoAMRowAndElapsedHeights() throws {
        let date = "2026-03-08"
        let item = try D.item("dst", D.utc("2026-03-08T09:30:00.000Z"), D.utc("2026-03-08T10:30:00.000Z"), timeText: "1:30 – 3:30 AM")
        let shown = try layout(date, items: [item])
        #expect(shown.dayLengthMinutes == 1380)
        #expect(shown.windowStartMinutes == 60)
        #expect(shown.rows.prefix(3).map(\.label) == ["1 AM", "3 AM", "4 AM"])
        #expect(!shown.rows.contains { $0.label == "2 AM" } && shown.rows.allSatisfy { !$0.repeatedWallHour })
        let entry = try #require(shown.entries.first)
        #expect(entry.topMinutes == 30 && entry.heightMinutes == 60)
        #expect(shown.rows.last?.label == "8 PM")
    }

    @Test func fallBackIsATwentyFiveHourDayWithTwoOneAMRowsTheSecondMarkedRepeated() throws {
        let date = "2026-11-01"
        let item = try D.item("dst", D.utc("2026-11-01T07:30:00.000Z"), D.utc("2026-11-01T10:30:00.000Z"), timeText: "12:30 – 2:30 AM")
        let shown = try layout(date, items: [item])
        #expect(shown.dayLengthMinutes == 1500 && shown.windowStartMinutes == 0)
        #expect(shown.rows.prefix(4).map(\.label) == ["12 AM", "1 AM", "1 AM", "2 AM"])
        #expect(shown.rows.prefix(4).map(\.repeatedWallHour) == [false, false, true, false])
        #expect(shown.rows[1].start < shown.rows[2].start && shown.rows[2].start.timeIntervalSince(shown.rows[1].start) == 3600)
        let entry = try #require(shown.entries.first)
        #expect(entry.topMinutes == 30 && entry.heightMinutes == 180)
        #expect(shown.windowEndMinutes == 1320 && shown.rows.last?.offsetMinutes == 1260 && shown.rows.last?.label == "8 PM")
    }

    @Test func itemsCrossingMidnightAreClippedToTheDayAndOthersOutsideAreCountedNotDrawn() throws {
        let next = try D.item("next", D.at(normal, 23), D.at("2026-12-08", 1))
        let previous = try D.item("previous", D.at("2026-12-06", 22), D.at(normal, 2))
        let outside = try D.item("outside", D.at("2026-12-08", 10), D.at("2026-12-08", 11))
        let endsAtMidnight = try D.item("ended", D.at("2026-12-06", 22), D.at(normal, 0))
        let shown = try layout(normal, items: [next, previous, outside, endsAtMidnight])
        #expect(shown.outsideDay == 2)
        let byId = Dictionary(uniqueKeysWithValues: shown.entries.map { ($0.sourceId, $0) })
        #expect(Set(byId.keys) == ["next", "previous"])
        #expect(byId["next"]?.clippedEnd == true && byId["next"]?.clippedStart == false && byId["next"]?.heightMinutes == 60)
        #expect(byId["previous"]?.clippedStart == true && byId["previous"]?.topMinutes == 0 && byId["previous"]?.heightMinutes == 120)
        #expect(shown.windowStartMinutes == 0 && shown.windowEndMinutes == 1440 && shown.rows.count == 24)
    }

    @Test func overlappingItemsShareColumnsPerClusterAndTouchingItemsDoNot() throws {
        let a = try D.item("a", D.at(normal, 10), D.at(normal, 12))
        let b = try D.item("b", D.at(normal, 11), D.at(normal, 13))
        let c = try D.item("c", D.at(normal, 12), D.at(normal, 14))
        let d = try D.item("d", D.at(normal, 15), D.at(normal, 16))
        let shown = try layout(normal, items: [d, c, b, a])
        let byId = Dictionary(uniqueKeysWithValues: shown.entries.map { ($0.sourceId, $0) })
        #expect(byId["a"]?.column == 0 && byId["b"]?.column == 1 && byId["c"]?.column == 0 && byId["d"]?.column == 0)
        #expect(byId["a"]?.columnCount == 2 && byId["b"]?.columnCount == 2 && byId["c"]?.columnCount == 2 && byId["d"]?.columnCount == 1)
        #expect(shown.entries.map(\.sourceId) == ["a", "b", "c", "d"])

        let e = try D.item("e", D.at(normal, 10), D.at(normal, 12))
        let f = try D.item("f", D.at(normal, 10, 30), D.at(normal, 11, 30))
        let g = try D.item("g", D.at(normal, 11), D.at(normal, 12))
        let triple = try layout(normal, items: [e, f, g])
        #expect(triple.entries.map(\.column) == [0, 1, 2] && triple.entries.allSatisfy { $0.columnCount == 3 })

        let h = try D.item("h", D.at(normal, 8), D.at(normal, 9))
        let i = try D.item("i", D.at(normal, 9), D.at(normal, 10))
        let touching = try layout(normal, items: [h, i])
        #expect(touching.entries.map(\.column) == [0, 0] && touching.entries.allSatisfy { $0.columnCount == 1 })

        let first = try D.item("same-1", D.at(normal, 14), D.at(normal, 15))
        let second = try D.item("same-2", D.at(normal, 14), D.at(normal, 15))
        let swapped = try layout(normal, items: [second, first])
        #expect(swapped.entries.map(\.sourceId) == ["same-1", "same-2"] && swapped.entries.map(\.column) == [0, 1])
    }

    @Test func aZeroOrTinyItemGetsTheMinimumVisualHeightWithoutLeavingTheDay() throws {
        let zero = try D.item("zero", D.at(normal, 10), D.at(normal, 10))
        let tiny = try D.item("tiny", D.at(normal, 12), D.at(normal, 12, 5))
        let atEnd = try D.item("end", D.at(normal, 23, 55), D.at("2026-12-08", 0))
        let shown = try layout(normal, items: [zero, tiny, atEnd])
        let byId = Dictionary(uniqueKeysWithValues: shown.entries.map { ($0.sourceId, $0) })
        #expect(byId["zero"]?.heightMinutes == DayGridLayout.minimumVisualMinutes && byId["tiny"]?.heightMinutes == 15)
        #expect(byId["end"]?.heightMinutes == 5)
        let midnightZero = try D.item("midnight", D.at(normal, 0), D.at(normal, 0))
        #expect(try layout(normal, items: [midnightZero]).entries.count == 1)
    }

    @Test func busyBlocksAreDrawnWithTheNeutralLabelAndNeverTheNoteInVisibleOrAccessibilityText() throws {
        let once = try D.block("blk_1", D.at(normal, 16), D.at(normal, 17), note: "Dentist")
        let weekly = try D.block("blk_2", D.at(normal, 18), D.at(normal, 19), note: "Dentist follow-up", weekly: true, timeText: "6 – 7 PM")
        let plain = try D.block("blk_3", D.at(normal, 12), D.at(normal, 13))
        #expect(once.title == "Dentist" && weekly.note == "Dentist follow-up")
        let shown = try layout(normal, blocks: [once, weekly, plain])
        let busy = shown.entries.filter { $0.kind == .busy }
        #expect(busy.count == 3 && busy.allSatisfy { $0.visibleLabel == "Busy" })
        let byId = Dictionary(uniqueKeysWithValues: busy.map { ($0.sourceId, $0) })
        #expect(byId["blk_1"]?.accessibilityLabel == "Busy, 4 – 5 PM")
        #expect(byId["blk_2"]?.accessibilityLabel == "Busy, 6 – 7 PM, Every week")
        #expect(byId["blk_3"]?.accessibilityLabel == "Busy, 4 – 5 PM")
        for entry in shown.entries {
            let strings = Mirror(reflecting: entry).children.compactMap { $0.value as? String }
            #expect(!strings.contains { $0.contains("Dentist") || $0.contains("follow-up") || $0.contains("Blocked") }, "\(entry.id)")
        }
        #expect(!String(describing: shown).contains("Dentist"))
        #expect(Set(busy.map(\.id)).count == 3)
    }

    @Test func unknownBusyIsNotKnownEmptyAndKnownEmptyIsNotUnknown() throws {
        let lesson = try D.item("a", D.at(normal, 10), D.at(normal, 11))
        let unknown = try layout(normal, items: [lesson], blocks: nil)
        let empty = try layout(normal, items: [lesson], blocks: [])
        #expect(!unknown.busyKnown && empty.busyKnown)
        #expect(unknown.entries == empty.entries)
    }

    @Test func cancelledItemsStayVisibleAndFlaggedAndInvalidInputsProduceNoLayout() throws {
        let gone = try D.item("gone", D.at(normal, 10), D.at(normal, 11), cancelled: true)
        let shown = try layout(normal, items: [gone])
        #expect(shown.entries.count == 1 && shown.entries[0].cancelled)
        for bad in ["2026-02-30", "2026-12-7", "", "07-12-2026", "2026-13-01"] {
            #expect(DayGridLayout.make(date: bad, timeZoneId: D.zoneId, items: [], blocks: []) == nil, "\(bad)")
        }
        #expect(DayGridLayout.make(date: normal, timeZoneId: "Not/AZone", items: [], blocks: []) == nil)
    }

    @Test func theSameInstantsLaidOutInAnotherTimeZoneMoveWithTheProvidersWallClock() throws {
        let instantStart = D.utc("2026-12-07T18:00:00.000Z")
        let instantEnd = D.utc("2026-12-07T19:00:00.000Z")
        let item = try D.item("a", instantStart, instantEnd)
        let la = try layout(normal, items: [item])
        let tokyo = try #require(DayGridLayout.make(date: "2026-12-08", timeZoneId: "Asia/Tokyo", items: [item], blocks: []))
        #expect(la.entries[0].topMinutes == 180 && la.windowStartMinutes == 420)
        #expect(tokyo.windowStartMinutes == 180 && tokyo.entries[0].topMinutes == 0 && tokyo.entries[0].heightMinutes == 60 && tokyo.rows.first?.label == "3 AM")
        #expect(tokyo.timeZoneId == "Asia/Tokyo" && tokyo.dayLengthMinutes == 1440)
    }
}
