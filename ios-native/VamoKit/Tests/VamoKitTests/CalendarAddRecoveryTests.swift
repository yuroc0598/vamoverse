import Foundation
import Testing
@testable import VamoKit

struct CalendarAddRecoveryTests {
    private typealias P = AvailabilityPayloads
    private typealias D = CalendarTestData
    private let date = "2026-12-07"
    private let scope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-07", view: .day)

    private func readJSON(revision: Int, role: String = "private", fragments: [P.JSON] = [], busy: [P.JSON] = []) -> P.JSON {
        P.read(days: [{
            var day = P.day(date, occurrences: fragments.isEmpty ? [] : [P.occurrence("r:avr_1@\(date)", ruleRef: "r:avr_1", source: (P.at(date, 8), P.at(date, 20)), fragments: fragments)], busy: busy)
            day["writable"] = true
            return day
        }()]) { json in
            json["revision"] = revision
            json["role"] = role
            json["capabilities"] = ["create": ["allowed": true, "blockedBy": [String]()], "edit": ["allowed": true, "blockedBy": [String]()], "remove": ["allowed": true, "blockedBy": [String]()]] as P.JSON
        }
    }

    private func model(revision: Int, role: String = "private", fragments: [P.JSON] = [], busy: [P.JSON] = [], calendarFails: Bool = false, scope current: CalendarScope? = nil) throws -> CalendarModel {
        var model = CalendarModel()
        let used = current ?? scope
        let maybe = model.begin(scope: used, role: .private)
        let ticket = try #require(maybe)
        model.applyAvailability(try P.decode(readJSON(revision: revision, role: role, fragments: fragments, busy: busy)), ticket: ticket, current: used, cancelled: false)
        if calendarFails {
            model.failCalendar(APIError(code: "offline", message: "offline", status: 0), ticket: ticket, current: used, cancelled: false)
        } else {
            model.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: ticket, current: used, cancelled: false)
        }
        return model
    }

    private func layout(_ model: CalendarModel) -> DayModelLayout? {
        guard case .layout(let value) = model.renderDay(date) else { return nil }
        return value
    }

    private func staleAdd(start: Date, end: Date, revision: Int64 = 7) throws -> CalendarForm {
        var form = CalendarForm.make(date: date, start: start, end: end, targeting: CalendarForm.Targeting(revision: revision, role: .private, scope: scope))
        form.setCourt(.explicit("crt_2"))
        form.setRepeat(.everyWeek)
        let enabled = CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)
        _ = form.beginSubmit(controls: enabled)
        let details: [String: JSONValue] = ["reason": .string("stale_revision"), "field": .string("none"), "revision": .number(8), "asOf": .string("2026-12-03T20:20:00.000Z"), "days": .array([])]
        let refusal = try #require(CalendarRefusal(error: APIError(code: "conflict", message: "Your calendar changed. Try again.", status: 409, details: .object(details))))
        form.apply(refusal: refusal)
        return form
    }

    @Test func aStaleAddKeepsTheSheetEveryValueAndTheServerMessageAndBlocksSaveUntilARefreshValidatesIt() throws {
        let form = try staleAdd(start: P.at(date, 13), end: P.at(date, 14))
        let enabled = CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)
        #expect(form.phase == .editing && form.revisionStale && form.formError == "Your calendar changed. Try again." && form.saveBlock(controls: enabled) == .refreshPending)
        #expect(form.start == P.at(date, 13) && form.end == P.at(date, 14) && form.court == .explicit("crt_2") && form.repeatChoice == .everyWeek && form.targeting.revision == 7 && form.errors.isEmpty)
    }

    @Test func aValidRefreshForTheSameProviderRoleAndDayUpdatesOnlyTheRevisionAndLeavesSaveToTheExplicitTap() throws {
        var form = try staleAdd(start: P.at(date, 13), end: P.at(date, 14))
        let fresh = try model(revision: 8)
        let outcome = form.refresh(layout: layout(fresh), scope: scope)
        #expect(outcome == .adopted && !form.revisionStale && form.targeting.revision == 8 && form.targeting.role == .private && form.targeting.scope == scope)
        #expect(form.start == P.at(date, 13) && form.end == P.at(date, 14) && form.court == .explicit("crt_2") && form.repeatChoice == .everyWeek && form.formError == "Your calendar changed. Try again." && form.phase == .editing)
        let enabled = CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)
        #expect(form.saveBlock(controls: enabled) == nil)
        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: fresh, scope: scope)
        let begun = try #require(started)
        guard case .add(let add) = begun.request else { Issue.record("expected add"); return }
        #expect(add.revision == 8 && add.startsAt == P.at(date, 13) && add.endsAt == P.at(date, 14) && add.court == .explicit("crt_2") && add.recurrence == .weekly && form.formError == nil)
        let again = form.refresh(layout: layout(fresh), scope: scope)
        #expect(again == .notStale)
    }

    @Test func aFailedUnknownStaleOrMismatchedRefreshNeverUnlocksSave() throws {
        let enabled = CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)
        var form = try staleAdd(start: P.at(date, 13), end: P.at(date, 14))
        let waitingForNothing = form.refresh(layout: nil, scope: scope)
        #expect(waitingForNothing == .waiting && form.revisionStale && form.saveBlock(controls: enabled) == .refreshPending && form.targeting.revision == 7)
        var staleModel = try model(revision: 8)
        let again = staleModel.begin(scope: scope, role: .private)
        let staleTicket = try #require(again)
        staleModel.failCalendar(APIError(code: "offline", message: "offline", status: 0), ticket: staleTicket, current: scope, cancelled: false)
        let staleLayout = try #require(layout(staleModel))
        #expect(staleLayout.isStale)
        let onStale = form.refresh(layout: staleLayout, scope: scope)
        #expect(onStale == .waiting && form.revisionStale && form.targeting.revision == 7)
        let hitting = try model(revision: 8, role: "hitting")
        var unknown = CalendarModel()
        let maybe = unknown.begin(scope: scope, role: nil)
        let ticket = try #require(maybe)
        unknown.applyAvailability(try P.decode(P.read(days: [P.day(date, state: "unknown", because: "rules_overlap")])), ticket: ticket, current: scope, cancelled: false)
        unknown.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: ticket, current: scope, cancelled: false)
        #expect(layout(unknown) == nil)
        #expect(layout(hitting) == nil || form.refresh(layout: layout(hitting), scope: scope) == .waiting)
        let otherScope = CalendarScope(userId: "usr_alex", signInGeneration: 4, providerKey: "prov_1", date: date, view: .day)
        let afterSignIn = form.refresh(layout: layout(try model(revision: 8)), scope: otherScope)
        #expect(afterSignIn == .waiting && form.revisionStale && form.targeting.revision == 7)
        let nextDay = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2026-12-08", view: .day)
        let elsewhere = form.refresh(layout: layout(try model(revision: 8)), scope: nextDay)
        #expect(elsewhere == .waiting && form.saveBlock(controls: enabled) == .refreshPending)
        var withoutRevision = try staleAdd(start: P.at(date, 13), end: P.at(date, 14))
        var json = readJSON(revision: 8)
        json.removeValue(forKey: "revision")
        var noRevision = CalendarModel()
        let t2Maybe = noRevision.begin(scope: scope, role: .private)
        let t2 = try #require(t2Maybe)
        noRevision.applyAvailability(try P.decode(json), ticket: t2, current: scope, cancelled: false)
        noRevision.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: t2, current: scope, cancelled: false)
        let missingRevision = withoutRevision.refresh(layout: layout(noRevision), scope: scope)
        #expect(missingRevision == .waiting && withoutRevision.revisionStale)
    }

    @Test func aDraftThatNoLongerFitsTheRefreshedDayKeepsItsFieldsStaysBlockedAndUnlocksOnlyOnceItFitsAgain() throws {
        let enabled = CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)
        var form = try staleAdd(start: P.at(date, 13), end: P.at(date, 15))
        let taken = try model(revision: 8, fragments: [P.fragment("frag_n", P.at(date, 14), P.at(date, 16))])
        let blocked = form.refresh(layout: layout(taken), scope: scope)
        #expect(blocked == .draftNoLongerFits && form.revisionStale && form.saveBlock(controls: enabled) == .draftNoLongerFits && form.targeting.revision == 7)
        #expect(form.start == P.at(date, 13) && form.end == P.at(date, 15) && form.court == .explicit("crt_2") && form.formError == "Your calendar changed. Try again.")
        form.setEnd(P.at(date, 14))
        let fits = form.refresh(layout: layout(taken), scope: scope)
        #expect(fits == .adopted && form.targeting.revision == 8 && form.saveBlock(controls: enabled) == nil && form.end == P.at(date, 14))
        let f = P.frame(date)
        var busyForm = try staleAdd(start: P.at(date, 9), end: P.at(date, 10))
        let busyDay = try model(revision: 8, busy: [P.busy("blk", P.at(date, 9, 30), P.at(date, 11), day: f)])
        let busyOutcome = busyForm.refresh(layout: layout(busyDay), scope: scope)
        #expect(busyOutcome == .draftNoLongerFits)
        var booked = try staleAdd(start: P.at(date, 13), end: P.at(date, 14))
        let occupiedDay = try model(revision: 8)
        let occupiedRead = try P.decode({
            var json = readJSON(revision: 8)
            var day = P.day(date, occupied: [P.occupied(P.at(date, 13, 30), P.at(date, 14, 30), day: f)])
            day["writable"] = true
            json["days"] = [day]
            return json
        }())
        var withOccupied = occupiedDay
        let maybe = withOccupied.begin(scope: scope, role: .private)
        let ticket = try #require(maybe)
        withOccupied.applyAvailability(occupiedRead, ticket: ticket, current: scope, cancelled: false)
        withOccupied.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: ticket, current: scope, cancelled: false)
        #expect(booked.refresh(layout: layout(withOccupied), scope: scope) == .draftNoLongerFits)
        var touching = try staleAdd(start: P.at(date, 12), end: P.at(date, 14))
        let adjacent = try model(revision: 8, fragments: [P.fragment("frag_n", P.at(date, 14), P.at(date, 16))])
        #expect(touching.refresh(layout: layout(adjacent), scope: scope) == .adopted)
        var reversed = try staleAdd(start: P.at(date, 14), end: P.at(date, 13))
        #expect(reversed.refresh(layout: layout(try model(revision: 8)), scope: scope) == .draftNoLongerFits)
        var outside = try staleAdd(start: P.at(date, 23), end: P.at("2026-12-08", 1))
        #expect(outside.refresh(layout: layout(try model(revision: 8)), scope: scope) == .draftNoLongerFits)
        var incomplete = try staleAdd(start: P.at(date, 13), end: P.at(date, 14))
        incomplete.setEnd(nil)
        #expect(incomplete.refresh(layout: layout(try model(revision: 8)), scope: scope) == .draftNoLongerFits)
    }

    @Test func theDefaultEndIsTheMinimumLessonLengthFromTheSlotClippedToTheDayAndNeverGuessed() throws {
        let fresh = try model(revision: 7)
        let value = try #require(layout(fresh))
        let targeting = CalendarForm.Targeting(revision: 7, role: .private, scope: scope)
        let form = CalendarForm.make(date: date, startingAt: P.at(date, 10), layout: value, targeting: targeting)
        #expect(form.start == P.at(date, 10) && form.end == P.at(date, 11))
        let late = CalendarForm.make(date: date, startingAt: P.at(date, 23, 30), layout: value, targeting: targeting)
        #expect(late.end == value.day.frame.end)
        var unset = P.read(days: [{ var d = P.day(date); d["writable"] = true; return d }()]) { json in
            json["minimum"] = ["role": "private", "minutes": NSNull(), "privateMinutes": NSNull(), "hittingMinutes": NSNull()] as P.JSON
            json["capabilities"] = ["create": ["allowed": true, "blockedBy": [String]()], "edit": ["allowed": true, "blockedBy": [String]()], "remove": ["allowed": true, "blockedBy": [String]()]] as P.JSON
        }
        unset["role"] = "private"
        var noMinimum = CalendarModel()
        let maybe = noMinimum.begin(scope: scope, role: .private)
        let ticket = try #require(maybe)
        noMinimum.applyAvailability(try P.decode(unset), ticket: ticket, current: scope, cancelled: false)
        noMinimum.applyCalendar(try D.days(date, items: [], blocks: nil), ticket: ticket, current: scope, cancelled: false)
        let bare = CalendarForm.make(date: date, startingAt: P.at(date, 10), layout: try #require(layout(noMinimum)), targeting: targeting)
        #expect(bare.start == P.at(date, 10) && bare.end == nil)
    }

    @Test func aRefreshOnlyAdoptsWhenTheReadIsForTheFormsOwnRoleAndDateAndAStartBeforeTheDayNeverFits() throws {
        let enabled = CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)
        let fresh = try model(revision: 8)
        let value = try #require(layout(fresh))
        var hittingForm = CalendarForm.make(date: date, start: P.at(date, 13), end: P.at(date, 14), targeting: CalendarForm.Targeting(revision: 7, role: .hitting, scope: scope))
        _ = hittingForm.beginSubmit(controls: enabled)
        hittingForm.apply(refusal: try #require(CalendarRefusal(error: APIError(code: "conflict", message: "m", status: 409, details: .object(["reason": .string("stale_revision"), "field": .string("none"), "revision": .number(8)])))))
        #expect(hittingForm.revisionStale)
        let wrongRole = hittingForm.refresh(layout: value, scope: scope)
        #expect(wrongRole == .waiting && hittingForm.revisionStale && hittingForm.targeting.revision == 7)
        var nextDay = CalendarForm.make(date: "2026-12-08", start: P.at("2026-12-08", 13), end: P.at("2026-12-08", 14), targeting: CalendarForm.Targeting(revision: 7, role: .private, scope: scope))
        _ = nextDay.beginSubmit(controls: enabled)
        nextDay.apply(refusal: try #require(CalendarRefusal(error: APIError(code: "conflict", message: "m", status: 409, details: .object(["reason": .string("stale_revision"), "field": .string("none"), "revision": .number(8)])))))
        let wrongDate = nextDay.refresh(layout: value, scope: scope)
        #expect(wrongDate == .waiting && nextDay.targeting.revision == 7)
        var early = try staleAdd(start: P.at("2026-12-06", 23), end: P.at(date, 1))
        let before = early.refresh(layout: value, scope: scope)
        #expect(before == .draftNoLongerFits && early.revisionStale)
    }
}
