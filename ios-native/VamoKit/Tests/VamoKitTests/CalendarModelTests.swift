import Foundation
import Testing
@testable import VamoKit

struct CalendarModelTests {
    private typealias P = AvailabilityPayloads
    private typealias D = CalendarTestData
    private let date = "2026-12-07"
    private let scope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)
    private let weekScope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-06", view: .week)

    private func frame() -> DayFrame { P.frame(date) }

    private func read(_ days: [P.JSON]? = nil, edit: ((inout P.JSON) -> Void)? = nil) throws -> AvailabilityRead {
        let f = frame()
        let defaults = [P.day(date, occurrences: [P.occurrence("r:1@\(date)", source: (P.at(date, 10), P.at(date, 12)), fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 12))])],
                              busy: [P.busy("blk_1", P.at(date, 13), P.at(date, 14), day: f)], occupied: [P.occupied(P.at(date, 15), P.at(date, 16), day: f)])]
        return try P.decode(P.read(days: days ?? defaults) { json in
            var caps = json["capabilities"] as! P.JSON
            for key in ["create", "edit", "remove"] { caps[key] = ["allowed": true, "blockedBy": [String]()] as P.JSON }
            json["capabilities"] = caps
            if days == nil { var d = (json["days"] as! [P.JSON]); d[0]["writable"] = true; json["days"] = d }
            edit?(&json)
        })
    }

    private func calendar(items: [CalendarItem] = [], timezone: String = P.zone) throws -> CalendarDays { try D.days(date, items: items, blocks: nil, timezone: timezone) }

    private func loaded(_ read: AvailabilityRead, _ calendar: CalendarDays, role: AvailabilityRole? = .private) throws -> CalendarModel {
        var model = CalendarModel()
        let ticketMaybe = model.begin(scope: scope, role: role)
        let ticket = try #require(ticketMaybe)
        let outcome1 = model.applyAvailability(read, ticket: ticket, current: scope, cancelled: false)
        #expect(outcome1)
        let outcome2 = model.applyCalendar(calendar, ticket: ticket, current: scope, cancelled: false)
        #expect(outcome2)
        return model
    }

    private func layout(_ render: DayModelRender) throws -> DayModelLayout {
        guard case .layout(let value) = render else { Issue.record("expected a layout, got \(render)"); throw Missing() }
        return value
    }

    private struct Missing: Error {}

    private func reason(_ render: DayModelRender) -> DayListReason? {
        guard case .useList(let value) = render else { return nil }
        return value
    }

    @Test func aLoadedDayRendersOccupiedBusyAndAvailableWithNeutralLabelsAndTheServersFacts() throws {
        let model = try loaded(try read(), try calendar())
        let value = try layout(model.renderDay(date))
        #expect(value.layout.entries.map(\.kind).sorted { $0.rawValue < $1.rawValue } == [.available, .busy, .occupied])
        let available = try #require(value.layout.entries.first { $0.kind == .available })
        #expect(available.visibleLabel == "Available" && available.fragment?.fragmentId == "frag_a" && available.fragment?.occurrenceKey == "r:\(1)@\(date)" && available.fragment?.bookable == true)
        #expect(available.fragment?.courtName == "Fremont" && available.fragment?.courtIntent == .default && available.fragment?.courtState == .resolved && available.fragment?.recurrence == .weekly)
        let busy = try #require(value.layout.entries.first { $0.kind == .busy })
        #expect(busy.visibleLabel == "Busy" && busy.accessibilityLabel == "Busy" && busy.sourceId == "blk_1" && busy.fragment == nil)
        let occupied = try #require(value.layout.entries.first { $0.kind == .occupied })
        #expect(occupied.visibleLabel == "Busy" && occupied.accessibilityLabel == "Busy" && occupied.sourceId.isEmpty)
        #expect(value.coverage.isComplete && !value.isStale && value.timezone == P.zone && value.revision == 7 && value.role == .private && value.minimum.minutes == 60 && value.courts.list.count == 2)
        #expect(value.controls == CalendarControls(create: .enabled, edit: .enabled, remove: .enabled))
        #expect(value.layout.booked.status == .ok && value.layout.busy.status == .ok)
    }

    @Test func anOccupiedSpanTakesTheBookedTitleAndIdOnlyWhenExactlyOneItemMatchesItsInstants() throws {
        let one = try D.item("bkg_1", P.at(date, 15), P.at(date, 16), title: "Private lesson · Sam", timeText: "3 – 4 PM")
        let model = try loaded(try read(), try calendar(items: [one]))
        let occupied = try #require(try layout(model.renderDay(date)).layout.entries.first { $0.kind == .occupied })
        #expect(occupied.visibleLabel == "Private lesson · Sam" && occupied.sourceId == "bkg_1" && occupied.accessibilityLabel == "Private lesson · Sam, 3 – 4 PM" && occupied.timeText == "3 – 4 PM")
        #expect(model.item(id: "bkg_1")?.title == "Private lesson · Sam" && model.item(id: "nope") == nil)
        let two = try D.item("bkg_2", P.at(date, 15), P.at(date, 16), title: "Other")
        let ambiguous = try loaded(try read(), try calendar(items: [one, two]))
        let neutral = try #require(try layout(ambiguous.renderDay(date)).layout.entries.first { $0.kind == .occupied })
        #expect(neutral.visibleLabel == "Busy" && neutral.sourceId.isEmpty)
    }

    @Test func aBookedItemTheServerDoesNotListAsOccupiedSendsTheDayBackToTheList() throws {
        let missing = try D.item("bkg_9", P.at(date, 9), P.at(date, 9, 30))
        #expect(reason(try loaded(try read(), try calendar(items: [missing])).renderDay(date)) == .itemsNotCovered(count: 1))
        let partial = try D.item("bkg_8", P.at(date, 15), P.at(date, 17))
        #expect(reason(try loaded(try read(), try calendar(items: [partial])).renderDay(date)) == .itemsNotCovered(count: 1))
        let cancelled = try D.item("bkg_7", P.at(date, 9), P.at(date, 10), cancelled: true)
        #expect(try layout(try loaded(try read(), try calendar(items: [cancelled])).renderDay(date)).layout.entries.count == 3)
        let elsewhere = try D.item("bkg_6", P.at("2026-12-09", 9), P.at("2026-12-09", 10))
        #expect(reason(try loaded(try read(), try calendar(items: [elsewhere])).renderDay(date)) == .itemsNotCovered(count: 1))
        let reversed = try D.item("bkg_5", P.at(date, 16), P.at(date, 15))
        #expect(reason(try loaded(try read(), try calendar(items: [reversed])).renderDay(date)) == .itemsNotCovered(count: 1))
        let f = frame()
        let adjacent = try read([P.day(date, occurrences: [], busy: [], occupied: [P.occupied(P.at(date, 15), P.at(date, 16), day: f), P.occupied(P.at(date, 16), P.at(date, 17), day: f)])])
        let spanning = try D.item("bkg_4", P.at(date, 15, 30), P.at(date, 16, 30))
        #expect(try layout(try loaded(adjacent, try calendar(items: [spanning])).renderDay(date)).layout.entries.count == 2)
    }

    @Test func everyServerOrInputInconsistencyFallsBackToTheListWithANamedReason() throws {
        let unknown = try read([P.day(date, state: "unknown", because: "rules_overlap")])
        #expect(reason(try loaded(unknown, try calendar()).renderDay(date)) == .availabilityUnknown(.rulesOverlap))
        let invalid = try read([P.day(date, occurrences: [], busy: [], occupied: [])]) { json in var d = json["days"] as! [P.JSON]; d[0]["weekday"] = 4; json["days"] = d }
        #expect(reason(try loaded(invalid, try calendar()).renderDay(date)) == .availabilityInvalid(.weekday))
        let other = try read([P.day("2026-12-08")])
        #expect(reason(try loaded(other, try calendar()).renderDay(date)) == .dayMissing)
        #expect(reason(try loaded(try read(), try calendar(), role: .hitting).renderDay(date)) == .roleMismatch)
        #expect(reason(try loaded(try read(), try calendar(timezone: "America/New_York")).renderDay(date)) == .timezoneDisagree)
        let f = frame()
        let overlapsBusy = try read([P.day(date, occurrences: [P.occurrence("r:1@\(date)", source: (P.at(date, 12), P.at(date, 14)), fragments: [P.fragment("a", P.at(date, 12), P.at(date, 14))])], busy: [P.busy("b", P.at(date, 13), P.at(date, 14), day: f)])])
        #expect(reason(try loaded(overlapsBusy, try calendar()).renderDay(date)) == .availabilityInvalid(.span("available overlaps busy or occupied")))
        let overlapsOccupied = try read([P.day(date, occurrences: [P.occurrence("r:1@\(date)", source: (P.at(date, 12), P.at(date, 14)), fragments: [P.fragment("a", P.at(date, 12), P.at(date, 14))])], occupied: [P.occupied(P.at(date, 11), P.at(date, 13), day: f)])])
        #expect(reason(try loaded(overlapsOccupied, try calendar()).renderDay(date)) == .availabilityInvalid(.span("available overlaps busy or occupied")))
        let touching = try read([P.day(date, occurrences: [P.occurrence("r:1@\(date)", source: (P.at(date, 12), P.at(date, 14)), fragments: [P.fragment("a", P.at(date, 12), P.at(date, 14))])], busy: [P.busy("b", P.at(date, 14), P.at(date, 15), day: f)])])
        #expect(try layout(try loaded(touching, try calendar()).renderDay(date)).layout.entries.count == 2)
        #expect(reason(try loaded(try read(), try calendar()).renderDay("2026-12-08")) == .notLoaded)
        let lordHowe = try P.decode(P.read(days: [P.day("2026-10-04", zone: "Australia/Lord_Howe")], zone: "Australia/Lord_Howe"))
        #expect(lordHowe.state(for: "2026-10-04") == .invalid(date: "2026-10-04", .unsupportedFrame(minutes: 1410)))
    }

    @Test func nothingRendersUntilBothReadsLandAndFailuresNeverBecomeEmpty() throws {
        var model = CalendarModel()
        #expect(reason(model.renderDay(date)) == .notLoaded)
        let ticketMaybe = model.begin(scope: scope, role: .private)
        let ticket = try #require(ticketMaybe)
        #expect(reason(model.renderDay(date)) == .notLoaded)
        model.applyAvailability(try read(), ticket: ticket, current: scope, cancelled: false)
        #expect(reason(model.renderDay(date)) == .notLoaded)
        model.applyCalendar(try calendar(), ticket: ticket, current: scope, cancelled: false)
        #expect(reason(model.renderDay(date)) == nil)
        var failed = CalendarModel()
        let t2Maybe = failed.begin(scope: scope, role: .private)
        let t2 = try #require(t2Maybe)
        failed.failAvailability(APIError(code: "offline", message: "offline", status: 0), ticket: t2, current: scope, cancelled: false)
        failed.applyCalendar(try calendar(), ticket: t2, current: scope, cancelled: false)
        #expect(reason(failed.renderDay(date)) == .availabilityFailed)
        var noCalendar = CalendarModel()
        let t3Maybe = noCalendar.begin(scope: scope, role: .private)
        let t3 = try #require(t3Maybe)
        noCalendar.applyAvailability(try read(), ticket: t3, current: scope, cancelled: false)
        noCalendar.failCalendar(APIError(code: "offline", message: "offline", status: 0), ticket: t3, current: scope, cancelled: false)
        #expect(reason(noCalendar.renderDay(date)) == .calendarUnavailable)
    }

    @Test func aFailedRefreshKeepsTheLastKnownDayButHidesEveryWriteControl() throws {
        var model = try loaded(try read(), try calendar())
        let ticketMaybe = model.begin(scope: scope, role: .private)
        let ticket = try #require(ticketMaybe)
        model.failAvailability(APIError(code: "offline", message: "offline", status: 0), ticket: ticket, current: scope, cancelled: false)
        let value = try layout(model.renderDay(date))
        #expect(value.isStale && !value.coverage.isComplete && value.controls == CalendarControls(create: .hidden(.stale), edit: .hidden(.stale), remove: .hidden(.stale)))
        #expect(model.isStale)
    }

    @Test func writeControlsAreHiddenForEachNamedReasonAndNeverEnabledByGuessing() throws {
        func controls(edit: @escaping (inout P.JSON) -> Void) throws -> CalendarControls {
            try layout(try loaded(try read(nil, edit: edit), try calendar()).renderDay(date)).controls
        }
        func hidden(_ block: ControlBlock) -> CalendarControls { CalendarControls(create: .hidden(block), edit: .hidden(block), remove: .hidden(block)) }
        #expect(try controls { json in json["capabilities"] = ["create": ["allowed": false, "blockedBy": ["length_missing"]], "edit": ["allowed": false, "blockedBy": ["length_missing"]], "remove": ["allowed": false, "blockedBy": ["length_missing"]]] as P.JSON } == hidden(.capabilityClosed(blockedBy: ["length_missing"])))
        #expect(try controls { json in json.removeValue(forKey: "capabilities") } == hidden(.capabilityClosed(blockedBy: [])))
        #expect(try controls { json in json.removeValue(forKey: "revision") } == hidden(.noRevision))
        #expect(try controls { json in var d = json["days"] as! [P.JSON]; d[0]["past"] = true; json["days"] = d } == hidden(.dayPast))
        #expect(try controls { json in var d = json["days"] as! [P.JSON]; d[0]["writable"] = false; json["days"] = d } == hidden(.dayNotWritable))
        #expect(try controls { json in var d = json["days"] as! [P.JSON]; d[0].removeValue(forKey: "writable"); json["days"] = d } == hidden(.dayNotWritable))
        let offer = AvailabilityPrerequisite(reason: .lengthMissing, role: .private)
        #expect(try controls { json in json["prerequisite"] = ["step": "offer", "reason": "length_missing", "role": "private"] as P.JSON } == hidden(.prerequisite(offer)))
        let empty = try controls { json in json["courts"] = ["state": "confirmed_empty", "orderedBy": "name", "list": [P.JSON]()] as P.JSON }
        #expect(empty == CalendarControls(create: .enabled, edit: .enabled, remove: .enabled, createNeedsCourt: true))
        let oneClosed = try controls { json in
            var caps = json["capabilities"] as! P.JSON
            caps["remove"] = ["allowed": false, "blockedBy": ["x"]] as P.JSON
            json["capabilities"] = caps
        }
        #expect(oneClosed == CalendarControls(create: .enabled, edit: .enabled, remove: .hidden(.capabilityClosed(blockedBy: ["x"]))))
    }

    @Test func aNewerRequestSupersedesAnOlderAndAScopeChangeOrCancellationDropsTheResult() throws {
        var model = CalendarModel()
        let firstMaybe = model.begin(scope: scope, role: .private)
        let first = try #require(firstMaybe)
        let secondMaybe = model.begin(scope: scope, role: .private)
        let second = try #require(secondMaybe)
        let outcome3 = model.applyAvailability(try read(), ticket: first, current: scope, cancelled: false)
        #expect(outcome3 == false)
        let outcome4 = model.applyCalendar(try calendar(), ticket: first, current: scope, cancelled: false)
        #expect(outcome4 == false)
        let outcome5 = model.applyAvailability(try read(), ticket: second, current: scope, cancelled: true)
        #expect(outcome5 == false)
        let moved = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-08", view: .day)
        let outcome6 = model.applyAvailability(try read(), ticket: second, current: moved, cancelled: false)
        #expect(outcome6 == false)
        let signedOut = CalendarScope(userId: nil, signInGeneration: 3, providerKey: "prov_1", date: date, view: .day)
        let outcome7 = model.applyAvailability(try read(), ticket: second, current: signedOut, cancelled: false)
        #expect(outcome7 == false)
        #expect(reason(model.renderDay(date)) == .notLoaded)
        let outcome8 = model.applyAvailability(try read(), ticket: second, current: scope, cancelled: false)
        #expect(outcome8)
        model.scopeChanged(current: moved)
        #expect(reason(model.renderDay(date)) == .notLoaded && model.scope == nil && model.dates.isEmpty)
        var other = CalendarModel()
        let ticketMaybe = other.begin(scope: scope, role: .private)
        let ticket = try #require(ticketMaybe)
        other.applyAvailability(try read(), ticket: ticket, current: scope, cancelled: false)
        let regenerated = CalendarScope(userId: "usr_alex", signInGeneration: 4, providerKey: "prov_1", date: date, view: .day)
        other.scopeChanged(current: regenerated)
        #expect(other.availability.displayValue == nil)
        var roleSwitch = try loaded(try read(), try calendar())
        _ = roleSwitch.begin(scope: scope, role: .hitting)
        #expect(roleSwitch.availability.displayValue == nil)
        var signedOutModel = CalendarModel()
        let outcome9 = signedOutModel.begin(scope: signedOut, role: nil)
        #expect(outcome9 == nil)
        let outcome10 = signedOutModel.begin(scope: CalendarScope(userId: "u", signInGeneration: 1, providerKey: "p", date: "2026-02-30", view: .day), role: nil)
        #expect(outcome10 == nil)
    }

    @Test func theRequestsCoverExactlyTheDayOrTheSevenDayWeekAndSendTheRoleOnlyWhenExplicit() throws {
        var model = CalendarModel()
        let dayMaybe = model.begin(scope: scope, role: nil)
        let day = try #require(dayMaybe)
        let dayRequests = model.requests(for: day)
        #expect(dayRequests.availability == AvailabilityInput(from: date, to: date, role: nil) && dayRequests.calendar.from == date && dayRequests.calendar.to == date && model.dates == [date])
        let weekMaybe = model.begin(scope: weekScope, role: .hitting)
        let week = try #require(weekMaybe)
        let weekRequests = model.requests(for: week)
        #expect(weekRequests.availability == AvailabilityInput(from: "2026-12-06", to: "2026-12-12", role: .hitting) && weekRequests.calendar.to == "2026-12-12" && model.dates.count == 7)
        let dst = CalendarScope(userId: "u", signInGeneration: 1, providerKey: "p", date: "2026-11-01", view: .week)
        var dstModel = CalendarModel()
        let dstTicket = dstModel.begin(scope: dst, role: nil)
        #expect(dstTicket?.dates.last == "2026-11-07")
    }

    @Test func aBusyNoteOrTitleNeverAppearsInAnyEntryFieldEvenWhenTheCalendarReadCarriesIt() throws {
        let secret = "Dentist and a private note"
        let block = try D.block("blk_1", P.at(date, 13), P.at(date, 14), note: secret)
        let withNote = try D.days(date, items: [], blocks: [block])
        let model = try loaded(try read(), withNote)
        let value = try layout(model.renderDay(date))
        var seen = ""
        for entry in value.layout.entries {
            seen += [entry.id, entry.sourceId, entry.timeText, entry.visibleLabel, entry.accessibilityLabel, entry.fragment?.fragmentId ?? "", entry.fragment?.courtName ?? ""].joined(separator: "|")
        }
        seen += value.layout.rows.map(\.label).joined()
        #expect(!seen.contains("Dentist") && !seen.contains("private note") && !seen.contains(secret) && seen.contains("Busy"))
        let mirror = value.layout.entries.map { String(describing: $0) }.joined()
        #expect(!mirror.contains("Dentist") && !mirror.contains("note"))
        let decodedBusy = try #require(value.day.busy.first)
        #expect(!String(describing: decodedBusy).contains("Dentist"))
    }

    @Test func aCalendarReadThatDoesNotContainTheRequestedDayFallsBackToTheListNeverToAnEmptyGrid() throws {
        let missing = try D.days(date, items: [], blocks: nil, includeDay: false)
        #expect(reason(try loaded(try read(), missing).renderDay(date)) == .calendarUnavailable)
        let wrongDay = try D.days("2026-12-08", items: [], blocks: nil)
        #expect(reason(try loaded(try read(), wrongDay).renderDay(date)) == .calendarUnavailable)
    }

    @Test func theRecordedRepeatedHourDayRendersWithEachSpansOwnAttestedOffsetsOnItsEntries() throws {
        let recorded = try VamoJSON.decoder().decode(AvailabilityRead.self, from: Data(RecordedAvailability.daysFallBackRepeatedHour20271107.utf8))
        let recordedDate = "2027-11-07"
        let recordedScope = CalendarScope(userId: "usr_alex", signInGeneration: 1, providerKey: "prov_1", date: recordedDate, view: .day)
        var model = CalendarModel()
        let ticketMaybe = model.begin(scope: recordedScope, role: .private)
        let ticket = try #require(ticketMaybe)
        model.applyAvailability(recorded, ticket: ticket, current: recordedScope, cancelled: false)
        model.applyCalendar(try D.days(recordedDate, items: [], blocks: nil), ticket: ticket, current: recordedScope, cancelled: false)
        let value = try layout(model.renderDay(recordedDate))
        #expect(value.day.frame.lengthMinutes == 1500 && value.controls == CalendarControls(create: .enabled, edit: .enabled, remove: .enabled))
        let busy = try #require(value.layout.entries.first { $0.kind == .busy })
        #expect(busy.startOffset == -7 * 3600 && busy.endOffset == -8 * 3600)
        let available = try #require(value.layout.entries.first { $0.kind == .available })
        #expect(available.startOffset == -8 * 3600 && available.endOffset == nil && available.start == VamoJSON.parseDate("2027-11-07T09:10:00.000Z"))
        #expect(value.layout.rows.contains { $0.repeatedWallHour })
    }
}
