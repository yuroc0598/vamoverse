import Foundation
import Testing
@testable import VamoKit

struct CalendarCourtlessTests {
    private typealias P = AvailabilityPayloads
    private typealias D = CalendarTestData
    private let date = "2026-12-07"
    private let scope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)
    private let reason = "courts_none_listed"

    private func closed(_ blockedBy: [String]) -> P.JSON { ["allowed": false, "blockedBy": blockedBy] }

    private func courtless(blockedBy: [String]? = nil, day edit: ((inout P.JSON) -> Void)? = nil, read readEdit: ((inout P.JSON) -> Void)? = nil) throws -> AvailabilityRead {
        let none: P.JSON = ["intent": "default", "state": "none_listed", "id": NSNull(), "name": NSNull()]
        let f = P.frame(date)
        var day = P.day(date, occurrences: [P.occurrence("r:1@\(date)", source: (P.at(date, 9), P.at(date, 12)), fragments: [P.fragment("frag_a", P.at(date, 9), P.at(date, 12), bookable: false)], court: none)],
                        busy: [P.busy("blk_1", P.at(date, 13), P.at(date, 14), day: f)], occupied: [P.occupied(P.at(date, 15), P.at(date, 16), day: f)])
        day["blockable"] = true
        edit?(&day)
        let blocked = closed(blockedBy ?? [reason])
        return try P.decode(P.read(days: [day]) { json in
            json["courts"] = ["state": "confirmed_empty", "orderedBy": "name", "list": [P.JSON]()] as P.JSON
            json["capabilities"] = ["create": blocked, "edit": blocked, "remove": blocked, "block": ["allowed": true, "blockedBy": [String]()] as P.JSON] as P.JSON
            readEdit?(&json)
        })
    }

    private func withCourt() throws -> AvailabilityRead {
        let f = P.frame(date)
        var day = P.day(date, occurrences: [P.occurrence("r:1@\(date)", source: (P.at(date, 9), P.at(date, 12)), fragments: [P.fragment("frag_a", P.at(date, 9), P.at(date, 12))])],
                        busy: [P.busy("blk_1", P.at(date, 13), P.at(date, 14), day: f)], occupied: [P.occupied(P.at(date, 15), P.at(date, 16), day: f)])
        day["blockable"] = true
        day["writable"] = true
        return try P.decode(P.read(days: [day]) { json in
            let open: P.JSON = ["allowed": true, "blockedBy": [String]()]
            json["capabilities"] = ["create": open, "edit": open, "remove": open, "block": open] as P.JSON
        })
    }

    private func loaded(_ read: AvailabilityRead, stale: Bool = false) throws -> CalendarModel {
        var model = CalendarModel()
        let maybe = model.begin(scope: scope, role: .private)
        let ticket = try #require(maybe)
        model.applyAvailability(read, ticket: ticket, current: scope, cancelled: false)
        let booked = try D.item("bkg_1", P.at(date, 15), P.at(date, 16), title: "Private lesson · Sam", timeText: "3 – 4 PM")
        model.applyCalendar(try D.days(date, items: [booked], blocks: nil), ticket: ticket, current: scope, cancelled: false)
        if stale { model.markUnknownOutcome() }
        return model
    }

    private func layout(_ model: CalendarModel) throws -> DayModelLayout {
        guard case .layout(let value) = model.renderDay(date) else { Issue.record("expected a layout, got \(model.renderDay(date))"); throw Missing() }
        return value
    }

    private struct Missing: Error {}

    private func targeting() -> CalendarForm.Targeting { .init(revision: 7, role: .private, scope: scope) }

    @Test func aCourtlessDayStillRendersTheRealGridWithBookingsAndTheKnownAvailableHours() throws {
        let value = try layout(try loaded(try courtless()))
        #expect(value.layout.entries.map(\.kind).sorted { $0.rawValue < $1.rawValue } == [.available, .busy, .occupied])
        let available = try #require(value.layout.entries.first { $0.kind == .available })
        #expect(available.fragment?.bookable == false && available.fragment?.courtState == .noneListed && available.visibleLabel == "Available")
        let booked = try #require(value.layout.entries.first { $0.kind == .occupied })
        #expect(booked.visibleLabel == "Private lesson · Sam")
        #expect(value.courts.state == .confirmedEmpty && value.courts.list.isEmpty && value.coverage.isComplete)
    }

    @Test func makeAvailableStaysVisibleWhenTheServerClosesItOnlyForMissingCourtsAndEditRemoveStayHidden() throws {
        let value = try layout(try loaded(try courtless()))
        let closedByCourts = ControlAvailability.hidden(.capabilityClosed(blockedBy: [reason]))
        #expect(value.controls == CalendarControls(create: .enabled, edit: closedByCourts, remove: closedByCourts, createNeedsCourt: true))
        #expect(value.blockControl == .enabled)
    }

    @Test func everyOtherGuardStillHidesMakeAvailableAndNeverRaisesThePrompt() throws {
        func create(_ read: AvailabilityRead, stale: Bool = false) throws -> (ControlAvailability, Bool) {
            let value = try layout(try loaded(read, stale: stale))
            return (value.controls.create, value.controls.createNeedsCourt)
        }
        let extra = try create(try courtless(blockedBy: [reason, "length_missing"]))
        #expect(extra.0 == .hidden(.capabilityClosed(blockedBy: [reason, "length_missing"])) && !extra.1)
        let other = try create(try courtless(blockedBy: ["length_missing"]))
        #expect(other.0 == .hidden(.capabilityClosed(blockedBy: ["length_missing"])) && !other.1)
        let offer = AvailabilityPrerequisite(reason: .lengthMissing, role: .private)
        let prerequisite = try create(try courtless(read: { json in json["prerequisite"] = ["step": "offer", "reason": "length_missing", "role": "private"] as P.JSON }))
        #expect(prerequisite.0 == .hidden(.prerequisite(offer)) && !prerequisite.1)
        let past = try create(try courtless(day: { $0["past"] = true }))
        #expect(past.0 == .hidden(.dayPast) && !past.1)
        let noRevision = try create(try courtless(read: { $0.removeValue(forKey: "revision") }))
        #expect(noRevision.0 == .hidden(.noRevision) && !noRevision.1)
        let unknownWritable = try create(try courtless(day: { $0.removeValue(forKey: "writable") }))
        #expect(unknownWritable.0 == .hidden(.dayNotWritable) && !unknownWritable.1)
        let stale = try create(try courtless(), stale: true)
        #expect(stale.0 == .hidden(.stale) && !stale.1)
        let knownCourts = try create(try courtless(read: { json in json["courts"] = ["state": "known", "orderedBy": "name", "list": [["id": "crt_1", "name": "Fremont"]]] as P.JSON }))
        #expect(knownCourts.0 == .hidden(.capabilityClosed(blockedBy: [reason])) && !knownCourts.1)
        let knownEmpty = try create(try courtless(read: { json in json["courts"] = ["state": "known", "orderedBy": "name", "list": [P.JSON]()] as P.JSON }))
        #expect(knownEmpty.0 == .hidden(.capabilityClosed(blockedBy: [reason])) && !knownEmpty.1)
    }

    @Test func aDayWithACourtIsUnchangedAndNeverCarriesThePrompt() throws {
        let value = try layout(try loaded(try withCourt()))
        #expect(value.controls == CalendarControls(create: .enabled, edit: .enabled, remove: .enabled))
        #expect(!value.controls.createNeedsCourt && value.blockControl == .enabled)
        let form = CalendarForm.make(date: date, startingAt: P.at(date, 10), layout: value, targeting: targeting())
        #expect(form.saveBlock(layout: value) == nil && form.courtPrompt(layout: value) == nil)
    }

    @Test func anUnknownOrUnreadableDayStaysAListWithNoGridAndNoMakeAvailable() throws {
        let unknown = try P.decode(P.read(days: [P.day(date, state: "unknown", because: "length_missing")]))
        var model = CalendarModel()
        let maybe = model.begin(scope: scope, role: .private)
        let ticket = try #require(maybe)
        model.applyAvailability(unknown, ticket: ticket, current: scope, cancelled: false)
        model.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: ticket, current: scope, cancelled: false)
        guard case .useList = model.renderDay(date) else { Issue.record("an unknown day must stay a list"); return }
        var failed = CalendarModel()
        let again = failed.begin(scope: scope, role: .private)
        let second = try #require(again)
        failed.failAvailability(APIError(code: "offline", message: "offline", status: 0), ticket: second, current: scope, cancelled: false)
        guard case .useList = failed.renderDay(date) else { Issue.record("a failed read must stay a list"); return }
    }

    @Test func theMakeSheetShowsTheExistingPromptAndHoldsSaveLocallyWithoutAnyRequest() throws {
        #expect(CalendarFormCopy.pickCourt == "Pick a court from Calendar settings.")
        let value = try layout(try loaded(try courtless()))
        var form = CalendarForm.make(date: date, startingAt: P.at(date, 9), layout: value, targeting: targeting())
        #expect(form.kind == .make && form.courtPrompt(layout: value) == "Pick a court from Calendar settings.")
        #expect(form.saveBlock(layout: value) == .courtsNoneListed)
        #expect(form.beginSubmit(layout: value) == nil && form.phase == .editing && form.errors.isEmpty && form.formError == nil)
        let block = CalendarForm.block(date: date, startingAt: P.at(date, 9), layout: value, targeting: targeting())
        #expect(block.courtPrompt(layout: value) == nil && block.saveBlock(layout: value) == nil)
    }

    @Test func theServersOwnRefusalForAMakeStillShowsTheSameExistingMessageInline() throws {
        let error = APIError(code: "bad_request", message: "Pick a court from Calendar settings.", status: 400,
                             details: .object(["reason": .string("courts_none_listed"), "field": .string("court")]))
        let refusal = try #require(CalendarRefusal(error: error))
        #expect(refusal.reason == .courtsNoneListed && refusal.disposition == .inline(.court) && refusal.message == CalendarFormCopy.pickCourt)
    }

    @Test func theWeekShowsMakeAvailableOnEveryCourtlessKnownDayUnderTheSameRule() throws {
        let weekScope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-06", view: .week)
        let dates = try #require(CivilDate.week(from: "2026-12-06"))
        var days = dates.map { value -> P.JSON in var d = P.day(value); d["blockable"] = true; return d }
        days[4]["past"] = true
        let blocked = closed([reason])
        let read = try P.decode(P.read(days: days) { json in
            json["courts"] = ["state": "confirmed_empty", "orderedBy": "name", "list": [P.JSON]()] as P.JSON
            json["capabilities"] = ["create": blocked, "edit": blocked, "remove": blocked, "block": ["allowed": true, "blockedBy": [String]()] as P.JSON] as P.JSON
        })
        let calendarDays = dates.map { value -> [String: Any] in ["date": value, "title": "Day", "isToday": false, "canAdd": false, "addStart": NSNull(), "emptyText": "Free", "items": [[String: Any]]()] }
        let calendarJSON: [String: Any] = ["timezone": P.zone, "today": "2026-12-06", "title": "Week", "days": calendarDays]
        let calendar = try VamoJSON.decoder().decode(CalendarDays.self, from: JSONSerialization.data(withJSONObject: calendarJSON))
        var model = CalendarModel()
        let maybe = model.begin(scope: weekScope, role: .private)
        let ticket = try #require(maybe)
        model.applyAvailability(read, ticket: ticket, current: weekScope, cancelled: false)
        model.applyCalendar(calendar, ticket: ticket, current: weekScope, cancelled: false)
        guard case .grid(let grid) = model.renderWeek() else { Issue.record("expected a grid"); return }
        let creates = grid.columns.map(\.day.controls.create)
        #expect(creates == [.enabled, .enabled, .enabled, .enabled, .hidden(.dayPast), .enabled, .enabled])
        #expect(grid.columns.map(\.day.controls.createNeedsCourt) == [true, true, true, true, false, true, true])
    }
}

struct CalendarCourtlessSourceTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory
    }()

    private static func source(_ path: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !CalendarCourtlessSourceTests.source("Vamoverse/CalendarAvailabilitySheet.swift").isEmpty)) func theMakeSheetShowsThePromptUnderTheCourtPickerAndKeepsTheOtherIdentifiers() {
        let sheet = Self.source("Vamoverse/CalendarAvailabilitySheet.swift")
        #expect(sheet.contains(".accessibilityHint(form.errors[.court]?.message ?? form.courtPrompt(layout: layout) ?? \"\")"))
        #expect(sheet.contains("} else if let prompt = form.courtPrompt(layout: layout) {\n                            Text(prompt).font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier(\"calendar.form.court.prompt\")"))
        let promptLine = sheet.components(separatedBy: "\n").filter { $0.contains("calendar.form.court.prompt") }
        #expect(promptLine.count == 1 && promptLine.allSatisfy { !$0.contains("accessibilityHidden") }, "the prompt stays in the accessibility tree as ordinary static text")
        #expect(sheet.contains("Button(saveTitle, action: save)\n                    .buttonStyle(EPButtonStyle(role: .primary, minHeight: 46))"))
        #expect(sheet.contains("return \"Save every \\(FindCalendar.weekdayNames[day])\"") && sheet.contains("return \"Save \\(CalendarAgenda.label(form.date)) only\""), "the save button names the dates it changes")
        #expect(sheet.contains("CourtPicker(courtId: courtSelection, place: $courtPlace,") && sheet.contains("scope: \"calendar.form.court\"") && sheet.contains("\"calendar.form.court.error\"") && !sheet.contains("Picker(\"Court\", selection:"), "Court menu converted to chips; scoped identifiers; error id kept")
        #expect(sheet.contains(".disabled(form.saveBlock(layout: layout) != nil)") && sheet.components(separatedBy: "courtPrompt(").count - 1 == 3)
    }

    @Test(.enabled(if: !CalendarCourtlessSourceTests.source("VamoKit/Sources/VamoKit/CalendarModel.swift").isEmpty)) func theCourtlessRuleIsKeyedOnTheExactServerBlockerAndConfirmedEmptyCourtsAndLeavesEditRemoveAndBlockAlone() {
        let model = Self.source("VamoKit/Sources/VamoKit/CalendarModel.swift")
        #expect(model.contains("static let courtsNoneListedReason = \"courts_none_listed\""))
        #expect(model.contains("let courtless = read.courts.state == .confirmedEmpty && read.courts.list.isEmpty"))
        #expect(model.contains("if courtless, createCapability.allowed || createCapability.blockedBy == [courtsNoneListedReason] {"))
        #expect(model.contains("shared(AvailabilityCapability(allowed: true, blockedBy: []), courtless: true).map(ControlAvailability.hidden) ?? .enabled"))
        #expect(model.contains("createNeedsCourt: create == .enabled)"))
        #expect(model.contains("edit: availability(read.capabilities.edit, needsCourts: false), remove: availability(read.capabilities.remove, needsCourts: false),\n                                    createNeedsCourt: create == .enabled)"))
        #expect(model.contains("if courtless ? day.writable == nil : day.writable != true { return .dayNotWritable }"))
        #expect(model.components(separatedBy: "courtsNoneListedReason").count - 1 == 2)
        let form = Self.source("VamoKit/Sources/VamoKit/CalendarForm.swift")
        #expect(form.contains("public static let pickCourt = \"Pick a court from Calendar settings.\""))
        #expect(form.contains("if kind == .make, controls.createNeedsCourt { return .courtsNoneListed }"))
    }
}
