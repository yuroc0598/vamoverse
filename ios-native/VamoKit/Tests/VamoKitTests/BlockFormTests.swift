import Foundation
import Testing
@testable import VamoKit

struct BlockFormTests {
    private typealias P = AvailabilityPayloads
    private typealias D = CalendarTestData

    private let date = "2026-12-07"
    private let scope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)
    private let secret = "Dentist. Call about the biopsy."

    private func read(blockAllowed: Bool? = true, blockedBy: [String] = [], blockable: Bool? = true, past: Bool = false, createAllowed: Bool = true, revision: Bool = true,
                      fragments: [P.JSON] = []) throws -> AvailabilityRead {
        var day = P.day(date, occurrences: fragments.isEmpty ? [] : [P.occurrence("r:1@\(date)", source: (P.at(date, 9), P.at(date, 12)), fragments: fragments)])
        day["writable"] = true
        day["past"] = past
        if let blockable { day["blockable"] = blockable }
        return try P.decode(P.read(days: [day]) { json in
            var caps: P.JSON = ["create": ["allowed": createAllowed, "blockedBy": [String]()], "edit": ["allowed": true, "blockedBy": [String]()], "remove": ["allowed": true, "blockedBy": [String]()]]
            if let blockAllowed { caps["block"] = ["allowed": blockAllowed, "blockedBy": blockedBy] as P.JSON }
            json["capabilities"] = caps
            if !revision { json.removeValue(forKey: "revision") }
        })
    }

    private func loaded(_ read: AvailabilityRead, confirmed: Bool, scope current: CalendarScope? = nil, stale: Bool = false) throws -> CalendarModel {
        var model = CalendarModel(blockContractConfirmed: confirmed)
        let used = current ?? scope
        let maybe = model.begin(scope: used, role: .private)
        let ticket = try #require(maybe)
        model.applyAvailability(read, ticket: ticket, current: used, cancelled: false)
        model.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: ticket, current: used, cancelled: false)
        if stale { model.markUnknownOutcome() }
        return model
    }

    private func layout(_ model: CalendarModel) throws -> DayModelLayout {
        guard case .layout(let value) = model.renderDay(date) else { Issue.record("expected a layout, got \(model.renderDay(date))"); throw Missing() }
        return value
    }

    private struct Missing: Error {}

    private func targeting(_ revision: Int64 = 7) -> CalendarForm.Targeting { .init(revision: revision, role: .private, scope: scope) }

    @Test func theBlockCopyIsTheUXStringsAndTheWeeklySummariesAreFormattedByTheModel() {
        #expect(BlockCopy.title == "Block this time" && BlockCopy.once == "Blocked. Your page skips it." && BlockCopy.justThisDay == "Just this day." && BlockCopy.notePlaceholder == "Note (only you can see it)")
        #expect(BlockCopy.onceLabel == "Once" && BlockCopy.weeklyLabel == "Weekly" && BlockCopy.untilLabel == "Until (optional)" && BlockCopy.clearDate == "Clear date" && BlockCopy.action == "Block")
        #expect(BlockCopy.shortDate("2026-12-04") == "Fri, Dec 4" && BlockCopy.shortDate("2026-12-07") == "Mon, Dec 7" && BlockCopy.shortDate("2027-01-01") == "Fri, Jan 1" && BlockCopy.shortDate("2026-02-30") == nil)
        #expect(BlockCopy.subtitle(date: "2026-12-04") == "Fri, Dec 4. People can’t book you then." && BlockCopy.subtitle(date: "nope") == nil)
        #expect(BlockCopy.repeatSummary(date: "2026-12-04", until: nil) == "Every Friday. No end date.")
        #expect(BlockCopy.repeatSummary(date: "2026-12-04", until: "2027-02-12") == "Every Friday until Fri, Feb 12.")
        #expect(BlockCopy.weekly(date: "2026-12-04", until: nil) == "Every Friday. No end date. Your page skips it.")
        #expect(BlockCopy.weekly(date: "2026-12-06", until: "2027-03-14") == "Every Sunday until Sun, Mar 14. Your page skips it.")
        #expect(BlockCopy.repeatSummary(date: "2026-12-04", until: "bad") == nil && BlockCopy.repeatSummary(date: "bad", until: nil) == nil)
        let weekdays = (0..<7).compactMap { BlockCopy.repeatSummary(date: CivilDate.add("2026-12-06", days: $0)!, until: nil) }
        #expect(weekdays == ["Every Sunday. No end date.", "Every Monday. No end date.", "Every Tuesday. No end date.", "Every Wednesday. No end date.", "Every Thursday. No end date.", "Every Friday. No end date.", "Every Saturday. No end date."])
    }

    @Test func blockEligibilityIsItsOwnRuleAndStaysHiddenUntilTheContractIsConfirmed() throws {
        let unconfirmed = try layout(try loaded(try read(), confirmed: false))
        #expect(unconfirmed.blockControl == .hidden(.blockUnconfirmed) && unconfirmed.controls.create == .enabled)
        #expect(BlockContract.confirmed == true)
        #expect(CalendarModel().blockContractConfirmed == true)
        let confirmed = try layout(try loaded(try read(), confirmed: true))
        #expect(confirmed.blockControl == .enabled)
        let noCapability = try layout(try loaded(try read(blockAllowed: nil), confirmed: true))
        #expect(noCapability.blockControl == .hidden(.capabilityClosed(blockedBy: [])))
        let closed = try layout(try loaded(try read(blockAllowed: false, blockedBy: ["something"]), confirmed: true))
        #expect(closed.blockControl == .hidden(.capabilityClosed(blockedBy: ["something"])))
        let notBlockable = try layout(try loaded(try read(blockable: false), confirmed: true))
        #expect(notBlockable.blockControl == .hidden(.dayNotWritable))
        let absentBlockable = try layout(try loaded(try read(blockable: nil), confirmed: true))
        #expect(absentBlockable.blockControl == .hidden(.dayNotWritable))
        let past = try layout(try loaded(try read(past: true), confirmed: true))
        #expect(past.blockControl == .hidden(.dayPast))
        let noRevision = try layout(try loaded(try read(revision: false), confirmed: true))
        #expect(noRevision.blockControl == .hidden(.noRevision))
        let stale = try layout(try loaded(try read(), confirmed: true, stale: true))
        #expect(stale.blockControl == .hidden(.stale) && stale.isStale)
    }

    @Test func blockDoesNotDependOnMakeAvailableEligibilityAndMakeDoesNotDependOnBlock() throws {
        let createClosedBlockOpen = try layout(try loaded(try read(createAllowed: false), confirmed: true))
        #expect(createClosedBlockOpen.controls.create == .hidden(.capabilityClosed(blockedBy: [])) && createClosedBlockOpen.blockControl == .enabled)
        let createOpenBlockClosed = try layout(try loaded(try read(blockAllowed: false), confirmed: true))
        #expect(createOpenBlockClosed.controls.create == .enabled && createOpenBlockClosed.blockControl == .hidden(.capabilityClosed(blockedBy: [])))
        let courtsEmpty = try P.decode(P.read(days: [{ var d = P.day(date); d["writable"] = false; d["blockable"] = true; return d }()]) { json in
            json["courts"] = ["state": "confirmed_empty", "orderedBy": "name", "list": [P.JSON]()] as P.JSON
            json["capabilities"] = ["create": ["allowed": false, "blockedBy": ["courts_none_listed"]], "edit": ["allowed": false, "blockedBy": ["courts_none_listed"]],
                                    "remove": ["allowed": false, "blockedBy": ["courts_none_listed"]], "block": ["allowed": true, "blockedBy": [String]()]] as P.JSON
            json["prerequisite"] = NSNull()
        })
        let model = try loaded(courtsEmpty, confirmed: true)
        let value = try layout(model)
        let closedByCourts = ControlAvailability.hidden(.capabilityClosed(blockedBy: ["courts_none_listed"]))
        #expect(value.controls == CalendarControls(create: .enabled, edit: closedByCourts, remove: closedByCourts, createNeedsCourt: true) && value.blockControl == .enabled)
    }

    @Test func theWeekCarriesTheBlockControlPerColumnUnderTheSameRule() throws {
        let weekScope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-06", view: .week)
        let dates = try #require(CivilDate.week(from: "2026-12-06"))
        var days = dates.map { value -> P.JSON in var d = P.day(value); d["writable"] = true; d["blockable"] = true; return d }
        days[3]["blockable"] = false
        days[4]["past"] = true
        let read = try P.decode(P.read(days: days) { json in
            json["capabilities"] = ["create": ["allowed": true, "blockedBy": [String]()], "edit": ["allowed": true, "blockedBy": [String]()], "remove": ["allowed": true, "blockedBy": [String]()], "block": ["allowed": true, "blockedBy": [String]()]] as P.JSON
        })
        let calendarDays = dates.map { value -> [String: Any] in ["date": value, "title": "Day", "isToday": false, "canAdd": false, "addStart": NSNull(), "emptyText": "Free", "items": [[String: Any]]()] }
        let calendarJSON: [String: Any] = ["timezone": P.zone, "today": "2026-12-06", "title": "Week", "days": calendarDays]
        let calendar = try VamoJSON.decoder().decode(CalendarDays.self, from: JSONSerialization.data(withJSONObject: calendarJSON))
        for confirmed in [false, true] {
            var model = CalendarModel(blockContractConfirmed: confirmed)
            let maybe = model.begin(scope: weekScope, role: .private)
            let ticket = try #require(maybe)
            model.applyAvailability(read, ticket: ticket, current: weekScope, cancelled: false)
            model.applyCalendar(calendar, ticket: ticket, current: weekScope, cancelled: false)
            guard case .grid(let grid) = model.renderWeek() else { Issue.record("expected a grid"); return }
            let controls = grid.columns.map(\.day.blockControl)
            if confirmed {
                #expect(controls == [.enabled, .enabled, .enabled, .hidden(.dayNotWritable), .hidden(.dayPast), .enabled, .enabled])
            } else {
                #expect(controls.allSatisfy { $0 == .hidden(.blockUnconfirmed) })
            }
            model.scopeChanged(current: weekScope)
            let moved = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-13", view: .week)
            model.scopeChanged(current: moved)
            #expect(model.blockContractConfirmed == confirmed)
        }
    }

    @Test func theBlockFormStartsFromTheSlotWithOneHourOnceNoUntilAndAnEmptyPrivateNote() throws {
        let model = try loaded(try read(), confirmed: true)
        let value = try layout(model)
        let form = CalendarForm.block(date: date, startingAt: P.at(date, 15), layout: value, targeting: targeting())
        #expect(form.kind == .block && form.start == P.at(date, 15) && form.end == P.at(date, 16) && form.repeatChoice == .once && form.repeatChoices == [.once, .everyWeek])
        #expect(form.until == nil && form.note.isEmpty && form.note.trimmed == nil && form.phase == .editing && form.errors.isEmpty && form.formError == nil)
        #expect(form.firstEligibleUntil == "2026-12-14" && form.date == date)
        let late = CalendarForm.block(date: date, startingAt: P.at(date, 23, 30), layout: value, targeting: targeting())
        #expect(late.end == value.day.frame.end)
        let make = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 11), targeting: targeting())
        #expect(make.firstEligibleUntil == nil)
    }

    @Test func theUntilDateOnlyExistsForWeeklyAndEveryChangeToOnceClearsIt() throws {
        let value = try layout(try loaded(try read(), confirmed: true))
        var form = CalendarForm.block(date: date, startingAt: P.at(date, 15), layout: value, targeting: targeting())
        let onceRefused = form.setUntil("2026-12-21")
        #expect(onceRefused == false && form.until == nil)
        let switched = form.setRepeat(.everyWeek)
        #expect(switched)
        let accepted = form.setUntil("2026-12-21")
        let garbage = form.setUntil("2026-02-30")
        #expect(accepted && garbage == false && form.until == "2026-12-21")
        let cleared = form.setUntil(nil)
        #expect(cleared && form.until == nil)
        _ = form.setUntil("2027-01-04")
        let back = form.setRepeat(.once)
        #expect(back && form.until == nil && form.repeatChoice == .once)
        var make = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 11), targeting: targeting())
        let makeUntil = make.setUntil("2026-12-21")
        #expect(makeUntil == false && make.until == nil)
    }

    @Test func thePrivateNoteIsCappedTrimmedAndRedactedInEveryDescription() throws {
        let value = try layout(try loaded(try read(), confirmed: true))
        var form = CalendarForm.block(date: date, startingAt: P.at(date, 15), layout: value, targeting: targeting())
        form.setNote("  \(secret)  ")
        #expect(form.note.trimmed == secret && form.note.text == "  \(secret)  " && !form.note.isEmpty)
        form.setNote(String(repeating: "x", count: 250))
        #expect(form.note.text.count == 200 && form.note.trimmed?.count == 200)
        form.setNote("   \n\t ")
        #expect(form.note.isEmpty && form.note.trimmed == nil)
        form.setNote(secret)
        for text in [String(describing: form.note), String(reflecting: form.note), "\(form.note)", String(describing: form), String(reflecting: form), "\(form)"] {
            #expect(!text.contains("Dentist") && !text.contains("biopsy"), "\(text.prefix(80))")
        }
        #expect(String(describing: form.note) == "PrivateNote(redacted)")
        #expect(PrivateNote.limit == 200 && BlockCopy.notePlaceholder.contains("only you can see it"))
    }

    @Test func theNoteNeverEntersTheModelLayoutsLabelsOrRefusalsNoMatterWhatTheFormHolds() throws {
        let model = try loaded(try read(fragments: [P.fragment("frag_a", P.at(date, 9), P.at(date, 12))]), confirmed: true)
        let value = try layout(model)
        var form = CalendarForm.block(date: date, startingAt: P.at(date, 15), layout: value, targeting: targeting())
        form.setNote(secret)
        form.setRepeat(.everyWeek)
        _ = form.setUntil("2027-01-04")
        let outputs: [String] = [String(reflecting: model), String(reflecting: value), String(reflecting: value.layout), String(reflecting: value.day),
                                 value.layout.entries.map { [$0.id, $0.sourceId, $0.visibleLabel, $0.accessibilityLabel, $0.timeText].joined(separator: "|") }.joined(separator: "\n"),
                                 value.layout.rows.map(\.label).joined(),
                                 BlockCopy.subtitle(date: date) ?? "", BlockCopy.weekly(date: date, until: "2027-01-04") ?? "", BlockCopy.once]
        for text in outputs { #expect(!text.contains("Dentist") && !text.contains("biopsy")) }
        let refusal = try #require(CalendarRefusal(error: APIError(code: "conflict", message: "This overlaps Busy at 9 AM.", status: 409,
            details: .object(["reason": .string("overlaps_busy"), "field": .string("end"), "kind": .string("busy"), "date": .string(date), "revision": .number(8)]))))
        form.apply(refusal: refusal)
        #expect(!String(reflecting: refusal).contains("Dentist") && !(form.formError ?? "").contains("Dentist") && form.errors.values.allSatisfy { !$0.message.contains("Dentist") })
        let labels = Mirror(reflecting: refusal).children.compactMap(\.label) + Mirror(reflecting: value.layout.entries[0]).children.compactMap(\.label) + Mirror(reflecting: value.day).children.compactMap(\.label)
        #expect(!labels.contains { $0.lowercased().contains("note") })
        #expect(form.note.trimmed == secret)
    }

    @Test func saveIsFailClosedUntilTheLayoutSaysBlockIsEnabledAndTheOldEntryPointsNeverBuildABlockRequest() throws {
        let unconfirmed = try layout(try loaded(try read(), confirmed: false))
        var form = CalendarForm.block(date: date, startingAt: P.at(date, 15), layout: unconfirmed, targeting: targeting())
        let legacy = CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)
        #expect(form.saveBlock(controls: legacy) == .controlHidden(.blockUnconfirmed))
        #expect(form.saveBlock(layout: unconfirmed) == .controlHidden(.blockUnconfirmed))
        let hiddenRequest = form.beginSubmit(layout: unconfirmed)
        #expect(hiddenRequest == nil && form.phase == .editing)
        let confirmed = try layout(try loaded(try read(), confirmed: true))
        #expect(form.saveBlock(layout: confirmed) == nil)
        let legacyRequest = form.beginSubmit(controls: legacy)
        #expect(legacyRequest == nil && form.phase == .editing)
        let builtRequest = form.beginSubmit(layout: confirmed)
        #expect(builtRequest != nil && form.phase == .submitting)
        var editing = CalendarForm.block(date: date, startingAt: P.at(date, 15), layout: confirmed, targeting: targeting())
        editing.setStart(nil)
        #expect(editing.saveBlock(layout: confirmed) == .startMissing)
        editing.setStart(P.at(date, 15))
        editing.setEnd(nil)
        #expect(editing.saveBlock(layout: confirmed) == .endMissing)
        editing.setEnd(P.at(date, 14))
        #expect(editing.saveBlock(layout: confirmed) == nil)
        form = editing
        let closed = try layout(try loaded(try read(blockAllowed: false, blockedBy: ["x"]), confirmed: true))
        #expect(form.saveBlock(layout: closed) == .controlHidden(.capabilityClosed(blockedBy: ["x"])))
        let stale = try layout(try loaded(try read(), confirmed: true, stale: true))
        #expect(form.saveBlock(layout: stale) == .controlHidden(.stale))
        var make = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 11), targeting: targeting())
        #expect(make.saveBlock(layout: confirmed) == nil)
        let makeRequest = make.beginSubmit(layout: confirmed)
        #expect(makeRequest != nil)
    }

    @Test func theNewBlockRefusalsMapToTheirFieldsAndKeepTheServersOwnMessage() throws {
        func refusal(_ reason: String, field: String, message: String, status: Int = 400, extra: [String: JSONValue] = [:]) throws -> CalendarRefusal {
            var details: [String: JSONValue] = ["reason": .string(reason), "field": .string(field)]
            for (key, value) in extra { details[key] = value }
            return try #require(CalendarRefusal(error: APIError(code: status == 409 ? "conflict" : "bad_request", message: message, status: status, details: .object(details))))
        }
        let until = try refusal("until_too_early", field: "until", message: "Pick a date at least one week after the first block.")
        #expect(until.reason == .untilTooEarly && until.field == .until && until.disposition == .inline(.until) && until.message == "Pick a date at least one week after the first block.")
        let clock = try refusal("weekly_clock_change", field: "recurrence", message: "Weekly can’t repeat across a clock change.")
        #expect(clock.reason == .weeklyClockChange && clock.field == .recurrence && clock.disposition == .inline(.recurrence))
        let booked = try refusal("overlaps_booked", field: "end", message: "This overlaps Private lesson at 3 PM.", status: 409, extra: ["kind": .string("booked"), "date": .string(date)])
        #expect(booked.reason == .overlapsBooked(.init(startsAt: nil, endsAt: nil, date: date)) && booked.disposition == .inline(.end) && booked.message == "This overlaps Private lesson at 3 PM.")
        let passed = try refusal("start_passed", field: "start", message: "Pick a time that hasn’t passed.")
        #expect(passed.reason == .startPassed && passed.disposition == .inline(.start))
        let fold = try refusal("fold_unrepresentable", field: "start", message: "That time can’t be saved on this day.")
        #expect(fold.reason == .foldUnrepresentable && fold.disposition == .inline(.start))
        let weeklyScope = try refusal("scope_unsupported", field: "recurrence", message: "That change isn’t available for this time.")
        #expect(weeklyScope.reason == .scopeUnsupported && weeklyScope.disposition == .inline(.recurrence))
        let value = try layout(try loaded(try read(), confirmed: true))
        var form = CalendarForm.block(date: date, startingAt: P.at(date, 15), layout: value, targeting: targeting())
        form.setRepeat(.everyWeek)
        _ = form.setUntil("2026-12-10")
        form.setNote(secret)
        form.apply(refusal: until)
        #expect(form.errors[.until]?.message == "Pick a date at least one week after the first block." && form.until == "2026-12-10" && form.note.trimmed == secret && form.phase == .editing && form.start == P.at(date, 15) && form.end == P.at(date, 16))
        _ = form.setUntil("2026-12-21")
        #expect(form.errors[.until] == nil)
    }

    @Test func aStaleBlockKeepsTheSheetLikeAnAddAndOnlyAnExplicitRefreshedSaveCanSendIt() throws {
        let model = try loaded(try read(), confirmed: true)
        let value = try layout(model)
        var form = CalendarForm.block(date: date, startingAt: P.at(date, 15), layout: value, targeting: targeting(7))
        form.setNote(secret)
        let stale = try #require(CalendarRefusal(error: APIError(code: "conflict", message: "Your calendar changed. Try again.", status: 409,
            details: .object(["reason": .string("stale_revision"), "field": .string("none"), "revision": .number(8)]))))
        form.apply(refusal: stale)
        #expect(form.phase == .editing && form.revisionStale && form.formError == "Your calendar changed. Try again." && form.saveBlock(layout: value) == .refreshPending && form.note.trimmed == secret)
        let sameRevision = form.refresh(layout: value, scope: scope)
        #expect(sameRevision == .adopted && form.targeting.revision == 7)
        var held = CalendarForm.block(date: date, startingAt: P.at(date, 15), layout: value, targeting: targeting(7))
        held.apply(refusal: stale)
        let newer = try P.decode(P.read(days: [{ var d = P.day(date); d["writable"] = true; d["blockable"] = true; return d }()]) { json in
            json["revision"] = 8
            json["capabilities"] = ["create": ["allowed": true, "blockedBy": [String]()], "edit": ["allowed": true, "blockedBy": [String]()], "remove": ["allowed": true, "blockedBy": [String]()], "block": ["allowed": true, "blockedBy": [String]()]] as P.JSON
        })
        let newerLayout = try layout(try loaded(newer, confirmed: true))
        let adopted = held.refresh(layout: newerLayout, scope: scope)
        #expect(adopted == .adopted && !held.revisionStale && held.targeting.revision == 8 && held.saveBlock(layout: newerLayout) == nil && held.start == P.at(date, 15) && held.end == P.at(date, 16))
        #expect(held.reselection(layout: newerLayout, scope: scope) == .notNeeded)
        var overlapping = CalendarForm.block(date: date, startingAt: P.at(date, 9), layout: value, targeting: targeting(7))
        overlapping.apply(refusal: stale)
        let occupied = try layout(try loaded(try read(fragments: [P.fragment("frag_a", P.at(date, 9), P.at(date, 12))]), confirmed: true))
        let noFit = overlapping.refresh(layout: occupied, scope: scope)
        #expect(noFit == .draftNoLongerFits && overlapping.saveBlock(layout: occupied) == .draftNoLongerFits && overlapping.start == P.at(date, 9))
    }
}
