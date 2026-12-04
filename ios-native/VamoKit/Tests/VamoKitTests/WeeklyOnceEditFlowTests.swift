import Foundation
import Testing
@testable import VamoKit

struct WeeklyOnceEditFlowTests {
    private typealias P = AvailabilityPayloads
    private typealias D = CalendarTestData

    private let start = "2026-12-06"
    private let monday = "2026-12-07"
    private let weekScope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-06", view: .week)

    private func beforeDay() -> P.JSON {
        var day = P.day(monday, occurrences: [P.occurrence("r:avr_1@\(monday)", ruleRef: "r:avr_1", recurrence: "weekly", source: (P.at(monday, 9), P.at(monday, 12)), fragments: [P.fragment("f:before", P.at(monday, 9), P.at(monday, 12))])])
        day["writable"] = true
        return day
    }

    private func afterDay(skippedWeeklyStillListed: Bool = false) -> P.JSON {
        var occurrences = [P.occurrence("o:avo_9@\(monday)", ruleRef: "o:avo_9", recurrence: "once", source: (P.at(monday, 10), P.at(monday, 11, 30)), fragments: [P.fragment("f:after", P.at(monday, 10), P.at(monday, 11, 30))])]
        if skippedWeeklyStillListed {
            occurrences.insert(P.occurrence("r:avr_1@\(monday)", ruleRef: "r:avr_1", recurrence: "weekly", source: (P.at(monday, 9), P.at(monday, 9)), fragments: []), at: 0)
            occurrences[0]["collapsed"] = true
        }
        var day = P.day(monday, occurrences: occurrences)
        day["writable"] = true
        return day
    }

    private func week(revision: Int, monday mondayJSON: P.JSON) throws -> AvailabilityRead {
        let dates = try #require(CivilDate.week(from: start))
        var days = dates.map { date -> P.JSON in
            var day = P.day(date)
            day["writable"] = true
            return day
        }
        let index = try #require(dates.firstIndex(of: monday))
        days[index] = mondayJSON
        return try P.decode(P.read(days: days) { json in
            json["revision"] = revision
            json["capabilities"] = ["create": ["allowed": true, "blockedBy": [String]()], "edit": ["allowed": true, "blockedBy": [String]()], "remove": ["allowed": true, "blockedBy": [String]()]] as P.JSON
        })
    }

    private func calendarWeek() throws -> CalendarDays {
        let dates = try #require(CivilDate.week(from: start))
        let days = dates.map { date -> [String: Any] in ["date": date, "title": "Day", "isToday": false, "canAdd": false, "addStart": NSNull(), "emptyText": "Free", "items": [[String: Any]]()] }
        return try VamoJSON.decoder().decode(CalendarDays.self, from: JSONSerialization.data(withJSONObject: ["timezone": P.zone, "today": start, "title": "Week", "days": days] as [String: Any]))
    }

    private func load(_ model: inout CalendarModel, read: AvailabilityRead) throws {
        let maybe = model.begin(scope: weekScope, role: .private)
        let ticket = try #require(maybe)
        model.applyAvailability(read, ticket: ticket, current: weekScope, cancelled: false)
        model.applyCalendar(try calendarWeek(), ticket: ticket, current: weekScope, cancelled: false)
    }

    private func availableEntries(_ model: CalendarModel) throws -> [GridEntry] {
        guard case .grid(let layout) = model.renderWeek() else { Issue.record("expected a grid, got \(model.renderWeek())"); throw Missing() }
        let column = try #require(layout.columns.first { $0.date == monday })
        return column.entries.map(\.entry).filter { $0.kind == .available }
    }

    private struct Missing: Error {}

    @Test func weeklyToOnceKeepsEveryStepOfTheModelPathValidFromTheBeforeReadThroughTheMergeToTheAuthoritativeReread() throws {
        var model = CalendarModel()
        try load(&model, read: try week(revision: 7, monday: beforeDay()))
        let before = try availableEntries(model)
        #expect(before.count == 1 && before[0].fragment?.fragmentId == "f:before" && before[0].fragment?.recurrence == .weekly && before[0].fragment?.occurrenceKey == "r:avr_1@\(monday)")
        guard case .layout(let dayLayout) = model.renderDay(monday) else { Issue.record("Monday must render"); return }
        let selectedEntry = try #require(dayLayout.layout.entries.first { $0.kind == .available })
        let revision = try #require(dayLayout.revision)
        let maybeForm = CalendarForm.edit(date: monday, entry: selectedEntry, targeting: .init(revision: revision, role: dayLayout.role, scope: weekScope))
        var form = try #require(maybeForm)
        #expect(form.repeatChoice == .everyWeek)
        let switched = form.setRepeat(.once)
        #expect(switched)
        form.setStart(P.at(monday, 10))
        form.setEnd(P.at(monday, 11, 30))
        var selection = GridSelection()
        let target = GridTarget(kind: .available, id: "f:before", start: P.at(monday, 9), end: P.at(monday, 12))
        let opened = selection.openSheet(on: target, scope: weekScope, current: weekScope)
        #expect(opened)

        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: model, scope: weekScope)
        let begun = try #require(started)
        guard case .edit(let edit) = begun.request else { Issue.record("expected edit"); return }
        #expect(edit.scope == .once && edit.occurrenceRef == "r:avr_1@\(monday)" && edit.visible == UTCSpan(startsAt: P.at(monday, 9), endsAt: P.at(monday, 12)) && edit.next == UTCSpan(startsAt: P.at(monday, 10), endsAt: P.at(monday, 11, 30)) && edit.revision == 7)

