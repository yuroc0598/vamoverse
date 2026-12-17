import Foundation
import Testing
@testable import VamoKit

struct DayGridMetricsTests {
    private func layout(_ date: String, zone: String, items: [CalendarItem] = [], blocks: [GridBusyBlock]? = []) throws -> DayGridLayout {
        try #require(DayGridLayout.make(date: date, timeZoneId: zone, items: items, blocks: blocks))
    }

    private func block(_ id: String, _ start: String, _ end: String) -> GridBusyBlock {
        let formatter = ISO8601DateFormatter()
        let from = formatter.date(from: start) ?? Date(timeIntervalSince1970: 0)
        let to = formatter.date(from: end) ?? Date(timeIntervalSince1970: 0)
        return GridBusyBlock(id: id, startsAt: from, endsAt: to, timeText: "", weekly: false, repeatText: nil)
    }

    @Test func theContentHeightIsTheWindowInHoursTimesTheHourHeight() throws {
        let day = try layout("2026-06-10", zone: "America/Los_Angeles")
        let metrics = DayGridMetrics(layout: day)
        let hours = Double(day.windowMinutes) / 60
        #expect(metrics.contentHeight == hours * DayGridMetrics.defaultHourHeight)
        #expect(metrics.rows.count == day.rows.count)
        #expect(metrics.y(minutes: 60) == DayGridMetrics.defaultHourHeight)
    }

    @Test func eachHourRowOwnsExactlyItsHourHeightOfYAndTheLastRowEndsAtTheNextRowOrTheDay() throws {
        let day = try layout("2026-06-10", zone: "America/Los_Angeles")
        let metrics = DayGridMetrics(layout: day)
        let first = metrics.rowIndex(atY: 0)
        let insideFirst = metrics.rowIndex(atY: metrics.hourHeight - 0.01)
        let second = metrics.rowIndex(atY: metrics.hourHeight)
        let belowContent = metrics.rowIndex(atY: metrics.contentHeight)
        let above = metrics.rowIndex(atY: -1)
        let notANumber = metrics.rowIndex(atY: .nan)
        #expect(first == 0 && insideFirst == 0 && second == 1)
        #expect(belowContent == nil && above == nil && notANumber == nil)
        let firstSlot = try #require(metrics.slot(atRow: 0))
        let secondSlot = try #require(metrics.slot(atRow: 1))
        #expect(firstSlot.end == secondSlot.start)
        #expect(firstSlot.end.timeIntervalSince(firstSlot.start) == 3600)
        let lastIndex = metrics.rows.count - 1
        let last = try #require(metrics.slot(atRow: lastIndex))
        #expect(last.end <= metrics.dayEnd && last.end > last.start)
        #expect(metrics.slot(atRow: -1) == nil && metrics.slot(atRow: metrics.rows.count) == nil)
    }

    @Test func theRepeatedHourOfAFallBackDayHasTwoDistinctSlotsAndKeepsEveryInstant() throws {
        let widening = [block("fold", "2026-11-01T08:30:00Z", "2026-11-01T09:30:00Z")]
        let day = try layout("2026-11-01", zone: "America/Los_Angeles", blocks: widening)
        let metrics = DayGridMetrics(layout: day)
        let formatter = ISO8601DateFormatter()
        let firstOne = formatter.date(from: "2026-11-01T08:00:00Z") ?? Date(timeIntervalSince1970: 0)
        let secondOne = formatter.date(from: "2026-11-01T09:00:00Z") ?? Date(timeIntervalSince1970: 0)
        let indexFirst = metrics.rows.firstIndex { $0.start == firstOne }
        let indexSecond = metrics.rows.firstIndex { $0.start == secondOne }
        #expect(indexFirst != nil && indexSecond != nil)
        if let a = indexFirst, let b = indexSecond {
            #expect(b == a + 1)
            #expect(metrics.slotTop(atRow: b) - metrics.slotTop(atRow: a) == metrics.hourHeight)
            #expect(metrics.rows[a].label == metrics.rows[b].label)
            let slotA = metrics.slot(atRow: a)
            let slotB = metrics.slot(atRow: b)
            #expect(slotA?.start == firstOne && slotB?.start == secondOne)
            #expect(slotA?.end == slotB?.start)
        }
    }

