import Foundation
import Testing
@testable import VamoKit

struct WeekGridLayoutTests {
    private typealias P = AvailabilityPayloads
    private typealias D = CalendarTestData

    private func scope(_ start: String) -> CalendarScope { CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: start, view: .week) }

    private func weekRead(_ start: String, zone: String = P.zone, perDay: [String: P.JSON] = [:], recorded: String? = nil) throws -> AvailabilityRead {
        let dates = try #require(CivilDate.week(from: start))
        var json: P.JSON
        if let recorded {
            json = try #require(JSONSerialization.jsonObject(with: Data(recorded.utf8)) as? P.JSON)
        } else {
            json = P.read(days: [], zone: zone)
        }
        var existing = (json["days"] as? [P.JSON]) ?? []
        for date in dates where !existing.contains(where: { $0["date"] as? String == date }) { existing.append(perDay[date] ?? P.day(date, zone: zone)) }
        for index in existing.indices {
            if let date = existing[index]["date"] as? String, let override = perDay[date] { existing[index] = override }
            existing[index]["writable"] = true
        }
        json["days"] = existing.sorted { ($0["date"] as? String ?? "") < ($1["date"] as? String ?? "") }
        json["capabilities"] = ["create": ["allowed": true, "blockedBy": [String]()], "edit": ["allowed": true, "blockedBy": [String]()], "remove": ["allowed": true, "blockedBy": [String]()]] as P.JSON
        json["revision"] = 7
        return try P.decode(json)
    }

    private func week(_ start: String, timezone: String = P.zone) throws -> CalendarDays {
        let dates = try #require(CivilDate.week(from: start))
        let days = dates.map { date -> [String: Any] in ["date": date, "title": "Day", "isToday": false, "canAdd": false, "addStart": NSNull(), "emptyText": "Free", "items": [[String: Any]]()] }
        let root: [String: Any] = ["timezone": timezone, "today": start, "title": "Week", "days": days]
        return try VamoJSON.decoder().decode(CalendarDays.self, from: JSONSerialization.data(withJSONObject: root))
    }

    private func loaded(_ read: AvailabilityRead, start: String, timezone: String = P.zone) throws -> CalendarModel {
        var model = CalendarModel()
        let current = scope(start)
        let maybe = model.begin(scope: current, role: .private)
        let ticket = try #require(maybe)
        model.applyAvailability(read, ticket: ticket, current: current, cancelled: false)
        model.applyCalendar(try week(start, timezone: timezone), ticket: ticket, current: current, cancelled: false)
        return model
    }

    private func grid(_ model: CalendarModel) throws -> WeekGridLayout {
        guard case .grid(let layout) = model.renderWeek() else { Issue.record("expected a grid, got \(model.renderWeek())"); throw Missing() }
        return layout
    }

    private struct Missing: Error {}

    private func column(_ layout: WeekGridLayout, _ date: String) throws -> WeekColumn { try #require(layout.columns.first { $0.date == date }) }

    @Test func anOrdinaryWeekHasSevenSundayFirstColumnsOneFixedGutterAndWallClockPositions() throws {
        let monday = "2026-12-07"
        let f = P.frame(monday)
        let day = P.day(monday, occurrences: [P.occurrence("r:1@\(monday)", source: (P.at(monday, 10), P.at(monday, 12)), fragments: [P.fragment("frag_a", P.at(monday, 10), P.at(monday, 12))])],
                        busy: [P.busy("blk", P.at(monday, 13), P.at(monday, 14), day: f)], occupied: [P.occupied(P.at(monday, 15), P.at(monday, 16), day: f)])
        let layout = try grid(try loaded(try weekRead("2026-12-06", perDay: [monday: day]), start: "2026-12-06"))
        #expect(layout.dates == ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"] && layout.columns.map(\.weekday) == [0, 1, 2, 3, 4, 5, 6])
        #expect(layout.windowStartMinute == 420 && layout.windowEndMinute == 1260 && layout.gutter.count == 14 && layout.gutter.first?.label == "7 AM" && layout.gutter.last?.label == "8 PM")
        #expect(layout.gutter.map(\.wallMinute) == Array(stride(from: 420, to: 1260, by: 60)) && layout.timezone == P.zone && !layout.isStale)
        let entries = try column(layout, monday).entries
        let available = try #require(entries.first { $0.entry.kind == .available })
        let busy = try #require(entries.first { $0.entry.kind == .busy })
        let occupied = try #require(entries.first { $0.entry.kind == .occupied })
        #expect(available.topMinutes == 180 && available.heightMinutes == 120 && busy.topMinutes == 360 && busy.heightMinutes == 60 && occupied.topMinutes == 480 && occupied.heightMinutes == 60)
        #expect(entries.allSatisfy { $0.column == 0 && $0.columnCount == 1 && !$0.touchesRepeatedHour && !$0.wallDistorted } && available.entry.fragment?.fragmentId == "frag_a" && available.entry.start == P.at(monday, 10))
        let others = layout.columns.filter { $0.date != monday }
        #expect(others.allSatisfy { $0.entries.isEmpty && $0.kind == .ordinary && $0.slots.count == 14 && $0.slots.allSatisfy { $0.instants.count == 1 && $0.free } })
        let slots = try column(layout, monday).slots
        #expect(slots.map(\.free) == [true, true, true, false, false, true, false, true, false, true, true, true, true, true])
        #expect(slots.first?.instants == [P.at(monday, 7)] && layout.columns.allSatisfy { $0.day.controls == CalendarControls(create: .enabled, edit: .enabled, remove: .enabled) })
    }

    @Test func oneEarlyOrLateEntryWidensTheSharedGutterForEveryColumnAndEveryPositionStaysConsistent() throws {
        let monday = "2026-12-07", wednesday = "2026-12-09"
        let mf = P.frame(monday), wf = P.frame(wednesday)
        let early = P.day(wednesday, occupied: [P.occupied(P.at(wednesday, 5, 30), P.at(wednesday, 7), day: wf)])
        let late = P.day(monday, occurrences: [P.occurrence("r:1@\(monday)", source: (P.at(monday, 20), P.at(monday, 22)), fragments: [P.fragment("frag_l", P.at(monday, 20), P.at(monday, 21))])], busy: [P.busy("blk", P.at(monday, 21), P.at(monday, 22, 15), day: mf)])
        let layout = try grid(try loaded(try weekRead("2026-12-06", perDay: [wednesday: early, monday: late]), start: "2026-12-06"))
        #expect(layout.windowStartMinute == 300 && layout.windowEndMinute == 1380 && layout.gutter.first?.label == "5 AM" && layout.gutter.last?.label == "10 PM" && layout.gutter.count == 18)
        #expect(layout.columns.allSatisfy { $0.slots.count == 18 && $0.slots.first?.wallMinute == 300 })
        let earlyEntry = try #require(try column(layout, wednesday).entries.first)
        #expect(earlyEntry.topMinutes == 30 && earlyEntry.heightMinutes == 90)
        let lateEntries = try column(layout, monday).entries
        let fragment = try #require(lateEntries.first { $0.entry.kind == .available })
        let lateBusy = try #require(lateEntries.first { $0.entry.kind == .busy })
        #expect(fragment.topMinutes == 900 && fragment.heightMinutes == 60 && lateBusy.topMinutes == 960 && lateBusy.heightMinutes == 75 && lateEntries.allSatisfy { $0.columnCount == 1 && $0.column == 0 })
    }

    @Test func aSpanCrossingMidnightIsClippedIntoBothDaysAndTheWindowReachesTheEdges() throws {
        let monday = "2026-12-07", tuesday = "2026-12-08"
        let mf = P.frame(monday), tf = P.frame(tuesday)
        let span = (P.at(monday, 23), P.at(tuesday, 1))
        let layout = try grid(try loaded(try weekRead("2026-12-06", perDay: [monday: P.day(monday, occupied: [P.occupied(span.0, span.1, day: mf)]), tuesday: P.day(tuesday, occupied: [P.occupied(span.0, span.1, day: tf)])]), start: "2026-12-06"))
        #expect(layout.windowStartMinute == 0 && layout.windowEndMinute == 1440 && layout.gutter.first?.label == "12 AM" && layout.gutter.last?.label == "11 PM" && layout.gutter.count == 24)
        let first = try #require(try column(layout, monday).entries.first), second = try #require(try column(layout, tuesday).entries.first)
        #expect(first.topMinutes == 1380 && first.heightMinutes == 60 && first.entry.clippedEnd && second.topMinutes == 0 && second.heightMinutes == 60 && second.entry.clippedStart)
        #expect(first.entry.start == span.0 && first.entry.end == span.1 && second.entry.start == span.0 && second.entry.end == span.1)
        let exact = P.day(monday, occupied: [P.occupied(P.at(monday, 22), mf.end, day: mf)])
        let atEdge = try grid(try loaded(try weekRead("2026-12-06", perDay: [monday: exact]), start: "2026-12-06"))
        let edge = try #require(try column(atEdge, monday).entries.first)
        #expect(edge.topMinutes == 22 * 60 - atEdge.windowStartMinute && edge.heightMinutes == 120 && atEdge.windowEndMinute == 1440)
    }

    @Test func theRecordedFallBackDayLaysOutOnTheWallAxisKeepsBothOccurrencesApartAndKeepsItsOffsets() throws {
        let read = try weekRead("2027-11-07", recorded: RecordedAvailability.daysFallBackRepeatedHour20271107)
        let layout = try grid(try loaded(read, start: "2027-11-07"))
        let fall = try column(layout, "2027-11-07")
        guard case .fallBack(let hour, _, _) = fall.kind else { Issue.record("expected a fall-back column"); return }
        #expect(hour == 1 && layout.windowStartMinute == 60 && layout.gutter.first?.label == "1 AM" && fall.day.day.frame.lengthMinutes == 1500)
        let fragment = try #require(fall.entries.first { $0.entry.kind == .available }), busy = try #require(fall.entries.first { $0.entry.kind == .busy })
        #expect(fragment.topMinutes == 10 && fragment.heightMinutes == 50 && !fragment.wallDistorted && fragment.touchesRepeatedHour)
        #expect(busy.topMinutes == 20 && busy.heightMinutes == 15 && busy.wallDistorted && busy.touchesRepeatedHour)
        #expect(fragment.columnCount == 2 && busy.columnCount == 2 && Set([fragment.column, busy.column]) == [0, 1])
        #expect(busy.entry.startOffset == -7 * 3600 && busy.entry.endOffset == -8 * 3600 && fragment.entry.startOffset == -8 * 3600 && fragment.entry.endOffset == nil)
        #expect(busy.entry.start == VamoJSON.parseDate("2027-11-07T08:20:00.000Z") && busy.entry.end == VamoJSON.parseDate("2027-11-07T09:10:00.000Z"))
        let oneAM = try #require(fall.slots.first { $0.wallMinute == 60 })
        #expect(oneAM.instants == [VamoJSON.parseDate("2027-11-07T08:00:00.000Z")!, VamoJSON.parseDate("2027-11-07T09:00:00.000Z")!] && !oneAM.free)
        let twoAM = try #require(fall.slots.first { $0.wallMinute == 120 })
        #expect(twoAM.instants == [VamoJSON.parseDate("2027-11-07T10:00:00.000Z")!] && twoAM.free)
        let neighbours = layout.columns.filter { $0.date != "2027-11-07" }
        #expect(neighbours.count == 6 && neighbours.allSatisfy { $0.kind == .ordinary && $0.slots.allSatisfy { $0.instants.count == 1 } })
    }

    @Test func aSpringForwardDayLeavesTheSkippedHourWithNoInstantAndNotTappable() throws {
        let sunday = "2027-03-14"
        let f = P.frame(sunday)
        let busy = P.busy("blk", VamoJSON.parseDate("2027-03-14T09:00:00.000Z")!, VamoJSON.parseDate("2027-03-14T11:00:00.000Z")!, day: f)
        let layout = try grid(try loaded(try weekRead("2027-03-14", perDay: [sunday: P.day(sunday, busy: [busy])]), start: "2027-03-14"))
        let spring = try column(layout, sunday)
        #expect(spring.kind == .springForward(skippedWallHour: 2) && layout.windowStartMinute == 60)
        let skipped = try #require(spring.slots.first { $0.wallMinute == 120 })
        #expect(skipped.instants.isEmpty && !skipped.free)
        let three = try #require(spring.slots.first { $0.wallMinute == 180 })
        #expect(three.instants == [VamoJSON.parseDate("2027-03-14T10:00:00.000Z")!])
        let entry = try #require(spring.entries.first)
        #expect(entry.wallDistorted && entry.topMinutes == 0 && entry.heightMinutes == 180 && !entry.touchesRepeatedHour)
    }

    @Test func anyDayThatCannotRenderKeepsTheWholeWeekOnTheListWithEachDaysReason() throws {
        let tuesday = "2026-12-08", thursday = "2026-12-10"
        let broken = try weekRead("2026-12-06", perDay: [tuesday: P.day(tuesday, state: "unknown", because: "rules_overlap"), thursday: { var d = P.day(thursday); d["weekday"] = 2; return d }()])
        guard case .useList(let reasons) = try loaded(broken, start: "2026-12-06").renderWeek() else { Issue.record("expected the list"); return }
        #expect(reasons == [tuesday: .availabilityUnknown(.rulesOverlap), thursday: .availabilityInvalid(.weekday)])
        var empty = CalendarModel()
        guard case .useList(let none) = empty.renderWeek() else { Issue.record("expected the list"); return }
        #expect(none.isEmpty)
        let current = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)
        let maybe = empty.begin(scope: current, role: .private)
        _ = try #require(maybe)
        guard case .useList(let dayScope) = empty.renderWeek() else { Issue.record("a Day scope must not render a Week"); return }
        #expect(dayScope == ["2026-12-07": .notLoaded])
    }

    @Test func controlsAndStalenessAreCarriedPerColumnSoNoDayInventsAWriteControl() throws {
        let wednesday = "2026-12-09"
        var past = P.day(wednesday)
        past["past"] = true
        var model = try loaded(try weekRead("2026-12-06", perDay: [wednesday: past]), start: "2026-12-06")
        var layout = try grid(model)
        #expect(try column(layout, wednesday).day.controls == CalendarControls(create: .hidden(.dayPast), edit: .hidden(.dayPast), remove: .hidden(.dayPast)))
        #expect(try column(layout, "2026-12-08").day.controls.create == .enabled && !layout.isStale)
        let current = scope("2026-12-06")
        let maybe = model.begin(scope: current, role: .private)
        let ticket = try #require(maybe)
        model.failCalendar(APIError(code: "offline", message: "offline", status: 0), ticket: ticket, current: current, cancelled: false)
        layout = try grid(model)
        #expect(layout.isStale && layout.columns.allSatisfy { $0.day.controls.create == .hidden(.stale) || $0.day.controls.create == .hidden(.dayPast) })
    }

    @Test func onlyEntriesThatTouchTheRepeatedHourAreMarkedAndALongEntryInTheSameClusterReusesAFreeColumn() throws {
        let sunday = "2027-11-07"
        let f = P.frame(sunday)
        func utc(_ text: String) -> Date { VamoJSON.parseDate(text)! }
        let day = P.day(sunday, busy: [P.busy("before", utc("2027-11-07T07:00:00.000Z"), utc("2027-11-07T07:30:00.000Z"), day: f), P.busy("after", utc("2027-11-07T10:00:00.000Z"), utc("2027-11-07T11:00:00.000Z"), day: f),
                                       P.busy("inside", utc("2027-11-07T08:30:00.000Z"), utc("2027-11-07T08:45:00.000Z"), day: f, startOffset: "-07:00", endOffset: "-07:00")])
        let layout = try grid(try loaded(try weekRead("2027-11-07", perDay: [sunday: day]), start: "2027-11-07"))
        let entries = try column(layout, sunday).entries
        func marked(_ id: String) -> Bool? { entries.first { $0.entry.sourceId == id }?.touchesRepeatedHour }
        #expect(marked("before") == false && marked("after") == false && marked("inside") == true)
        let monday = "2026-12-07"
        let mf = P.frame(monday)
        let cluster = P.day(monday, busy: [P.busy("long", P.at(monday, 10), P.at(monday, 13), day: mf)], occupied: [P.occupied(P.at(monday, 10), P.at(monday, 11), day: mf), P.occupied(P.at(monday, 11), P.at(monday, 12), day: mf)])
        let clustered = try grid(try loaded(try weekRead("2026-12-06", perDay: [monday: cluster]), start: "2026-12-06"))
        let spans = try column(clustered, monday).entries
        #expect(spans.count == 3 && spans.allSatisfy { $0.columnCount == 2 } && Set(spans.map(\.column)) == [0, 1])
        let late = try #require(spans.first { $0.entry.start == P.at(monday, 11) })
        let early = try #require(spans.first { $0.entry.start == P.at(monday, 10) && $0.entry.kind == .occupied })
        #expect(late.column == early.column)
        let exact = P.day(monday, occupied: [P.occupied(P.at(monday, 22), mf.end, day: mf)])
        let atEdge = try grid(try loaded(try weekRead("2026-12-06", perDay: [monday: exact]), start: "2026-12-06"))
        #expect(try column(atEdge, monday).entries.first?.heightMinutes == 120)
    }

    @Test func aWriteBoundToTheWeekScopeAddsOnTheColumnsDateThenHoldsTheWholeWeekUntilTheRereadAndRefusesADayScope() throws {
        let start = "2026-12-06", wednesday = "2026-12-09"
        let weekScope = scope(start)
        var model = try loaded(try weekRead(start), start: start)
        guard case .layout(let dayLayout) = model.renderDay(wednesday) else { Issue.record("the column's day must render under the week scope"); return }
        let targeting = CalendarForm.Targeting(revision: try #require(dayLayout.revision), role: dayLayout.role, scope: weekScope)
        var form = CalendarForm.make(date: wednesday, startingAt: P.at(wednesday, 10), layout: dayLayout, targeting: targeting)
        #expect(form.start == P.at(wednesday, 10) && form.end == P.at(wednesday, 11))
        var session = CalendarWriteSession()
        let dayScope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: wednesday, view: .day)
        let wrongScope = session.begin(form: &form, model: model, scope: dayScope)
        #expect(wrongScope == nil && form.phase == .editing)
        let started = session.begin(form: &form, model: model, scope: weekScope)
        let begun = try #require(started)
        guard case .add(let add) = begun.request else { Issue.record("expected add"); return }
        #expect(add.date == wednesday && add.startsAt == P.at(wednesday, 10) && add.endsAt == P.at(wednesday, 11) && add.revision == 7)
        var changed = P.day(wednesday, occurrences: [P.occurrence("o:avo_1@\(wednesday)", ruleRef: "o:avo_1", recurrence: "once", source: (P.at(wednesday, 10), P.at(wednesday, 11)), fragments: [P.fragment("frag_n", P.at(wednesday, 10), P.at(wednesday, 11))])])
        changed["writable"] = true
        let json: P.JSON = ["unchanged": false, "revision": 8, "asOf": "2026-12-03T20:30:00.000Z", "days": [changed]]
        let written = try JSONDecoder().decode(AvailabilityWriteResult.self, from: JSONSerialization.data(withJSONObject: json))
        let outcome = session.finish(begun.ticket, result: .success(written), current: weekScope, cancelled: false, form: &form, model: &model)
        guard case .applied = outcome else { Issue.record("expected applied"); return }
        let held = try grid(model)
        #expect(held.isStale && held.columns.allSatisfy { $0.day.controls.create == .hidden(.stale) } && model.revision == 8)
        #expect(try column(held, wednesday).entries.contains { $0.entry.fragment?.fragmentId == "frag_n" })
        let maybe = model.begin(scope: weekScope, role: .private)
        let ticket = try #require(maybe)
        model.applyAvailability(try weekRead(start, perDay: [wednesday: changed]), ticket: ticket, current: weekScope, cancelled: false)
        model.applyCalendar(try week(start), ticket: ticket, current: weekScope, cancelled: false)
        let fresh = try grid(model)
        #expect(!fresh.isStale && fresh.columns.allSatisfy { $0.day.controls.create == .enabled })
    }
}