        let json: P.JSON = ["unchanged": false, "revision": 8, "asOf": "2026-12-03T20:30:00.000Z", "days": [afterDay()]]
        let written = try JSONDecoder().decode(AvailabilityWriteResult.self, from: JSONSerialization.data(withJSONObject: json))
        let outcome = session.finish(begun.ticket, result: .success(written), current: weekScope, cancelled: false, form: &form, model: &model)
        guard case .applied(let unchanged) = outcome else { Issue.record("expected applied"); return }
        #expect(!unchanged && form.phase == .done && model.revision == 8 && model.needsReconcile)

        let merged = try availableEntries(model)
        #expect(merged.count == 1 && merged[0].fragment?.fragmentId == "f:after" && merged[0].fragment?.recurrence == .once && merged[0].fragment?.occurrenceKey == "o:avo_9@\(monday)")
        #expect(!merged.contains { $0.fragment?.fragmentId == "f:before" })
        guard case .grid(let held) = model.renderWeek() else { Issue.record("the merged Week must still be a grid"); return }
        #expect(held.isStale && held.columns.allSatisfy { $0.day.controls.edit == .hidden(.stale) })

        var visible: [GridTarget] = []
        for date in model.dates {
            guard case .layout(let day) = model.renderDay(date) else { continue }
            visible += day.layout.entries.compactMap { entry in entry.kind == .available ? entry.fragment.map { GridTarget(kind: .available, id: $0.fragmentId, start: entry.start, end: entry.end) } : nil }
        }
        let closed = selection.finalClose(current: weekScope)
        #expect(closed == target)
        #expect(visible.count == 1 && visible[0].id == "f:after")
        let restored = GridFocus.restoreTarget(original: target, visible: visible)
        #expect(restored == nil)
        #expect(selection.stage == .none && selection.target == nil)

        let again = form.reselection(layout: nil, scope: weekScope)
        #expect(again == .notNeeded)
        var reread = model
        try load(&reread, read: try week(revision: 8, monday: afterDay()))
        #expect(!reread.needsReconcile && !reread.isStale)
        let fresh = try availableEntries(reread)
        #expect(fresh.count == 1 && fresh[0].fragment?.fragmentId == "f:after")
        guard case .grid(let settled) = reread.renderWeek() else { Issue.record("expected a settled grid"); return }
        #expect(!settled.isStale && settled.columns.allSatisfy { $0.day.controls.edit == .enabled })
        let blocked = session.begin(form: &form, model: reread, scope: weekScope)
        #expect(blocked == nil && form.phase == .done)
    }

    @Test func aWeeklyOccurrenceThatStaysListedAsCollapsedWithNoFragmentsNeverBreaksTheWeekOrTheFocusPath() throws {
        var model = CalendarModel()
        try load(&model, read: try week(revision: 7, monday: beforeDay()))
        try load(&model, read: try week(revision: 8, monday: afterDay(skippedWeeklyStillListed: true)))
        let entries = try availableEntries(model)
        #expect(entries.count == 1 && entries[0].fragment?.fragmentId == "f:after")
        guard case .layout(let day) = model.renderDay(monday) else { Issue.record("Monday must render"); return }
        #expect(day.day.occurrences.count == 2 && day.day.occurrences[0].collapsed && day.day.occurrences[0].fragments.isEmpty)
        let target = GridTarget(kind: .available, id: "f:before", start: P.at(monday, 10, 30), end: P.at(monday, 12))
        let replacement = GridTarget(kind: .available, id: "f:after", start: P.at(monday, 10), end: P.at(monday, 11, 30))
        #expect(GridFocus.restoreTarget(original: target, visible: [replacement]) == replacement)
    }

    @Test func theSameMergeAndRereadHoldOnADayScopeAndWithAnEmptyAfterDay() throws {
        let dayScope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: monday, view: .day)
        var model = CalendarModel()
        let maybe = model.begin(scope: dayScope, role: .private)
        let ticket = try #require(maybe)
        let before = try P.decode(P.read(days: [beforeDay()]) { json in
            json["revision"] = 7
            json["capabilities"] = ["create": ["allowed": true, "blockedBy": [String]()], "edit": ["allowed": true, "blockedBy": [String]()], "remove": ["allowed": true, "blockedBy": [String]()]] as P.JSON
        })
        model.applyAvailability(before, ticket: ticket, current: dayScope, cancelled: false)
        model.applyCalendar(try D.days(monday, items: [], blocks: nil), ticket: ticket, current: dayScope, cancelled: false)
        var empty = P.day(monday)
        empty["writable"] = true
        let emptyDays = try AvailabilityWriteResult.days(from: [empty], timezone: P.zone)
        let merged = model.mergeWrite(revision: 8, days: emptyDays)
        #expect(merged)
        guard case .layout(let layout) = model.renderDay(monday) else { Issue.record("an empty known day must render"); return }
        #expect(layout.layout.entries.isEmpty && layout.isStale && layout.day.occurrences.isEmpty)
    }
}

extension AvailabilityWriteResult {
    static func days(from days: [[String: Any]], timezone: String) throws -> [AvailabilityDayState] {
        let json: [String: Any] = ["unchanged": false, "revision": 8, "asOf": "2026-12-03T20:30:00.000Z", "days": days]
        return try JSONDecoder().decode(AvailabilityWriteResult.self, from: JSONSerialization.data(withJSONObject: json)).days(timezone: timezone)
    }
}
