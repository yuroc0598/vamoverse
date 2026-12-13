import Foundation
import Testing
@testable import VamoKit

struct BlockWriteTests {
    private typealias P = AvailabilityPayloads
    private typealias D = CalendarTestData

    private let zone = "America/Los_Angeles"
    private let date = "2027-03-10"
    private let scope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: "2027-03-10", view: .day)
    private let secret = "Dentist. Call about the biopsy."

    private func utc(_ text: String) -> Date { VamoJSON.parseDate(text)! }

    private func json<T: Encodable>(_ value: T) throws -> NSDictionary { try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? NSDictionary) }

    private func error(_ text: String) throws -> APIError {
        struct Envelope: Decodable { let status: Int; let code: String; let message: String; let details: JSONValue? }
        let envelope = try JSONDecoder().decode(Envelope.self, from: Data(text.utf8))
        return APIError(code: envelope.code, message: envelope.message, status: envelope.status, details: envelope.details)
    }

    private func model(from text: String, scope current: CalendarScope? = nil) throws -> CalendarModel {
        let read = try VamoJSON.decoder().decode(AvailabilityRead.self, from: Data(text.utf8))
        var model = CalendarModel()
        let used = current ?? scope
        let maybe = model.begin(scope: used, role: .private)
        let ticket = try #require(maybe)
        model.applyAvailability(read, ticket: ticket, current: used, cancelled: false)
        let calendarJSON: [String: Any] = ["timezone": zone, "today": used.date, "title": "Day", "days": [["date": used.date, "title": "Day", "isToday": false, "canAdd": false, "addStart": NSNull(), "emptyText": "Free", "items": [[String: Any]]()]]]
        model.applyCalendar(try VamoJSON.decoder().decode(CalendarDays.self, from: JSONSerialization.data(withJSONObject: calendarJSON)), ticket: ticket, current: used, cancelled: false)
        return model
    }

    private func layout(_ model: CalendarModel) throws -> DayModelLayout {
        guard case .layout(let value) = model.renderDay(date) else { Issue.record("expected a layout, got \(model.renderDay(date))"); throw Missing() }
        return value
    }

    private struct Missing: Error {}

    private func targeting(_ layout: DayModelLayout) throws -> CalendarForm.Targeting {
        .init(revision: try #require(layout.revision), role: layout.role, scope: scope)
    }

    @Test func theRecordedReadCarriesTheBlockCapabilityAndPerDayBlockableAndOnlyThenIsBlockEnabled() throws {
        let read = try VamoJSON.decoder().decode(AvailabilityRead.self, from: Data(RecordedBlock.daysWithCapabilitiesBlock.utf8))
        #expect(read.capabilities.block == AvailabilityCapability(allowed: true, blockedBy: []))
        guard case .known(let day)? = read.state(for: date) else { Issue.record("expected a known day"); return }
        #expect(day.blockable == true && !day.past)
        let value = try layout(try model(from: RecordedBlock.daysWithCapabilitiesBlock))
        #expect(value.blockControl == .enabled && value.revision == 0)
        let tampered = RecordedBlock.daysWithCapabilitiesBlock.replacingOccurrences(of: "\"blockable\": true", with: "\"blockable\": false")
        #expect(tampered != RecordedBlock.daysWithCapabilitiesBlock)
        #expect(try layout(try model(from: tampered)).blockControl == .hidden(.dayNotWritable))
        let closed = RecordedBlock.daysWithCapabilitiesBlock.replacingOccurrences(of: "\"block\": {\n   \"allowed\": true", with: "\"block\": {\n   \"allowed\": false")
        #expect(closed != RecordedBlock.daysWithCapabilitiesBlock)
        #expect(try layout(try model(from: closed)).blockControl == .hidden(.capabilityClosed(blockedBy: [])))
    }

    @Test func theOnceBodyIsExactlyTheContractWithInstantsRevisionAndNoUntilOrNoteWhenEmpty() throws {
        let value = try layout(try model(from: RecordedBlock.daysWithCapabilitiesBlock))
        var form = CalendarForm.block(date: date, startingAt: utc("2027-03-10T18:00:00.000Z"), layout: value, targeting: try targeting(value))
        let maybe = form.beginSubmit(layout: value)
        let request = try #require(maybe)
        guard case .block(let block) = request else { Issue.record("expected a block request"); return }
        #expect(try json(block) == ["date": date, "startsAt": "2027-03-10T18:00:00.000Z", "endsAt": "2027-03-10T19:00:00.000Z", "recurrence": "once", "revision": 0, "role": "private"])
        #expect(Command<AvailabilityBlockInput, AvailabilityWriteResult>.availabilityBlock.name == "availability.block")
    }

    @Test func theWeeklyBodyCarriesUntilAndTheTrimmedNoteAndNothingElse() throws {
        let value = try layout(try model(from: RecordedBlock.daysWithCapabilitiesBlock))
        var form = CalendarForm.block(date: date, startingAt: utc("2027-03-10T18:00:00.000Z"), layout: value, targeting: try targeting(value))
        form.setRepeat(.everyWeek)
        _ = form.setUntil("2027-04-14")
        form.setNote("   \(secret)  ")
        let maybe = form.beginSubmit(layout: value)
        let request = try #require(maybe)
        guard case .block(let block) = request else { Issue.record("expected a block request"); return }
        #expect(try json(block) == ["date": date, "startsAt": "2027-03-10T18:00:00.000Z", "endsAt": "2027-03-10T19:00:00.000Z", "recurrence": "weekly", "until": "2027-04-14", "note": secret, "revision": 0, "role": "private"])
        var onceAgain = CalendarForm.block(date: date, startingAt: utc("2027-03-10T18:00:00.000Z"), layout: value, targeting: try targeting(value))
        onceAgain.setRepeat(.everyWeek)
        _ = onceAgain.setUntil("2027-04-14")
        onceAgain.setRepeat(.once)
        let again = onceAgain.beginSubmit(layout: value)
        guard case .block(let backToOnce)? = again else { Issue.record("expected a block request"); return }
        #expect(backToOnce.until == nil && backToOnce.recurrence == .once && backToOnce.note == nil)
        #expect(try json(backToOnce)["until"] == nil)
    }

    private func foldModel(withBlock: Bool) throws -> (model: CalendarModel, scope: CalendarScope) {
        let fallDate = "2027-11-07"
        let fallScope = CalendarScope(userId: "usr_alex", signInGeneration: 3, providerKey: "prov_1", date: fallDate, view: .day)
        var object = try #require(JSONSerialization.jsonObject(with: Data(RecordedAvailability.daysFallBackRepeatedHour20271107.utf8)) as? [String: Any])
        if withBlock {
            var capabilities = try #require(object["capabilities"] as? [String: Any])
            capabilities["block"] = ["allowed": true, "blockedBy": [String]()] as [String: Any]
            object["capabilities"] = capabilities
            var days = try #require(object["days"] as? [[String: Any]])
            days[0]["blockable"] = true
            object["days"] = days
        }
        let read = try VamoJSON.decoder().decode(AvailabilityRead.self, from: JSONSerialization.data(withJSONObject: object))
        var model = CalendarModel()
        let maybe = model.begin(scope: fallScope, role: .private)
        let ticket = try #require(maybe)
        model.applyAvailability(read, ticket: ticket, current: fallScope, cancelled: false)
        let cal: [String: Any] = ["timezone": zone, "today": fallDate, "title": "Day", "days": [["date": fallDate, "title": "Day", "isToday": false, "canAdd": false, "addStart": NSNull(), "emptyText": "Free", "items": [[String: Any]]()]]]
        model.applyCalendar(try VamoJSON.decoder().decode(CalendarDays.self, from: JSONSerialization.data(withJSONObject: cal)), ticket: ticket, current: fallScope, cancelled: false)
        return (model, fallScope)
    }

    @Test func aBlockInTheSecondRepeatedHourSendsItsExactInstantsAndANonFlaggedServerKeepsBlockHidden() throws {
        let fallDate = "2027-11-07"
        let closed = try foldModel(withBlock: false)
        guard case .layout(let old) = closed.model.renderDay(fallDate) else { Issue.record("fall-back day must render"); return }
        #expect(old.blockControl == .hidden(.capabilityClosed(blockedBy: [])))
        let open = try foldModel(withBlock: true)
        guard case .layout(let fall) = open.model.renderDay(fallDate) else { Issue.record("fall-back day must render"); return }
        #expect(fall.blockControl == .enabled && fall.day.frame.lengthMinutes == 1500)
        var form = CalendarForm.block(date: fallDate, startingAt: utc("2027-11-07T09:00:00.000Z"), layout: fall, targeting: .init(revision: try #require(fall.revision), role: fall.role, scope: open.scope))
        #expect(form.start == utc("2027-11-07T09:00:00.000Z") && form.end == utc("2027-11-07T10:00:00.000Z"))
        let maybe = form.beginSubmit(layout: fall)
        let request = try #require(maybe)
        guard case .block(let second) = request else { Issue.record("expected a block request"); return }
        #expect(try json(second) == ["date": fallDate, "startsAt": "2027-11-07T09:00:00.000Z", "endsAt": "2027-11-07T10:00:00.000Z", "recurrence": "once", "revision": 1, "role": "private"])
        var first = CalendarForm.block(date: fallDate, startingAt: utc("2027-11-07T08:00:00.000Z"), layout: fall, targeting: .init(revision: 1, role: .private, scope: open.scope))
        let firstRequest = first.beginSubmit(layout: fall)
        guard case .block(let firstFold)? = firstRequest else { Issue.record("expected a block request"); return }
        #expect(firstFold.startsAt == utc("2027-11-07T08:00:00.000Z") && firstFold.endsAt == utc("2027-11-07T09:00:00.000Z") && firstFold.startsAt != second.startsAt)
        var crossing = CalendarForm.block(date: fallDate, startingAt: utc("2027-11-07T08:30:00.000Z"), layout: fall, targeting: .init(revision: 1, role: .private, scope: open.scope))
        crossing.setEnd(utc("2027-11-07T09:30:00.000Z"))
        let crossingRequest = crossing.beginSubmit(layout: fall)
        guard case .block(let across)? = crossingRequest else { Issue.record("expected a block request"); return }
        #expect(try json(across)["startsAt"] as? String == "2027-11-07T08:30:00.000Z" && json(across)["endsAt"] as? String == "2027-11-07T09:30:00.000Z")
    }

    @Test func theRecordedSuccessAdvancesTheRevisionMergesTheNeutralBusyAndHoldsEverythingUntilTheReread() throws {
        var model = try model(from: RecordedBlock.daysWithCapabilitiesBlock)
        let value = try layout(model)
        var form = CalendarForm.block(date: date, startingAt: utc("2027-03-10T18:00:00.000Z"), layout: value, targeting: try targeting(value))
        form.setNote(secret)
        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: model, scope: scope)
        let begun = try #require(started)
        guard case .block = begun.request else { Issue.record("expected block"); return }
        let written = try JSONDecoder().decode(AvailabilityWriteResult.self, from: Data(RecordedBlock.successOnce.utf8))
        #expect(written.revision == 1 && !written.unchanged)
        let outcome = session.finish(begun.ticket, result: .success(written), current: scope, cancelled: false, form: &form, model: &model)
        guard case .applied(let unchanged) = outcome else { Issue.record("expected applied"); return }
        #expect(!unchanged && form.phase == .done && model.revision == 1 && model.needsReconcile && form.successLine == "Blocked. Your page skips it.")
        let after = try layout(model)
        let busy = try #require(after.layout.entries.first { $0.kind == .busy })
        #expect(busy.visibleLabel == "Busy" && busy.accessibilityLabel == "Busy" && busy.start == utc("2027-03-10T18:00:00.000Z") && busy.end == utc("2027-03-10T19:00:00.000Z"))
        #expect(after.isStale && after.blockControl == .hidden(.stale) && after.controls.create == .hidden(.stale))
        let blocked = session.begin(form: &form, model: model, scope: scope)
        #expect(blocked == nil)
        for text in [String(reflecting: model), String(reflecting: after), String(reflecting: written), busy.id, busy.accessibilityLabel, busy.visibleLabel] { #expect(!text.contains("Dentist") && !text.contains("biopsy")) }
        #expect(!RecordedBlock.successOnce.contains("note") && !RecordedBlock.errorOverlapsBusy.contains("note"))
    }

    @Test func theWeeklySuccessLineIsTheRepeatSummaryPlusMyPageSkipsIt() throws {
        let model = try model(from: RecordedBlock.daysWithCapabilitiesBlock)
        let value = try layout(model)
        var open = CalendarForm.block(date: date, startingAt: utc("2027-03-10T18:00:00.000Z"), layout: value, targeting: try targeting(value))
        #expect(open.successLine == nil)
        open.setRepeat(.everyWeek)
        _ = open.setUntil("2027-04-14")
        open.succeeded()
        #expect(open.successLine == "Every Wednesday until Wed, Apr 14. Your page skips it.")
        var noEnd = CalendarForm.block(date: date, startingAt: utc("2027-03-10T18:00:00.000Z"), layout: value, targeting: try targeting(value))
        noEnd.setRepeat(.everyWeek)
        noEnd.succeeded()
        #expect(noEnd.successLine == "Every Wednesday. No end date. Your page skips it.")
        var make = CalendarForm.make(date: date, start: utc("2027-03-10T18:00:00.000Z"), end: utc("2027-03-10T19:00:00.000Z"), targeting: try targeting(value))
        make.succeeded()
        #expect(make.successLine == nil)
    }

    private func refused(_ text: String) throws -> (refusal: CalendarRefusal, form: CalendarForm, model: CalendarModel) {
        var model = try model(from: RecordedBlock.daysWithCapabilitiesBlock)
        let value = try layout(model)
        var form = CalendarForm.block(date: date, startingAt: utc("2027-03-10T18:00:00.000Z"), layout: value, targeting: try targeting(value))
        form.setRepeat(.everyWeek)
        _ = form.setUntil("2027-04-14")
        form.setNote(secret)
        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: model, scope: scope)
        let begun = try #require(started)
        let outcome = session.finish(begun.ticket, result: .failure(try error(text)), current: scope, cancelled: false, form: &form, model: &model)
        guard case .refused(let refusal) = outcome else { Issue.record("expected refused, got \(outcome)"); throw Missing() }
        return (refusal, form, model)
    }

    @Test func eachRecordedRefusalIsTypedAttachedToItsFieldWithTheServersTextAndKeepsTheDraftAndTheNote() throws {
        let cases: [(String, CalendarRefusal.Reason, CalendarRefusal.Field, String)] = [
            (RecordedBlock.errorOverlapsBusy, .overlapsBusy(.init(startsAt: utc("2027-03-10T18:00:00.000Z"), endsAt: utc("2027-03-10T19:00:00.000Z"), date: "2027-03-10")), .end, "This overlaps Busy at 10:00 AM."),
            (RecordedBlock.errorOverlapsAvailable, .overlapsAvailable(.init(startsAt: utc("2027-03-11T17:00:00.000Z"), endsAt: utc("2027-03-11T20:00:00.000Z"), date: "2027-03-11")), .end, "This overlaps Available at 9:00 AM."),
            (RecordedBlock.errorUntilTooEarly, .untilTooEarly, .until, "Pick a date at least one week after the first block."),
            (RecordedBlock.errorStartPassed, .startPassed, .start, "Pick a time that hasn’t passed."),
            (RecordedBlock.errorWeeklyClockChange, .weeklyClockChange, .recurrence, "This time can’t repeat every week across a clock change."),
        ]
        for (text, reason, field, message) in cases {
            let result = try refused(text)
            #expect(result.refusal.reason == reason && result.refusal.field == field && result.refusal.message == message && result.refusal.disposition == .inline(field))
            #expect(result.form.phase == .editing && result.form.errors[field]?.message == message && result.form.formError == nil)
            #expect(result.form.start == utc("2027-03-10T18:00:00.000Z") && result.form.end == utc("2027-03-10T19:00:00.000Z") && result.form.repeatChoice == .everyWeek && result.form.until == "2027-04-14" && result.form.note.trimmed == secret)
            #expect(result.refusal.refreshedDays(timezone: zone) != nil && result.refusal.revision != nil)
            #expect(!String(reflecting: result.refusal).contains("Dentist") && !message.contains("Dentist"))
        }
    }

    @Test func theRecordedStaleRevisionKeepsTheBlockSheetAndOnlyAValidatedRefreshWithAnExplicitSaveCanSendIt() throws {
        let result = try refused(RecordedBlock.errorStaleRevision)
        #expect(result.refusal.reason == .staleRevision && result.refusal.disposition == .staleNeedsReselect && result.refusal.revision == 2)
        #expect(result.form.phase == .editing && result.form.revisionStale && result.form.formError == "Your calendar changed. Try again." && result.form.note.trimmed == secret)
        #expect(result.form.saveBlock(controls: CalendarControls(create: .enabled, edit: .enabled, remove: .enabled)) == .refreshPending)
        let current = try layout(result.model)
        #expect(result.form.saveBlock(layout: current) == .refreshPending)
        #expect(result.model.revision == 2 && result.model.needsReconcile)
    }

    @Test func theRecordedPreLockMinuteRefusalHasNoDaysAndLeavesTheModelAndSaveAlone() throws {
        var model = try model(from: RecordedBlock.daysWithCapabilitiesBlock)
        let before = model
        let value = try layout(model)
        var form = CalendarForm.block(date: date, startingAt: utc("2027-03-10T18:00:00.000Z"), layout: value, targeting: try targeting(value))
        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: model, scope: scope)
        let begun = try #require(started)
        let outcome = session.finish(begun.ticket, result: .failure(try error(RecordedBlock.errorNotMinuteAligned)), current: scope, cancelled: false, form: &form, model: &model)
        guard case .refused(let refusal) = outcome else { Issue.record("expected refused"); return }
        #expect(refusal.reason == .notMinuteAligned && refusal.field == .start && refusal.revision == nil && refusal.refreshedDays(timezone: zone) == nil)
        #expect(form.errors[.start]?.message == "Use whole minutes." && form.phase == .editing && !form.revisionStale && model == before)
        let retry = session.begin(form: &form, model: model, scope: scope)
        #expect(retry != nil)
    }

    @Test func aLostResponseAfterABlockForcesTheRereadSoALaterSaveCannotMeetItsOwnBusy() throws {
        var model = try model(from: RecordedBlock.daysWithCapabilitiesBlock)
        let value = try layout(model)
        var form = CalendarForm.block(date: date, startingAt: utc("2027-03-10T18:00:00.000Z"), layout: value, targeting: try targeting(value))
        form.setNote(secret)
        var session = CalendarWriteSession()
        let started = session.begin(form: &form, model: model, scope: scope)
        let begun = try #require(started)
        let lost = APIError(code: "network", message: "The request timed out", status: 0)
        let outcome = session.finish(begun.ticket, result: .failure(lost), current: scope, cancelled: false, form: &form, model: &model)
        guard case .failed = outcome else { Issue.record("expected failed"); return }
        #expect(form.phase == .editing && form.revisionStale && form.formError == "The request timed out" && model.needsReconcile && form.note.trimmed == secret)
        let held = try layout(model)
        #expect(held.blockControl == .hidden(.stale) && form.saveBlock(layout: held) == .refreshPending)
        var again = form
        let blocked = session.begin(form: &again, model: model, scope: scope)
        #expect(blocked == nil)
        var committed = try self.model(from: RecordedBlock.daysWithCapabilitiesBlock)
        let reread = try JSONDecoder().decode(AvailabilityWriteResult.self, from: Data(RecordedBlock.successOnce.utf8))
        committed.mergeWrite(revision: reread.revision, days: reread.days(timezone: zone))
        let own = try layout(committed)
        #expect(own.layout.entries.contains { $0.kind == .busy } && own.revision == 1)
    }
}