    @Test func aBusyBlockCoversItsSlotsAndOnlyTheUncoveredFutureSlotsAreEmpty() throws {
        let busy = [block("b1", "2026-06-10T17:00:00Z", "2026-06-10T19:00:00Z")]
        let day = try layout("2026-06-10", zone: "America/Los_Angeles", blocks: busy)
        let metrics = DayGridMetrics(layout: day)
        let formatter = ISO8601DateFormatter()
        let morning = formatter.date(from: "2026-06-10T00:00:00Z") ?? Date(timeIntervalSince1970: 0)
        let empty = metrics.emptySlots(entries: day.entries, now: morning, timeZoneId: "America/Los_Angeles")
        let starts = Set(empty.map { $0.start })
        let covered = [formatter.date(from: "2026-06-10T17:00:00Z"), formatter.date(from: "2026-06-10T18:00:00Z")].compactMap { $0 }
        let free = [formatter.date(from: "2026-06-10T16:00:00Z"), formatter.date(from: "2026-06-10T19:00:00Z")].compactMap { $0 }
        let freeStartsPresent = free.map { starts.contains($0) }
        let wellFormed = empty.map { $0.kind == .empty && $0.id == nil && $0.end > $0.start }
        #expect(covered.count == 2 && free.count == 2)
        #expect(starts.isDisjoint(with: covered))
        #expect(freeStartsPresent == [true, true])
        #expect(wellFormed == [Bool](repeating: true, count: empty.count))
    }

    @Test func aSlotThatHasAlreadyEndedIsNeverOfferedAndBookingFollowsTheStartCutoff() throws {
        let day = try layout("2026-06-10", zone: "America/Los_Angeles")
        let metrics = DayGridMetrics(layout: day)
        let formatter = ISO8601DateFormatter()
        let midSlot = formatter.date(from: "2026-06-10T18:30:00Z") ?? Date(timeIntervalSince1970: 0)
        let cutoff = GridLiveness.cutoff(after: midSlot, timeZoneId: "America/Los_Angeles")
        let empty = metrics.emptySlots(entries: day.entries, now: midSlot, timeZoneId: "America/Los_Angeles")
        let startsAtOrAfterCutoff = !empty.map { $0.start >= cutoff }.contains(false)
        let hasCurrent = empty.contains { $0.start <= midSlot && midSlot < $0.end }
        let afterTheDay = metrics.emptySlots(entries: day.entries, now: day.dayEnd, timeZoneId: "America/Los_Angeles")
        #expect(startsAtOrAfterCutoff && !hasCurrent)
        #expect(afterTheDay.isEmpty)
    }


    @Test func aBusyBlockThatOnlyTouchesASlotEdgeDoesNotCoverIt() throws {
        let touching = [block("edge", "2026-06-10T16:00:00Z", "2026-06-10T17:00:00Z")]
        let day = try layout("2026-06-10", zone: "America/Los_Angeles", blocks: touching)
        let metrics = DayGridMetrics(layout: day)
        let formatter = ISO8601DateFormatter()
        let before = formatter.date(from: "2026-06-09T00:00:00Z") ?? Date(timeIntervalSince1970: 0)
        let empty = metrics.emptySlots(entries: day.entries, now: before, timeZoneId: "America/Los_Angeles")
        let nextHour = formatter.date(from: "2026-06-10T17:00:00Z") ?? Date(timeIntervalSince1970: 0)
        let thatHour = formatter.date(from: "2026-06-10T16:00:00Z") ?? Date(timeIntervalSince1970: 0)
        let starts = Set(empty.map { $0.start })
        #expect(starts.contains(nextHour))
        #expect(!starts.contains(thatHour))
    }

    @Test func aTinyEntryKeepsAReadableMinimumHeightAndAFullEntryScalesWithTime() throws {
        let tiny = [block("tiny", "2026-06-10T18:00:00Z", "2026-06-10T18:10:00Z")]
        let long = [block("long", "2026-06-10T18:00:00Z", "2026-06-10T20:00:00Z")]
        let tinyDay = try layout("2026-06-10", zone: "America/Los_Angeles", blocks: tiny)
        let longDay = try layout("2026-06-10", zone: "America/Los_Angeles", blocks: long)
        let tinyFrame = DayGridMetrics(layout: tinyDay).frame(for: try #require(tinyDay.entries.first))
        let longFrame = DayGridMetrics(layout: longDay).frame(for: try #require(longDay.entries.first))
        #expect(tinyFrame.height >= DayGridMetrics.minimumEntryHeight)
        #expect(longFrame.height == 2 * DayGridMetrics.defaultHourHeight)
        #expect(longFrame.top == DayGridMetrics(layout: longDay).y(minutes: longDay.entries[0].topMinutes))
    }

    @Test func compactWeekBlocksUnder90MinutesDropTheTimeLine() {
        let week = 34.0
        #expect(DayGridMetrics.hidesTime(heightMinutes: 30, hourHeight: week))
        #expect(DayGridMetrics.hidesTime(heightMinutes: 45, hourHeight: week))
        #expect(DayGridMetrics.hidesTime(heightMinutes: 60, hourHeight: week))
        #expect(DayGridMetrics.hidesTime(heightMinutes: 89, hourHeight: week))
        #expect(!DayGridMetrics.hidesTime(heightMinutes: 120, hourHeight: week))
        #expect(!DayGridMetrics.hidesTime(heightMinutes: 120, hourHeight: DayGridMetrics.defaultHourHeight))
    }
}
