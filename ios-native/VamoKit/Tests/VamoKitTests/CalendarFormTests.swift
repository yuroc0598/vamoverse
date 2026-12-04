import Foundation
import Testing
@testable import VamoKit

struct CalendarFormTests {
    private typealias P = AvailabilityPayloads
    private typealias D = CalendarTestData
    private let date = "2026-12-07"
    private let scope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)
    private let enabled = CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)

    private func targeting(_ revision: Int64 = 7, role: AvailabilityRole? = .private) -> CalendarForm.Targeting { .init(revision: revision, role: role, scope: scope) }

    private func entry(recurrence: String = "weekly", court: P.JSON? = nil) throws -> GridEntry {
        let f = P.frame(date)
        let read = try P.decode(P.read(days: [P.day(date, occurrences: [P.occurrence("r:avr_1@\(date)", ruleRef: "r:avr_1", recurrence: recurrence, source: (P.at(date, 10), P.at(date, 12)),
                                                                                    fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 12))], court: court)])]))
        guard case .known(let day)? = read.state(for: date) else { throw Missing() }
        _ = f
        let sources = CalendarModel.sources(day: day, items: [])
        let layout = try #require(DayGridLayout.build(date: date, timeZoneId: P.zone, sources: sources, busyKnown: true, itemCount: 0, blockCount: 0))
        return try #require(layout.entries.first { $0.kind == .available })
    }

    private struct Missing: Error {}

    private func json<T: Encodable>(_ value: T) throws -> NSDictionary { try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? NSDictionary) }

    private func refusal(_ reason: String, field: String, status: Int = 400, revision: Int64? = 7, days: Bool = true, extra: [String: JSONValue] = [:]) throws -> CalendarRefusal {
        var details: [String: JSONValue] = ["reason": .string(reason), "field": .string(field), "asOf": .string("2026-12-03T20:20:00.000Z")]
        if let revision { details["revision"] = .number(Double(revision)) }
        if days { details["days"] = .array([]) }
        for (key, value) in extra { details[key] = value }
        return try #require(CalendarRefusal(error: APIError(code: status == 409 ? "conflict" : "bad_request", message: "words for \(reason)", status: status, details: .object(details))))
    }

    @Test func makeStartsFromTheTappedSlotWithDefaultCourtAndOnceAndSendsTheDateOnlyAddPayload() throws {
        var form = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 11), targeting: targeting())
        #expect(form.court == .defaultCourt && form.repeatChoice == .once && form.repeatChoices == [.once, .everyWeek] && form.phase == .editing && form.saveBlock(controls: enabled) == nil)
        let maybeRequest = form.beginSubmit(controls: enabled)
        let request = try #require(maybeRequest)
        guard case .add(let add) = request else { Issue.record("expected add"); return }
        #expect(try json(add) == ["date": date, "startsAt": P.iso(P.at(date, 10)), "endsAt": P.iso(P.at(date, 11)), "recurrence": "once", "court": ["mode": "default"], "revision": 7, "role": "private"])
        var weekly = CalendarForm.make(date: date, start: P.at(date, 9), end: P.at(date, 10), targeting: targeting(8, role: nil))
        weekly.setRepeat(.everyWeek)
        weekly.setCourt(.explicit("crt_2"))
        guard case .add(let second)? = weekly.beginSubmit(controls: enabled) else { Issue.record("expected add"); return }
        #expect(try json(second) == ["date": date, "startsAt": P.iso(P.at(date, 9)), "endsAt": P.iso(P.at(date, 10)), "recurrence": "weekly", "court": ["mode": "explicit", "courtId": "crt_2"], "revision": 8])
    }

    @Test func editStartsFromTheSelectedFragmentAndSendsItsExactVisibleSpanTheOpaqueRefAndTheChosenScope() throws {
        let selected = try entry()
        var form = try #require(CalendarForm.edit(date: date, entry: selected, targeting: targeting()))
        #expect(form.start == P.at(date, 10) && form.end == P.at(date, 12) && form.court == .defaultCourt && form.repeatChoice == .everyWeek && form.repeatChoices == [.once, .everyWeek])
        form.setStart(P.at(date, 10, 30))
        guard case .edit(let every)? = form.beginSubmit(controls: enabled) else { Issue.record("expected edit"); return }
        #expect(try json(every) == ["occurrenceRef": "r:avr_1@\(date)", "scope": "every_week", "visible": ["startsAt": P.iso(P.at(date, 10)), "endsAt": P.iso(P.at(date, 12))],
                                     "next": ["startsAt": P.iso(P.at(date, 10, 30)), "endsAt": P.iso(P.at(date, 12))], "court": ["mode": "default"], "revision": 7, "role": "private"])
        var once = try #require(CalendarForm.edit(date: date, entry: selected, targeting: targeting()))
        let setOnce = once.setRepeat(.once)
        #expect(setOnce)
        guard case .edit(let justThis)? = once.beginSubmit(controls: enabled) else { Issue.record("expected edit"); return }
        let body = try json(justThis)
        #expect(body["scope"] as? String == "once" && body["next"] as? NSDictionary == ["startsAt": P.iso(P.at(date, 10)), "endsAt": P.iso(P.at(date, 12))])
        let text = String(decoding: try JSONEncoder().encode(justThis), as: UTF8.self)
        #expect(!text.contains("frag_a") && !text.contains("fragmentId"))
    }

    @Test func aOneTimeBlockOffersOnlyOnceAndCannotBeSwitchedToEveryWeek() throws {
        var form = try #require(CalendarForm.edit(date: date, entry: try entry(recurrence: "once"), targeting: targeting()))
        #expect(form.repeatChoice == .once && form.repeatChoices == [.once])
        let switched = form.setRepeat(.everyWeek)
        #expect(switched == false && form.repeatChoice == .once)
        guard case .edit(let edit)? = form.beginSubmit(controls: enabled) else { Issue.record("expected edit"); return }
        #expect(edit.scope == .once)
    }

    @Test func anExplicitCourtSurvivesEditAndADeletedExplicitCourtIsNeverSilentlyReplacedByTheDefault() throws {
        let explicit: P.JSON = ["intent": "explicit", "state": "resolved", "id": "crt_2", "name": "Mission"]
        var kept = try #require(CalendarForm.edit(date: date, entry: try entry(court: explicit), targeting: targeting()))
        #expect(kept.court == .explicit("crt_2"))
        guard case .edit(let keptEdit)? = kept.beginSubmit(controls: enabled) else { Issue.record("expected edit"); return }
        #expect(keptEdit.court == .explicit("crt_2"))
        let deleted: P.JSON = ["intent": "explicit", "state": "unavailable", "id": NSNull(), "name": NSNull()]
        var gone = try #require(CalendarForm.edit(date: date, entry: try entry(court: deleted), targeting: targeting()))
        let goneRequest = gone.beginSubmit(controls: enabled)
        #expect(gone.court == .needsChoice && gone.saveBlock(controls: enabled) == .courtNeedsChoice && goneRequest == nil && gone.phase == .editing)
        gone.setCourt(.explicit("crt_1"))
        #expect(gone.saveBlock(controls: enabled) == nil)
        var removing = try #require(CalendarForm.remove(date: date, entry: try entry(court: deleted), targeting: targeting()))
        let removeBlock = removing.saveBlock(controls: enabled)
        let removeRequest = removing.beginSubmit(controls: enabled)
        #expect(removeBlock == nil && removeRequest != nil)
    }

    @Test func removeSendsOnlyTheRefTheVisibleSpanTheScopeAndTheRevision() throws {
        var form = try #require(CalendarForm.remove(date: date, entry: try entry(), targeting: targeting(9, role: nil)))
        form.setRepeat(.once)
        guard case .remove(let remove)? = form.beginSubmit(controls: enabled) else { Issue.record("expected remove"); return }
        #expect(try json(remove) == ["occurrenceRef": "r:avr_1@\(date)", "scope": "once", "visible": ["startsAt": P.iso(P.at(date, 10)), "endsAt": P.iso(P.at(date, 12))], "revision": 9])
        let busy = try busyEntry()
        #expect(CalendarForm.edit(date: date, entry: busy, targeting: targeting()) == nil && CalendarForm.remove(date: date, entry: busy, targeting: targeting()) == nil)
    }

    private func busyEntry() throws -> GridEntry {
        let f = P.frame(date)
        let read = try P.decode(P.read(days: [P.day(date, busy: [P.busy("blk", P.at(date, 13), P.at(date, 14), day: f)])]))
        guard case .known(let day)? = read.state(for: date) else { throw Missing() }
        let layout = try #require(DayGridLayout.build(date: date, timeZoneId: P.zone, sources: CalendarModel.sources(day: day, items: []), busyKnown: true, itemCount: 0, blockCount: 1))
        return try #require(layout.entries.first)
    }

    @Test func saveIsBlockedForEachNamedReasonAndNeverForTimeRulesTheServerOwns() throws {
        let hidden = CalendarControls(create: .hidden(.capabilityClosed(blockedBy: ["x"])), edit: .enabled, remove: .enabled)
        var form = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 11), targeting: targeting())
        let hiddenRequest = form.beginSubmit(controls: hidden)
        #expect(form.saveBlock(controls: hidden) == .controlHidden(.capabilityClosed(blockedBy: ["x"])) && hiddenRequest == nil)
        form.setStart(nil)
        #expect(form.saveBlock(controls: enabled) == .startMissing)
        form.setStart(P.at(date, 10))
        form.setEnd(nil)
        #expect(form.saveBlock(controls: enabled) == .endMissing)
        form.setEnd(P.at(date, 9))
        #expect(form.saveBlock(controls: enabled) == nil)
        form.setEnd(P.at(date, 10))
        #expect(form.saveBlock(controls: enabled) == nil)
        let first = form.beginSubmit(controls: enabled)
        #expect(first != nil && form.phase == .submitting && form.saveBlock(controls: enabled) == .submitting)
        let second = form.beginSubmit(controls: enabled)
        #expect(second == nil)
        form.succeeded()
        #expect(form.saveBlock(controls: enabled) == .done && form.phase == .done)
        var past = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 11), targeting: targeting())
        #expect(past.saveBlock(controls: CalendarControls(create: .hidden(.dayPast), edit: .enabled, remove: .enabled)) == .controlHidden(.dayPast))
        _ = past.beginSubmit(controls: enabled)
        past.abandonSubmit()
        #expect(past.phase == .editing)
    }

    @Test func anInlineRefusalKeepsEveryEnteredValueAttachesToItsFieldAndOnlyEditingThatFieldClearsIt() throws {
        var form = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 10, 20), targeting: targeting())
        form.setRepeat(.everyWeek)
        form.setCourt(.explicit("crt_2"))
        _ = form.beginSubmit(controls: enabled)
        form.apply(refusal: try refusal("below_minimum", field: "end", extra: ["minutes": .number(60), "role": .string("private")]))
        #expect(form.phase == .editing && form.start == P.at(date, 10) && form.end == P.at(date, 10, 20) && form.court == .explicit("crt_2") && form.repeatChoice == .everyWeek)
        #expect(form.errors[.end] == CalendarForm.FieldError(reason: .belowMinimum(minutes: 60, role: .private), message: "words for below_minimum") && form.errors.count == 1 && form.formError == nil)
        form.setStart(P.at(date, 9, 40))
        #expect(form.errors[.end] != nil)
        form.setEnd(P.at(date, 11))
        #expect(form.errors.isEmpty && form.court == .explicit("crt_2"))
        _ = form.beginSubmit(controls: enabled)
        form.apply(refusal: try refusal("court_unavailable", field: "court", extra: ["courtId": .string("crt_2")]))
        #expect(form.errors[.court]?.reason == .courtUnavailable(courtId: "crt_2") && form.court == .explicit("crt_2"))
        form.setCourt(.defaultCourt)
        #expect(form.errors[.court] == nil)
        _ = form.beginSubmit(controls: enabled)
        form.apply(refusal: try refusal("scope_unsupported", field: "recurrence"))
        #expect(form.errors[.recurrence] != nil)
        form.setRepeat(.once)
        #expect(form.errors.isEmpty)
    }

    @Test func aFormLevelRefusalAndATransportFailureKeepTheDraftAndShowTheServersOrPlainMessage() throws {
        var form = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 11), targeting: targeting())
        _ = form.beginSubmit(controls: enabled)
        form.apply(refusal: try refusal("range_invalid", field: "none", days: false, extra: [:]))
        #expect(form.formError == "words for range_invalid" && form.errors.isEmpty && form.phase == .editing && form.start == P.at(date, 10) && !form.routeToOffer)
        _ = form.beginSubmit(controls: enabled)
        #expect(form.formError == nil)
        form.applyFailure(APIError(code: "offline", message: "No connection", status: 0))
        #expect(form.formError == "No connection" && form.phase == .editing && form.end == P.at(date, 11))
        _ = form.beginSubmit(controls: enabled)
        form.apply(refusal: try refusal("length_missing", field: "none", days: false))
        #expect(form.routeToOffer && form.formError == "words for length_missing" && form.phase == .editing)
    }

    @Test func aStaleRefusalKeepsTheDraftBlocksSaveAndRequiresAnExplicitReselect() throws {
        var form = try #require(CalendarForm.edit(date: date, entry: try entry(), targeting: targeting(7)))
        form.setEnd(P.at(date, 11, 30))
        _ = form.beginSubmit(controls: enabled)
        form.apply(refusal: try refusal("stale_fragment", field: "none", status: 409, revision: 8))
        #expect(form.phase == .staleNeedsReselect && form.saveBlock(controls: enabled) == .needsReselect && form.end == P.at(date, 11, 30) && form.start == P.at(date, 10) && form.formError == "Your calendar changed. Select the available time again.")
        form.setStart(P.at(date, 10, 15))
        let blockedRequest = form.beginSubmit(controls: enabled)
        #expect(form.saveBlock(controls: enabled) == .needsReselect && blockedRequest == nil && form.targeting.revision == 7)
        let refreshed = CalendarForm.Target(occurrenceKey: "r:avr_1@\(date)", recurrence: .weekly, fragmentId: "frag_b", visible: UTCSpan(startsAt: P.at(date, 10), endsAt: P.at(date, 11)))
        let withoutTarget = form.reselect(targeting: targeting(8), target: nil)
        #expect(withoutTarget == false && form.phase == .staleNeedsReselect)
        let reselected = form.reselect(targeting: targeting(8), target: refreshed)
        #expect(reselected)
        #expect(form.phase == .editing && form.targeting.revision == 8 && form.target == refreshed && form.start == P.at(date, 10, 15) && form.end == P.at(date, 11, 30) && form.formError == nil && form.errors.isEmpty)
        guard case .edit(let edit)? = form.beginSubmit(controls: enabled) else { Issue.record("expected edit"); return }
        #expect(edit.revision == 8 && edit.visible == refreshed.visible && edit.next == UTCSpan(startsAt: P.at(date, 10, 15), endsAt: P.at(date, 11, 30)))
        var notStale = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 11), targeting: targeting(7))
        let early = notStale.reselect(targeting: targeting(9), target: nil)
        #expect(early == false && notStale.targeting.revision == 7)
        var make = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 11), targeting: targeting(7))
        _ = make.beginSubmit(controls: enabled)
        make.apply(refusal: try refusal("stale_revision", field: "none", status: 409, revision: 8))
        #expect(make.phase == .editing && make.revisionStale && make.formError == "words for stale_revision" && make.targeting.revision == 7)
        #expect(make.start == P.at(date, 10) && make.end == P.at(date, 11) && make.court == .defaultCourt)
        #expect(make.saveBlock(controls: enabled) == .refreshPending)
    }

    @Test func aReselectedOneTimeBlockDoesNotSilentlyChangeAnEveryWeekChoice() throws {
        var form = try #require(CalendarForm.edit(date: date, entry: try entry(), targeting: targeting(7)))
        #expect(form.repeatChoice == .everyWeek)
        _ = form.beginSubmit(controls: enabled)
        form.apply(refusal: try refusal("target_not_active_on_date", field: "none", status: 409, revision: 8))
        let onceTarget = CalendarForm.Target(occurrenceKey: "o:avo_9@\(date)", recurrence: .once, fragmentId: "frag_o", visible: UTCSpan(startsAt: P.at(date, 10), endsAt: P.at(date, 12)))
        let reselected = form.reselect(targeting: targeting(8), target: onceTarget)
        #expect(reselected)
        let blocked = form.beginSubmit(controls: enabled)
        #expect(form.repeatChoice == .everyWeek && form.repeatChoices == [.once] && form.saveBlock(controls: enabled) == .repeatNotAvailable && blocked == nil)
        let switchedBack = form.setRepeat(.once)
        #expect(switchedBack && form.saveBlock(controls: enabled) == nil)
    }

    @Test func theApprovedSelectAgainCopyIsOnlyForStaleRevisionOrFragmentOnEditAndRemoveAndEverythingElseKeepsItsOwnError() throws {
        let selectAgain = "Your calendar changed. Select the available time again."
        for reason in ["stale_revision", "stale_fragment"] {
            var edit = try #require(CalendarForm.edit(date: date, entry: try entry(), targeting: targeting()))
            _ = edit.beginSubmit(controls: enabled)
            edit.apply(refusal: try refusal(reason, field: "none", status: 409, revision: 8))
            #expect(edit.formError == selectAgain && edit.phase == .staleNeedsReselect && !edit.revisionStale)
            var remove = try #require(CalendarForm.remove(date: date, entry: try entry(), targeting: targeting()))
            _ = remove.beginSubmit(controls: enabled)
            remove.apply(refusal: try refusal(reason, field: "none", status: 409, revision: 8))
            #expect(remove.formError == selectAgain && remove.phase == .staleNeedsReselect)
        }
        for reason in ["target_not_active_on_date", "day_unknown"] {
            var edit = try #require(CalendarForm.edit(date: date, entry: try entry(), targeting: targeting()))
            _ = edit.beginSubmit(controls: enabled)
            edit.apply(refusal: try refusal(reason, field: "none", status: 409, revision: 8))
            #expect(edit.formError == "words for \(reason)" && edit.phase == .staleNeedsReselect)
        }
        var make = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 11), targeting: targeting())
        _ = make.beginSubmit(controls: enabled)
        make.apply(refusal: try refusal("day_unknown", field: "none", status: 409, revision: 8))
        #expect(make.formError == "words for day_unknown" && make.phase == .editing && make.revisionStale && make.saveBlock(controls: enabled) == .refreshPending)
        #expect(CalendarFormCopy.selectAgain == selectAgain)
    }

    private func layout(fragments: [P.JSON], busy: [P.JSON] = [], revision: Int = 8, role: String = "private", calendarFails: Bool = false) throws -> DayModelLayout? {
        let f = P.frame(date)
        _ = f
        var day = P.day(date, occurrences: fragments.isEmpty ? [] : [P.occurrence("r:avr_1@\(date)", ruleRef: "r:avr_1", source: (P.at(date, 8), P.at(date, 20)), fragments: fragments)], busy: busy)
        day["writable"] = true
        let read = try P.decode(P.read(days: [day]) { json in
            json["revision"] = revision
            json["role"] = role
            json["capabilities"] = ["create": ["allowed": true, "blockedBy": [String]()], "edit": ["allowed": true, "blockedBy": [String]()], "remove": ["allowed": true, "blockedBy": [String]()]] as P.JSON
        })
        var model = CalendarModel()
        let maybe = model.begin(scope: scope, role: .private)
        let ticket = try #require(maybe)
        model.applyAvailability(read, ticket: ticket, current: scope, cancelled: false)
        model.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: ticket, current: scope, cancelled: false)
        if calendarFails {
            let next = model.begin(scope: scope, role: .private)
            let second = try #require(next)
            model.failCalendar(APIError(code: "offline", message: "offline", status: 0), ticket: second, current: scope, cancelled: false)
        }
        guard case .layout(let value) = model.renderDay(date) else { return nil }
        return value
    }

    private func staleEdit(kind: CalendarForm.Kind = .edit) throws -> CalendarForm {
        var form = kind == .edit ? try #require(CalendarForm.edit(date: date, entry: try entry(), targeting: targeting(7))) : try #require(CalendarForm.remove(date: date, entry: try entry(), targeting: targeting(7)))
        if kind == .edit { form.setEnd(P.at(date, 11, 30)) }
        _ = form.beginSubmit(controls: enabled)
        form.apply(refusal: try refusal("stale_fragment", field: "none", status: 409, revision: 8))
        return form
    }

    @Test func theInSheetReselectionOffersOnlyEligibleAvailableSpansOnTheSameDateFromTheSameFreshReadAndNeverPreselects() throws {
        let f = P.frame(date)
        var form = try staleEdit()
        let value = try #require(try layout(fragments: [P.fragment("frag_b", P.at(date, 14), P.at(date, 15)), P.fragment("frag_a", P.at(date, 10), P.at(date, 11))], busy: [P.busy("blk", P.at(date, 12), P.at(date, 13), day: f)]))
        guard case .choices(let choices) = form.reselection(layout: value, scope: scope) else { Issue.record("expected choices"); return }
        #expect(choices.map(\.target.fragmentId) == ["frag_a", "frag_b"] && choices.allSatisfy { $0.entry.kind == .available && $0.target.occurrenceKey == "r:avr_1@\(date)" })
        #expect(choices.map(\.target.visible) == [UTCSpan(startsAt: P.at(date, 10), endsAt: P.at(date, 11)), UTCSpan(startsAt: P.at(date, 14), endsAt: P.at(date, 15))])
        #expect(form.phase == .staleNeedsReselect && form.target?.fragmentId == "frag_a" && form.targeting.revision == 7 && form.end == P.at(date, 11, 30))
        let blockedSave = form.beginSubmit(controls: enabled)
        #expect(blockedSave == nil)
        let picked = form.reselect(choices[1], layout: value, scope: scope)
        #expect(picked && form.phase == .editing && form.target?.fragmentId == "frag_b" && form.target?.visible == choices[1].target.visible && form.targeting.revision == 8 && form.start == P.at(date, 10) && form.end == P.at(date, 11, 30) && form.formError == nil)
        guard case .edit(let edit)? = form.beginSubmit(controls: enabled) else { Issue.record("expected edit on explicit save"); return }
        #expect(edit.revision == 8 && edit.visible == choices[1].target.visible && edit.next == UTCSpan(startsAt: P.at(date, 10), endsAt: P.at(date, 11, 30)))
    }

    @Test func theReselectionDistinguishesNoEligibleTargetWaitingAndNotNeededAndRefusesAChoiceThatIsNotInThatRead() throws {
        var form = try staleEdit(kind: .remove)
        let empty = try #require(try layout(fragments: []))
        #expect(form.reselection(layout: empty, scope: scope) == .noEligibleTarget)
        #expect(form.reselection(layout: nil, scope: scope) == .waiting)
        let stale = try #require(try layout(fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 11))], calendarFails: true))
        #expect(stale.isStale && form.reselection(layout: stale, scope: scope) == .waiting)
        let hitting = try layout(fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 11))], role: "hitting")
        #expect(hitting == nil || form.reselection(layout: hitting, scope: scope) == .waiting)
        let moved = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-08", view: .day)
        let current = try #require(try layout(fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 11))]))
        #expect(form.reselection(layout: current, scope: moved) == .waiting)
        guard case .choices(let choices) = form.reselection(layout: current, scope: scope) else { Issue.record("expected choices"); return }
        let other = try #require(try layout(fragments: [P.fragment("frag_z", P.at(date, 16), P.at(date, 17))]))
        let foreign = form.reselect(choices[0], layout: other, scope: scope)
        #expect(foreign == false && form.phase == .staleNeedsReselect)
        let withoutLayout = form.reselect(choices[0], layout: nil, scope: scope)
        #expect(withoutLayout == false)
        var editing = CalendarForm.make(date: date, start: P.at(date, 10), end: P.at(date, 11), targeting: targeting())
        #expect(editing.reselection(layout: current, scope: scope) == .notNeeded)
        var fresh = try #require(CalendarForm.edit(date: date, entry: try entry(), targeting: targeting()))
        #expect(fresh.reselection(layout: current, scope: scope) == .notNeeded)
        let ignored = fresh.reselect(choices[0], layout: current, scope: scope)
        #expect(ignored == false && fresh.targeting.revision == 7)
        _ = editing.beginSubmit(controls: enabled)
        let pickedRemove = form.reselect(choices[0], layout: current, scope: scope)
        #expect(pickedRemove && form.kind == .remove && form.target?.fragmentId == "frag_a" && form.phase == .editing)
    }

    @Test func theReselectionIsOnlyOfferedForTheFormsOwnRoleAndDate() throws {
        var hitting = try #require(CalendarForm.edit(date: date, entry: try entry(), targeting: .init(revision: 7, role: .hitting, scope: scope)))
        _ = hitting.beginSubmit(controls: enabled)
        hitting.apply(refusal: try refusal("stale_fragment", field: "none", status: 409, revision: 8))
        let value = try #require(try layout(fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 11))]))
        #expect(hitting.reselection(layout: value, scope: scope) == .waiting)
        var otherDate = try #require(CalendarForm.edit(date: "2026-12-08", entry: try entry(), targeting: targeting(7)))
        _ = otherDate.beginSubmit(controls: enabled)
        otherDate.apply(refusal: try refusal("stale_fragment", field: "none", status: 409, revision: 8))
        #expect(otherDate.reselection(layout: value, scope: scope) == .waiting)
    }
}
