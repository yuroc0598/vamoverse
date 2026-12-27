import Foundation
import Testing
@testable import VamoKit

struct DayGridLayoutTests {
    private typealias D = CalendarTestData
    private typealias P = AvailabilityPayloads
    private let normal = "2026-12-07"

    private func layout(_ date: String, items: [CalendarItem] = [], blocks: [CalendarBlock]? = []) throws -> DayGridLayout {
        try #require(DayGridLayout.make(date: date, timeZoneId: D.zoneId, items: items, blocks: blocks.map { $0.map { GridBusyBlock($0) } }))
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
        #expect(shown.busyKnown && shown.booked == LayerFit(total: 1, outside: 0, invalid: 0) && shown.busy == LayerFit(total: 0, outside: 0, invalid: 0))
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
        #expect(shown.booked == LayerFit(total: 4, outside: 2, invalid: 0) && shown.booked.status == .partial && shown.busy.status == .ok)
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

    @Test func aTinyItemGetsTheMinimumVisualHeightWithoutLeavingTheDay() throws {
        let tiny = try D.item("tiny", D.at(normal, 12), D.at(normal, 12, 5))
        let atEnd = try D.item("end", D.at(normal, 23, 55), D.at("2026-12-08", 0))
        let shown = try layout(normal, items: [tiny, atEnd])
        let byId = Dictionary(uniqueKeysWithValues: shown.entries.map { ($0.sourceId, $0) })
        #expect(byId["tiny"]?.heightMinutes == DayGridLayout.minimumVisualMinutes && byId["end"]?.heightMinutes == 5)
        #expect(shown.booked.status == .ok && shown.booked.invalid == 0)
    }

    @Test func zeroLengthReversedAndNonFiniteSpansAreUnusableForBookedAndBusyAndCountedPerLayer() throws {
        let zero = try D.item("zero", D.at(normal, 10), D.at(normal, 10))
        let reversed = try D.item("reversed", D.at(normal, 12), D.at(normal, 11))
        let good = try D.item("good", D.at(normal, 14), D.at(normal, 15))
        let zeroBusy = try D.block("blk_zero", D.at(normal, 16), D.at(normal, 16))
        let reversedBusy = try D.block("blk_rev", D.at(normal, 18), D.at(normal, 17))
        let goodBusy = try D.block("blk_good", D.at(normal, 19), D.at(normal, 20))
        let shown = try layout(normal, items: [zero, reversed, good], blocks: [zeroBusy, reversedBusy, goodBusy])
        #expect(shown.entries.map(\.sourceId) == ["good", "blk_good"])
        #expect(shown.booked == LayerFit(total: 3, outside: 0, invalid: 2) && shown.booked.status == .invalid)
        #expect(shown.busy == LayerFit(total: 3, outside: 0, invalid: 2) && shown.busy.status == .invalid)
        let midnightZero = try D.item("midnight", D.at(normal, 0), D.at(normal, 0))
        let onlyInvalid = try layout(normal, items: [midnightZero])
        #expect(onlyInvalid.entries.isEmpty && onlyInvalid.booked.status == .invalid)
        let nonFinite = GridBusyBlock(id: "blk_nan", startsAt: Date(timeIntervalSince1970: .nan), endsAt: D.at(normal, 10), timeText: "x", weekly: false, repeatText: nil)
        let infinite = GridBusyBlock(id: "blk_inf", startsAt: D.at(normal, 10), endsAt: Date(timeIntervalSince1970: .infinity), timeText: "x", weekly: false, repeatText: nil)
        let withBad = try #require(DayGridLayout.make(date: normal, timeZoneId: D.zoneId, items: [], blocks: [nonFinite, infinite]))
        #expect(withBad.entries.isEmpty && withBad.busy == LayerFit(total: 2, outside: 0, invalid: 2))
    }

    @Test func eachLayerIsClassifiedSeparatelyAsOkMismatchPartialOrInvalid() throws {
        let inside = try D.item("in", D.at(normal, 10), D.at(normal, 11))
        let other = try D.item("other", D.at("2026-12-09", 10), D.at("2026-12-09", 11))
        let busyInside = try D.block("blk_in", D.at(normal, 12), D.at(normal, 13))
        let busyOther = try D.block("blk_out", D.at("2026-12-09", 12), D.at("2026-12-09", 13))
        let shown = try layout(normal, items: [inside, other], blocks: [busyOther])
        #expect(shown.booked.status == .partial && shown.busy.status == .mismatch)
        let swapped = try layout(normal, items: [other], blocks: [busyInside, busyOther])
        #expect(swapped.booked.status == .mismatch && swapped.busy.status == .partial)
        let clean = try layout(normal, items: [inside], blocks: [busyInside])
        #expect(clean.booked.status == .ok && clean.busy.status == .ok)
        let empty = try layout(normal)
        #expect(empty.booked == LayerFit(total: 0, outside: 0, invalid: 0) && empty.booked.status == .ok && empty.busy.status == .ok)
        let unknownBusy = try layout(normal, items: [inside], blocks: nil)
        #expect(unknownBusy.busy.status == .ok && !unknownBusy.busyKnown)
        #expect(LayerFit(total: 2, outside: 1, invalid: 1).status == .invalid && LayerFit(total: 2, outside: 2, invalid: 0).status == .mismatch)
        #expect(LayerFit(total: 3, outside: 1, invalid: 0).drawn == 2)
    }

    @Test func genuineMidnightOverlapsClipAndAreNeverCountedAsOutside() throws {
        let intoNext = try D.item("into-next", D.at(normal, 23), D.at("2026-12-08", 2))
        let fromPrevious = try D.item("from-previous", D.at("2026-12-06", 23), D.at(normal, 1))
        let busyInto = try D.block("blk_into", D.at(normal, 22), D.at("2026-12-08", 1))
        let shown = try layout(normal, items: [intoNext, fromPrevious], blocks: [busyInto])
        #expect(shown.booked == LayerFit(total: 2, outside: 0, invalid: 0) && shown.busy == LayerFit(total: 1, outside: 0, invalid: 0))
        let byId = Dictionary(uniqueKeysWithValues: shown.entries.map { ($0.sourceId, $0) })
        #expect(byId["into-next"]?.clippedEnd == true && byId["from-previous"]?.clippedStart == true && byId["blk_into"]?.clippedEnd == true)
    }

    @Test func onlyDaysOfTwentyThreeToTwentyFiveWholeHoursHaveAFrameAndOthersHaveNoLayout() throws {
        let supported: [(String, String, Int)] = [("2026-12-07", D.zoneId, 1440), ("2026-03-08", D.zoneId, 1380), ("2026-11-01", D.zoneId, 1500), ("2026-12-07", "Asia/Tokyo", 1440)]
        for (date, zone, minutes) in supported {
            let frame = try #require(DayFrame.make(date: date, timeZoneId: zone))
            #expect(frame.lengthMinutes == minutes && frame.isSupported, "\(date) \(zone)")
            #expect(DayGridLayout.make(date: date, timeZoneId: zone, items: [], blocks: []) != nil, "\(date) \(zone)")
        }
        let halfHour: [(String, Int)] = [("2026-10-04", 1410), ("2026-04-05", 1470)]
        for (date, minutes) in halfHour {
            let frame = try #require(DayFrame.make(date: date, timeZoneId: "Australia/Lord_Howe"))
            #expect(frame.lengthMinutes == minutes && !frame.isSupported, "\(date)")
            #expect(DayGridLayout.make(date: date, timeZoneId: "Australia/Lord_Howe", items: [], blocks: []) == nil, "\(date)")
        }
        let ordinaryLordHowe = try #require(DayFrame.make(date: "2026-12-07", timeZoneId: "Australia/Lord_Howe"))
        #expect(ordinaryLordHowe.isSupported)
        #expect(DayFrame.make(date: "2026-12-07", timeZoneId: "Not/AZone") == nil && DayFrame.make(date: "2026-02-30", timeZoneId: D.zoneId) == nil)
        #expect(!DayFrame(start: Date(), end: Date(), lengthMinutes: 1379).isSupported && !DayFrame(start: Date(), end: Date(), lengthMinutes: 1501).isSupported && !DayFrame(start: Date(), end: Date(), lengthMinutes: 1470).isSupported)
        #expect(DayFrame(start: Date(), end: Date(), lengthMinutes: 1380).isSupported && DayFrame(start: Date(), end: Date(), lengthMinutes: 1500).isSupported)
        for whole in [1320, 1560, 1620, 60, 2880] { #expect(!DayFrame(start: Date(), end: Date(), lengthMinutes: whole).isSupported, "\(whole)") }
        for whole in [1380, 1440, 1500] { #expect(DayFrame(start: Date(), end: Date(), lengthMinutes: whole).isSupported, "\(whole)") }
        #expect(DayFrame.supportedMinutes == 1380...1500)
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

    @Test func enormousFiniteDatesNeverTrapAndKeepTheirClassification() throws {
        let huge = Date(timeIntervalSince1970: 1.0e30)
        let hugeNegative = Date(timeIntervalSince1970: -1.0e30)
        let spanningEverything = GridBusyBlock(id: "blk_all", startsAt: hugeNegative, endsAt: huge, timeText: "all", weekly: false, repeatText: nil)
        let farFuture = GridBusyBlock(id: "blk_far", startsAt: huge, endsAt: Date(timeIntervalSince1970: 2.0e30), timeText: "far", weekly: false, repeatText: nil)
        let farPast = GridBusyBlock(id: "blk_past", startsAt: Date(timeIntervalSince1970: -2.0e30), endsAt: hugeNegative, timeText: "past", weekly: false, repeatText: nil)
        let shown = try #require(DayGridLayout.make(date: normal, timeZoneId: D.zoneId, items: [], blocks: [spanningEverything, farFuture, farPast]))
        #expect(shown.busy == LayerFit(total: 3, outside: 2, invalid: 0) && shown.busy.status == .partial)
        let entry = try #require(shown.entries.first)
        #expect(shown.entries.count == 1 && entry.sourceId == "blk_all" && entry.clippedStart && entry.clippedEnd)
        #expect(shown.windowStartMinutes == 0 && shown.windowEndMinutes == 1440 && entry.topMinutes == 0 && entry.heightMinutes == 1440)
        let nan = GridBusyBlock(id: "blk_nan", startsAt: Date(timeIntervalSince1970: .nan), endsAt: huge, timeText: "x", weekly: false, repeatText: nil)
        let ids = try #require(DayGridLayout.make(date: normal, timeZoneId: D.zoneId, items: [], blocks: [nan, spanningEverything]))
        #expect(ids.busy.invalid == 1 && ids.entries.map(\.sourceId) == ["blk_all"])
    }

    @Test func anOccupiedSpanLinksASessionContainedInsideItEvenWithoutExactBounds() throws {
        let f = P.frame(normal)
        let read = try P.decode(P.read(days: [P.day(normal, occurrences: [P.occurrence("r:lnk@\(normal)", recurrence: "once", source: (P.at(normal, 9), P.at(normal, 12)), fragments: [P.fragment("frag_lnk", P.at(normal, 9), P.at(normal, 12))])], occupied: [P.occupied(P.at(normal, 9), P.at(normal, 12), day: f)])]))
        guard case .known(let day)? = read.state(for: normal) else { Issue.record("expected known"); return }
        let maya = try D.item("ses_maya", D.at(normal, 9, 30), D.at(normal, 10, 30), title: "Maya")
        let sources = CalendarModel.sources(day: day, items: [maya])
        let occupied = try #require(sources.first { $0.kind == .occupied })
        #expect(occupied.sourceId == "ses_maya" && occupied.visible == "Maya")
        let other = try D.item("ses_b", D.at(normal, 10, 45), D.at(normal, 11, 30), title: "Bo")
        let ambiguous = CalendarModel.sources(day: day, items: [maya, other])
        #expect(ambiguous.first { $0.kind == .occupied }?.sourceId == "")
    }

    @Test func aWaitingMoveEmitsAProposalEntryAndSkipsCoverage() throws {
        let f = P.frame(normal)
        let read = try P.decode(P.read(days: [P.day(normal, occurrences: [], occupied: [P.occupied(D.at(normal, 11), D.at(normal, 12, 30), day: f)])]))
        guard case .known(let day)? = read.state(for: normal) else { Issue.record("expected known"); return }
        var old = try D.item("ses_sat", D.at(normal, 11), D.at(normal, 12, 30), title: "Saturday Match Play")
        var current = CalendarPendingMove()
        current.which = "current"
        current.changes = ["time"]
        old.pendingMove = current
        var twin = try D.item("ses_sat#new", D.at(normal, 15), D.at(normal, 16, 30), title: "Saturday Match Play")
        var proposed = CalendarPendingMove()
        proposed.which = "new"
        proposed.changes = ["time"]
        twin.pendingMove = proposed
        let sources = CalendarModel.sources(day: day, items: [old, twin])
        let occupied = try #require(sources.first { $0.kind == .occupied && $0.sourceId == "ses_sat" })
        #expect(occupied.pendingMove?.hasTimeChange == true)
        let proposal = try #require(sources.first { $0.id == "proposal:ses_sat#new" })
        #expect(proposal.kind == .occupied && proposal.sourceId == "ses_sat#new" && proposal.pendingMove?.isNewTime == true)
        #expect(CalendarModel.uncoveredItems([old, twin], occupied: day.occupied, frame: f) == 0)
    }

    @Test func pastAvailableOccurrencesAreNotLiveButEverythingElseDraws() {
        let zone = D.zoneId
        let now = D.at("2026-12-07", 12)
        #expect(!GridLiveness.isLive(kind: .available, start: D.at("2026-12-06", 10), end: D.at("2026-12-06", 11), timeZoneId: zone, now: now))
        #expect(!GridLiveness.isLive(kind: .available, start: D.at("2026-12-07", 10), end: D.at("2026-12-07", 11), timeZoneId: zone, now: now), "10 AM already ended")
        #expect(GridLiveness.isLive(kind: .available, start: D.at("2026-12-07", 11), end: D.at("2026-12-07", 13), timeZoneId: zone, now: now), "running free time still shows")
        #expect(GridLiveness.isLive(kind: .available, start: D.at("2026-12-07", 12, 30), end: D.at("2026-12-07", 13, 30), timeZoneId: zone, now: now), "12:30 sits on the rounded-up cutoff")
        #expect(GridLiveness.isLive(kind: .available, start: D.at("2026-12-07", 15), end: D.at("2026-12-07", 16), timeZoneId: zone, now: now))
        #expect(GridLiveness.isLive(kind: .available, start: D.at("2026-12-08", 10), end: D.at("2026-12-08", 11), timeZoneId: zone, now: now))
        #expect(!GridLiveness.isLive(kind: .available, start: D.at("2026-12-08", 10), end: D.at("2026-12-08", 10, 15), timeZoneId: zone, now: now), "a 15-minute cell never hosts a lesson")
        #expect(GridLiveness.isLive(kind: .booked, start: D.at("2026-12-06", 10), end: D.at("2026-12-06", 11), timeZoneId: zone, now: now))
        #expect(GridLiveness.isLive(kind: .busy, start: D.at("2026-12-06", 10), end: D.at("2026-12-06", 11), timeZoneId: zone, now: now))
        #expect(GridLiveness.isLive(kind: .occupied, start: D.at("2026-12-06", 10), end: D.at("2026-12-06", 11), timeZoneId: zone, now: now))
    }
}
