import Foundation
import Testing
@testable import VamoKit

struct CalendarWriteSessionTests {
    private typealias P = AvailabilityPayloads
    private typealias D = CalendarTestData
    private let date = "2026-12-07"
    private let scope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)

    private func readJSON(revision: Int, fragments: [P.JSON], writable: Bool = true) -> P.JSON {
        P.read(days: [{
            var day = P.day(date, occurrences: fragments.isEmpty ? [] : [P.occurrence("r:avr_1@\(date)", ruleRef: "r:avr_1", source: (P.at(date, 10), P.at(date, 12)), fragments: fragments)])
            day["writable"] = writable
            return day
        }()]) { json in
            json["revision"] = revision
            json["capabilities"] = ["create": ["allowed": true, "blockedBy": [String]()], "edit": ["allowed": true, "blockedBy": [String]()], "remove": ["allowed": true, "blockedBy": [String]()]] as P.JSON
        }
    }

    private func model(revision: Int = 7, fragments: [P.JSON]? = nil) throws -> CalendarModel {
        var model = CalendarModel()
        let maybe = model.begin(scope: scope, role: .private)
        let ticket = try #require(maybe)
        let read = try P.decode(readJSON(revision: revision, fragments: fragments ?? [P.fragment("frag_a", P.at(date, 10), P.at(date, 12))]))
        model.applyAvailability(read, ticket: ticket, current: scope, cancelled: false)
        model.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: ticket, current: scope, cancelled: false)
        return model
    }

    private func targeting(_ revision: Int64 = 7) -> CalendarForm.Targeting { .init(revision: revision, role: .private, scope: scope) }

    private func result(revision: Int, fragments: [P.JSON], unchanged: Bool = false) throws -> AvailabilityWriteResult {
        var day = P.day(date, occurrences: fragments.isEmpty ? [] : [P.occurrence("r:avr_1@\(date)", ruleRef: "r:avr_1", source: (P.at(date, 10), P.at(date, 12)), fragments: fragments)])
        day["writable"] = true
        let json: P.JSON = ["unchanged": unchanged, "revision": revision, "asOf": "2026-12-03T20:30:00.000Z", "days": [day]]
        return try JSONDecoder().decode(AvailabilityWriteResult.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func error(reason: String, field: String, status: Int, revision: Int?, days: [P.JSON]?, extra: P.JSON = [:]) throws -> APIError {
        var details: P.JSON = ["reason": reason, "field": field]
        if let revision { details["revision"] = revision; details["asOf"] = "2026-12-03T20:30:00.000Z" }
        if let days { details["days"] = days }
        for (key, value) in extra { details[key] = value }
        let value = try JSONDecoder().decode(JSONValue.self, from: JSONSerialization.data(withJSONObject: details))
        return APIError(code: status == 409 ? "conflict" : "bad_request", message: "words for \(reason)", status: status, details: value)
    }

    private func makeForm(revision: Int64 = 7) -> CalendarForm { CalendarForm.make(date: date, start: P.at(date, 13), end: P.at(date, 14), targeting: targeting(revision)) }

    private func availableDays(_ model: CalendarModel) -> [AvailabilityOccurrence] {
        guard case .known(let day)? = model.availability.displayValue?.state(for: date) else { return [] }
        return day.occurrences
    }

    @Test func aSuccessfulAddMergesTheRefreshedDayAndRevisionThenHoldsWritesUntilTheAuthoritativeReadLands() throws {
        var model = try model()
        var form = makeForm()
        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: model, scope: scope)
        let begun = try #require(started)
        guard case .add = begun.request else { Issue.record("expected add"); return }
        #expect(session.inFlight == begun.ticket && form.phase == .submitting)
        let added = try result(revision: 8, fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 12)), P.fragment("frag_n", P.at(date, 13), P.at(date, 14))])
        let outcome = session.finish(begun.ticket, result: .success(added), current: scope, cancelled: false, form: &form, model: &model)
        guard case .applied(let unchanged) = outcome else { Issue.record("expected applied, got \(outcome)"); return }
        #expect(!unchanged && form.phase == .done && session.inFlight == nil)
        #expect(model.revision == 8 && availableDays(model).first?.fragments.count == 2 && model.needsReconcile && model.isStale)
        guard case .layout(let stale) = model.renderDay(date) else { Issue.record("the merged day must still render"); return }
        #expect(stale.isStale && stale.controls == CalendarControls(create: .hidden(.stale), edit: .hidden(.stale), remove: .hidden(.stale)) && stale.layout.entries.filter { $0.kind == .available }.count == 2)
        var blockedForm = makeForm(revision: 8)
        let blocked = session.begin(form: &blockedForm, model: model, scope: scope)
        #expect(blocked == nil && blockedForm.phase == .editing)
        var reread = model
        let maybe = reread.begin(scope: scope, role: .private)
        let ticket = try #require(maybe)
        let fresh = try P.decode(readJSON(revision: 8, fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 12)), P.fragment("frag_n", P.at(date, 13), P.at(date, 14))]))
        reread.applyAvailability(fresh, ticket: ticket, current: scope, cancelled: false)
        reread.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: ticket, current: scope, cancelled: false)
        #expect(!reread.needsReconcile && !reread.isStale)
        let again = session.begin(form: &blockedForm, model: reread, scope: scope)
        #expect(again != nil)
    }

    @Test func aNoOpSuccessIsReportedAsUnchangedAndAFailedRereadKeepsWritesHidden() throws {
        var model = try model()
        var form = makeForm()
        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: model, scope: scope)
        let begun = try #require(started)
        let outcome = session.finish(begun.ticket, result: .success(try result(revision: 7, fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 12))], unchanged: true)), current: scope, cancelled: false, form: &form, model: &model)
        guard case .applied(let unchanged) = outcome else { Issue.record("expected applied"); return }
        #expect(unchanged && model.revision == 7 && model.needsReconcile)
        let maybe = model.begin(scope: scope, role: .private)
        let ticket = try #require(maybe)
        model.failAvailability(APIError(code: "offline", message: "offline", status: 0), ticket: ticket, current: scope, cancelled: false)
        #expect(model.isStale && model.needsReconcile)
    }

    @Test func beginRefusesWhenAnotherWriteIsInFlightTheRevisionDiffersTheScopeDiffersOrControlsAreHidden() throws {
        let model = try model()
        var session = CalendarWriteSession()
        var first = makeForm()
        let ok = session.begin(form: &first, model: model, scope: scope)
        #expect(ok != nil)
        var second = makeForm()
        let overlapping = session.begin(form: &second, model: model, scope: scope)
        #expect(overlapping == nil && second.phase == .editing)
        var other = CalendarWriteSession()
        var old = makeForm(revision: 6)
        let mismatch = other.begin(form: &old, model: model, scope: scope)
        #expect(mismatch == nil && old.phase == .editing)
        var moved = makeForm()
        let elsewhere = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-08", view: .day)
        let scoped = other.begin(form: &moved, model: model, scope: elsewhere)
        #expect(scoped == nil)
        var closed = CalendarModel()
        let maybe = closed.begin(scope: scope, role: .private)
        let ticket = try #require(maybe)
        let readonly = try P.decode(P.read(days: [P.day(date)]))
        closed.applyAvailability(readonly, ticket: ticket, current: scope, cancelled: false)
        closed.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: ticket, current: scope, cancelled: false)
        var form = makeForm()
        let hidden = other.begin(form: &form, model: closed, scope: scope)
        #expect(hidden == nil && form.phase == .editing)
        var unloaded = makeForm()
        let none = other.begin(form: &unloaded, model: CalendarModel(), scope: scope)
        #expect(none == nil)
    }

    @Test func aResultForAnOldTicketOrAChangedScopeIsDroppedAndACancelledSuccessIsAnUnknownOutcomeNeverASilentRetry() throws {
        var model = try model()
        var session = CalendarWriteSession()
        var form = makeForm()
        let started = session.begin(form: &form, model: model, scope: scope)
        let begun = try #require(started)
        let stale = CalendarWriteSession.Ticket(sequence: 99, scope: scope, kind: .make)
        let wrongTicket = session.finish(stale, result: .success(try result(revision: 8, fragments: [])), current: scope, cancelled: false, form: &form, model: &model)
        guard case .dropped = wrongTicket else { Issue.record("expected dropped"); return }
        #expect(session.inFlight == begun.ticket && form.phase == .submitting && model.revision == 7)

        let cancelled = session.finish(begun.ticket, result: .success(try result(revision: 8, fragments: [])), current: scope, cancelled: true, form: &form, model: &model)
        guard case .dropped = cancelled else { Issue.record("expected dropped"); return }
        #expect(session.inFlight == nil && form.phase == .editing && form.revisionStale && form.formError == nil && model.revision == 7 && model.needsReconcile)
        let enabled = CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)
        #expect(form.saveBlock(controls: enabled) == .refreshPending)
        var again = makeForm()
        let blockedWhileUnknown = session.begin(form: &again, model: model, scope: scope)
        #expect(blockedWhileUnknown == nil)

        var definite = try self.model()
        var definiteForm = makeForm()
        var other = CalendarWriteSession()
        let definiteStart = other.begin(form: &definiteForm, model: definite, scope: scope)
        let definiteBegun = try #require(definiteStart)
        let forbidden = APIError(code: "forbidden", message: "Not allowed", status: 403)
        let definiteOutcome = other.finish(definiteBegun.ticket, result: .failure(forbidden), current: scope, cancelled: true, form: &definiteForm, model: &definite)
        guard case .dropped = definiteOutcome else { Issue.record("expected dropped"); return }
        #expect(definiteForm.phase == .editing && !definiteForm.revisionStale && !definite.needsReconcile)
        let restarted = other.begin(form: &definiteForm, model: definite, scope: scope)
        let next = try #require(restarted)

        let moved = CalendarScope(userId: "usr_alex", signInGeneration: 4, providerKey: "prov_1", date: date, view: .day)
        let changed = other.finish(next.ticket, result: .success(try result(revision: 8, fragments: [])), current: moved, cancelled: false, form: &definiteForm, model: &definite)
        guard case .dropped = changed else { Issue.record("expected dropped"); return }
        #expect(definiteForm.phase == .editing && !definiteForm.revisionStale && definite.revision == 7 && !definite.needsReconcile)
    }

    @Test func aFailureWithNoTypedReasonThatMayHaveCommittedForcesTheRereadAndHoldsEveryKindOfForm() throws {
        let enabled = CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)
        let unknowns: [APIError] = [APIError(code: "network", message: "No connection", status: 0), APIError(code: "decoding", message: "Something went wrong", status: 200),
                                   APIError(code: "internal", message: "Something went wrong", status: 500), APIError(code: "unavailable", message: "Try later", status: 503)]
        for failure in unknowns {
            var model = try model()
            var form = makeForm()
            var session = CalendarWriteSession()
            let started = session.begin(form: &form, model: model, scope: scope)
            let begun = try #require(started)
            let outcome = session.finish(begun.ticket, result: .failure(failure), current: scope, cancelled: false, form: &form, model: &model)
            guard case .failed(let reported) = outcome else { Issue.record("expected failed"); return }
            #expect(reported.code == failure.code && form.phase == .editing && form.revisionStale && form.formError == failure.message && form.saveBlock(controls: enabled) == .refreshPending)
            #expect(model.needsReconcile && model.isStale)
            guard case .layout(let layout) = model.renderDay(date) else { Issue.record("last known day must still render"); return }
            #expect(layout.controls == CalendarControls(create: .hidden(.stale), edit: .hidden(.stale), remove: .hidden(.stale)))
            var retry = form
            let blocked = session.begin(form: &retry, model: model, scope: scope)
            #expect(blocked == nil)
        }
        var model = try model()
        var edit = try #require(CalendarForm.edit(date: date, entry: try availableEntry(model), targeting: targeting(7)))
        var session = CalendarWriteSession()
        let started = session.begin(form: &edit, model: model, scope: scope)
        let begun = try #require(started)
        let timeout = APIError(code: "network", message: "The request timed out", status: 0)
        let outcome = session.finish(begun.ticket, result: .failure(timeout), current: scope, cancelled: false, form: &edit, model: &model)
        guard case .failed = outcome else { Issue.record("expected failed"); return }
        #expect(edit.phase == .staleNeedsReselect && edit.formError == "The request timed out" && model.needsReconcile)
        #expect(edit.saveBlock(controls: enabled) == .needsReselect)
    }

    @Test func aDefiniteNonCommitFailureKeepsSaveAndNeverMarksTheModelUnknown() throws {
        for failure in [APIError(code: "forbidden", message: "Not allowed", status: 403), APIError(code: "bad_request", message: "Use whole minutes.", status: 400), APIError(code: "not_found", message: "Missing", status: 404)] {
            var model = try model()
            var form = makeForm()
            var session = CalendarWriteSession()
            let started = session.begin(form: &form, model: model, scope: scope)
            let begun = try #require(started)
            let outcome = session.finish(begun.ticket, result: .failure(failure), current: scope, cancelled: false, form: &form, model: &model)
            guard case .failed = outcome else { Issue.record("expected failed"); return }
            #expect(form.phase == .editing && !form.revisionStale && form.formError == failure.message && !model.needsReconcile && !model.isStale)
        }
    }

    @Test func anInlineRefusalMergesTheLockedDayKeepsTheDraftAndNeverStrandsSubmitting() throws {
        var model = try model()
        var form = makeForm()
        form.setEnd(P.at(date, 13, 20))
        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: model, scope: scope)
        let begun = try #require(started)
        var day = P.day(date, occurrences: [P.occurrence("r:avr_1@\(date)", ruleRef: "r:avr_1", source: (P.at(date, 10), P.at(date, 12)), fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 12))])])
        day["writable"] = true
        let refused = try error(reason: "below_minimum", field: "end", status: 400, revision: 7, days: [day], extra: ["minutes": 60, "role": "private"])
        let outcome = session.finish(begun.ticket, result: .failure(refused), current: scope, cancelled: false, form: &form, model: &model)
        guard case .refused(let refusal) = outcome else { Issue.record("expected refused"); return }
        #expect(refusal.reason == .belowMinimum(minutes: 60, role: .private) && form.phase == .editing && form.errors[.end]?.message == "words for below_minimum")
        #expect(form.start == P.at(date, 13) && form.end == P.at(date, 13, 20) && session.inFlight == nil && model.revision == 7)
    }

    @Test func aStaleRefusalRefreshesTheDayAndRevisionKeepsTheDraftAndOnlyAnExplicitReselectAllowsAResubmit() throws {
        var model = try model()
        var form = try #require(CalendarForm.edit(date: date, entry: try availableEntry(model), targeting: targeting(7)))
        form.setEnd(P.at(date, 11, 30))
        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: model, scope: scope)
        let begun = try #require(started)
        var changed = P.day(date, occurrences: [P.occurrence("r:avr_1@\(date)", ruleRef: "r:avr_1", source: (P.at(date, 10), P.at(date, 12)), fragments: [P.fragment("frag_b", P.at(date, 10), P.at(date, 11))])])
        changed["writable"] = true
        let stale = try error(reason: "stale_fragment", field: "none", status: 409, revision: 8, days: [changed], extra: ["requested": ["startsAt": P.iso(P.at(date, 10)), "endsAt": P.iso(P.at(date, 12))]])
        let outcome = session.finish(begun.ticket, result: .failure(stale), current: scope, cancelled: false, form: &form, model: &model)
        guard case .refused(let refusal) = outcome else { Issue.record("expected refused"); return }
        #expect(refusal.disposition == .staleNeedsReselect && form.phase == .staleNeedsReselect && model.revision == 8 && availableDays(model).first?.fragments.first?.fragmentId == "frag_b")
        #expect(form.start == P.at(date, 10) && form.end == P.at(date, 11, 30) && form.targeting.revision == 7 && form.target?.visible.endsAt == P.at(date, 12))
        var reread = model
        let maybe = reread.begin(scope: scope, role: .private)
        let ticket = try #require(maybe)
        let fresh = try P.decode(readJSON(revision: 8, fragments: [P.fragment("frag_b", P.at(date, 10), P.at(date, 11))]))
        reread.applyAvailability(fresh, ticket: ticket, current: scope, cancelled: false)
        reread.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: ticket, current: scope, cancelled: false)
        let early = session.begin(form: &form, model: reread, scope: scope)
        #expect(early == nil && form.phase == .staleNeedsReselect)
        let selection = try availableEntry(reread)
        let reselected = form.reselect(targeting: targeting(8), target: CalendarForm.target(of: selection))
        #expect(reselected && form.phase == .editing && form.target?.fragmentId == "frag_b" && form.end == P.at(date, 11, 30))
        let resubmit = session.begin(form: &form, model: reread, scope: scope)
        let second = try #require(resubmit)
        guard case .edit(let edit) = second.request else { Issue.record("expected edit"); return }
        #expect(edit.revision == 8 && edit.visible == UTCSpan(startsAt: P.at(date, 10), endsAt: P.at(date, 11)) && edit.next == UTCSpan(startsAt: P.at(date, 10), endsAt: P.at(date, 11, 30)))
    }

    private func availableEntry(_ model: CalendarModel) throws -> GridEntry {
        guard case .layout(let layout) = model.renderDay(date) else { throw Missing() }
        return try #require(layout.layout.entries.first { $0.kind == .available })
    }

    private struct Missing: Error {}

    @Test func aPreLockRefusalWithNoDaysLeavesTheModelUntouchedAndAPlainErrorIsNotARefusal() throws {
        var model = try model()
        var form = makeForm()
        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: model, scope: scope)
        let begun = try #require(started)
        let before = model
        let preLock = try error(reason: "range_invalid", field: "none", status: 400, revision: nil, days: nil)
        let outcome = session.finish(begun.ticket, result: .failure(preLock), current: scope, cancelled: false, form: &form, model: &model)
        guard case .refused(let refusal) = outcome else { Issue.record("expected refused"); return }
        #expect(refusal.disposition == .formLevel && form.formError == "words for range_invalid" && model == before && form.phase == .editing)
        let again = session.begin(form: &form, model: model, scope: scope)
        let next = try #require(again)
        let offline = session.finish(next.ticket, result: .failure(APIError(code: "offline", message: "No connection", status: 0)), current: scope, cancelled: false, form: &form, model: &model)
        guard case .failed(let failure) = offline else { Issue.record("expected failed"); return }
        #expect(failure.message == "No connection" && form.formError == "No connection" && model == before && form.start == P.at(date, 13))
    }

    @Test func anAddRefusedForAnUnknownDayKeepsTheSheetBlockedAndTheDayOnTheListNeverAnEmptyGrid() throws {
        var model = try model()
        var form = makeForm()
        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: model, scope: scope)
        let begun = try #require(started)
        let unknownDay = P.day(date, state: "unknown", because: "rules_overlap")
        let refused = try error(reason: "day_unknown", field: "none", status: 409, revision: 8, days: [unknownDay], extra: ["unknownBecause": "rules_overlap"])
        let outcome = session.finish(begun.ticket, result: .failure(refused), current: scope, cancelled: false, form: &form, model: &model)
        guard case .refused(let refusal) = outcome else { Issue.record("expected refused"); return }
        #expect(refusal.reason == .dayUnknown(.rulesOverlap) && form.phase == .editing && form.revisionStale && form.saveBlock(controls: CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)) == .refreshPending)
        guard case .useList(let reason) = model.renderDay(date) else { Issue.record("an unknown day must fall back to the list"); return }
        #expect(reason == .availabilityUnknown(.rulesOverlap))
    }

    @Test func aFormKeptAfterAScopeOrSignInChangeCanNeverSubmitBecauseBeginRefusesAndTheModelHasBeenReset() throws {
        var model = try model()
        var form = makeForm()
        var session = CalendarWriteSession()
        let newerSignIn = CalendarScope(userId: "usr_alex", signInGeneration: 4, providerKey: "prov_1", date: date, view: .day)
        let signedOut = CalendarScope(userId: nil, signInGeneration: 3, providerKey: "prov_1", date: date, view: .day)
        let otherProvider = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_2", date: date, view: .day)
        let otherUser = CalendarScope(userId: "usr_sam", signInGeneration: 3, providerKey: "prov_1", date: date, view: .day)
        let nextDay = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-08", view: .day)
        for changed in [newerSignIn, signedOut, otherProvider, otherUser, nextDay] {
            let refused = session.begin(form: &form, model: model, scope: changed)
            #expect(refused == nil && form.phase == .editing && session.inFlight == nil, "\(changed)")
        }
        model.scopeChanged(current: newerSignIn)
        #expect(model.revision == nil && model.scope == nil)
        let afterReset = session.begin(form: &form, model: model, scope: scope)
        #expect(afterReset == nil && form.phase == .editing && form.targeting.scope == scope)
        let started = session.begin(form: &form, model: try self.model(), scope: scope)
        #expect(started != nil)
    }
}
