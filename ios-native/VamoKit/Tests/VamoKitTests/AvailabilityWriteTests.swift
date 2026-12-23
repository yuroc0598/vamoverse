import Foundation
import Testing
@testable import VamoKit

struct AvailabilityWriteTests {
    private func utc(_ text: String) -> Date { VamoJSON.parseDate(text)! }

    private func json<T: Encodable>(_ value: T) throws -> NSDictionary {
        try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? NSDictionary)
    }

    private func error(_ text: String) throws -> APIError {
        struct Envelope: Decodable { let status: Int; let code: String; let message: String; let details: JSONValue? }
        let envelope = try JSONDecoder().decode(Envelope.self, from: Data(text.utf8))
        return APIError(code: envelope.code, message: envelope.message, status: envelope.status, details: envelope.details)
    }

    @Test func instantTextIsExactUtcWithMillisecondsAndAgreesWithFoundationAcrossTheRange() {
        #expect(UTCInstantText.string(Date(timeIntervalSince1970: 0)) == "1970-01-01T00:00:00.000Z")
        #expect(UTCInstantText.string(Date(timeIntervalSince1970: 1796666400)) == "2026-12-07T18:00:00.000Z")
        #expect(UTCInstantText.string(Date(timeIntervalSince1970: 1796666400.5)) == "2026-12-07T18:00:00.500Z")
        #expect(UTCInstantText.string(Date(timeIntervalSince1970: -1)) == "1969-12-31T23:59:59.000Z")
        #expect(UTCInstantText.string(Date(timeIntervalSince1970: -86_400)) == "1969-12-31T00:00:00.000Z")
        #expect(UTCInstantText.string(utc("2027-11-07T09:10:00.000Z")) == "2027-11-07T09:10:00.000Z")
        let style = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        var seed: UInt64 = 0x9E3779B97F4A7C15
        for _ in 0..<500 {
            seed = seed &* 6364136223846793005 &+ 1442695040888963407
            let seconds = Double(Int64(seed >> 20) % 4_102_444_800 - 1_000_000_000)
            let instant = Date(timeIntervalSince1970: seconds)
            #expect(UTCInstantText.string(instant) == instant.formatted(style), "\(seconds)")
        }
    }

    @Test func theAddBodyIsExactlyTheDateOnlyTestedPayloadWithNoRangeUnlessAskedAndNoRoleUnlessExplicit() throws {
        let add = AvailabilityAddInput(date: "2027-11-08", startsAt: utc("2027-11-08T17:00:00.000Z"), endsAt: utc("2027-11-08T19:00:00.000Z"), recurrence: .once, court: .defaultCourt, revision: 1, role: nil)
        #expect(try json(add) == ["date": "2027-11-08", "startsAt": "2027-11-08T17:00:00.000Z", "endsAt": "2027-11-08T19:00:00.000Z", "recurrence": "once", "court": ["mode": "default"], "revision": 1])
        let weekly = AvailabilityAddInput(date: "2027-11-08", startsAt: utc("2027-11-08T17:00:00.000Z"), endsAt: utc("2027-11-08T19:00:00.000Z"), recurrence: .weekly, court: .explicit("crt_2"), revision: 9, role: .hitting,
                                          range: AvailabilityRange(from: "2027-11-08", to: "2027-11-14"))
        #expect(try json(weekly) == ["date": "2027-11-08", "startsAt": "2027-11-08T17:00:00.000Z", "endsAt": "2027-11-08T19:00:00.000Z", "recurrence": "weekly", "court": ["mode": "explicit", "courtId": "crt_2"],
                                      "revision": 9, "role": "hitting", "range": ["from": "2027-11-08", "to": "2027-11-14"]])
        #expect(Call<AvailabilityAddInput, AvailabilityWriteResult>.addAvailability.operation.name == "addAvailability")
    }

    @Test func theEditAndRemoveBodiesCarryTheOpaqueRefTheExactVisibleSpanAndTheScope() throws {
        let visible = UTCSpan(startsAt: utc("2027-11-07T09:10:00.000Z"), endsAt: utc("2027-11-07T10:00:00.000Z"))
        let next = UTCSpan(startsAt: utc("2027-11-07T09:30:00.000Z"), endsAt: utc("2027-11-07T10:00:00.000Z"))
        let edit = AvailabilityEditInput(occurrenceRef: "r:avr_1@2027-11-07", scope: .once, visible: visible, next: next, court: .defaultCourt, revision: 3, role: .private)
        #expect(try json(edit) == ["occurrenceRef": "r:avr_1@2027-11-07", "scope": "once", "visible": ["startsAt": "2027-11-07T09:10:00.000Z", "endsAt": "2027-11-07T10:00:00.000Z"],
                                    "next": ["startsAt": "2027-11-07T09:30:00.000Z", "endsAt": "2027-11-07T10:00:00.000Z"], "court": ["mode": "default"], "revision": 3, "role": "private"])
        let remove = AvailabilityRemoveInput(occurrenceRef: "o:avo_1@2027-11-07", scope: .everyWeek, visible: visible, revision: 4, role: nil)
        #expect(try json(remove) == ["occurrenceRef": "o:avo_1@2027-11-07", "scope": "every_week", "visible": ["startsAt": "2027-11-07T09:10:00.000Z", "endsAt": "2027-11-07T10:00:00.000Z"], "revision": 4])
        #expect(Call<AvailabilityEditInput, AvailabilityWriteResult>.editAvailability.operation.name == "editAvailability" && Call<AvailabilityRemoveInput, AvailabilityWriteResult>.removeAvailability.operation.name == "removeAvailability")
        let text = String(decoding: try JSONEncoder().encode(edit), as: UTF8.self)
        #expect(!text.contains("fragmentId") && !text.contains("wall") && !text.contains("Offset"))
    }

    @Test func theRecordedSuccessDecodesWithItsRefreshedDayValidatedAgainstTheProviderZone() throws {
        let result = try JSONDecoder().decode(AvailabilityWriteResult.self, from: Data(RecordedAvailability.addSuccess.utf8))
        #expect(!result.unchanged && result.revision == 2)
        let days = result.days(timezone: "America/Los_Angeles")
        guard case .known(let day)? = days.first else { Issue.record("expected a known refreshed day"); return }
        #expect(days.count == 1 && day.date == "2027-11-08" && day.occurrences.first?.recurrence == .once && day.occurrences.first?.key.hasPrefix("o:avo_") == true)
        #expect(result.days(timezone: "America/New_York").first == .invalid(date: "2027-11-08", .dayBounds))
        #expect(throws: (any Error).self) { _ = try JSONDecoder().decode(AvailabilityWriteResult.self, from: Data("{\"unchanged\":false}".utf8)) }
    }

    @Test func theRecordedStaleRevisionIsAStaleRefusalThatCarriesTheRefreshedDay() throws {
        let refusal = try #require(CalendarRefusal(error: try error(RecordedAvailability.addErrorStaleRevision)))
        #expect(refusal.reason == .staleRevision && refusal.field == .none && refusal.status == 409 && refusal.revision == 2 && refusal.message == "Your calendar changed. Try again.")
        #expect(refusal.disposition == .staleNeedsReselect)
        let days = try #require(refusal.refreshedDays(timezone: "America/Los_Angeles"))
        #expect(days.count == 1 && days.first?.date == "2027-11-09")
        guard case .known? = days.first else { Issue.record("expected a known day"); return }
    }

    @Test func theRecordedOverlapIsAnInlineEndFieldRefusalWithTheServersOwnCopyAndTheOverlappingSpan() throws {
        let refusal = try #require(CalendarRefusal(error: try error(RecordedAvailability.addErrorOverlapsAvailable)))
        #expect(refusal.message == "This overlaps Available at 9:00 AM." && refusal.field == .end && refusal.disposition == .inline(.end) && refusal.status == 409)
        #expect(refusal.reason == .overlapsAvailable(.init(startsAt: utc("2027-11-08T17:00:00.000Z"), endsAt: utc("2027-11-08T19:00:00.000Z"), date: "2027-11-08")))
        #expect(refusal.revision == 2 && refusal.refreshedDays(timezone: "America/Los_Angeles") != nil)
    }

    @Test func theRecordedPreLockMinuteRefusalHasNoDaysAndStaysInlineOnItsField() throws {
        let refusal = try #require(CalendarRefusal(error: try error(RecordedAvailability.editErrorNotMinuteAligned)))
        #expect(refusal.reason == .notMinuteAligned && refusal.field == .end && refusal.disposition == .inline(.end) && refusal.revision == nil && refusal.asOf == nil)
        #expect(refusal.refreshedDays(timezone: "America/Los_Angeles") == nil && refusal.message == "Use whole minutes.")
    }

    @Test func everyContractReasonMapsToATypedReasonAndTheDispositionTheTeamAgreed() throws {
        func refusal(_ reason: String, field: String, status: Int = 400, extra: [String: JSONValue] = [:], days: Bool = false) -> CalendarRefusal? {
            var details: [String: JSONValue] = ["reason": .string(reason), "field": .string(field)]
            for (key, value) in extra { details[key] = value }
            if days { details["days"] = .array([]) }
            return CalendarRefusal(error: APIError(code: status == 409 ? "conflict" : "bad_request", message: "server words \(reason)", status: status, details: .object(details)))
        }
        let cases: [(String, String, CalendarRefusal.Reason, CalendarRefusal.Disposition)] = [
            ("end_before_start", "end", .endBeforeStart, .inline(.end)), ("start_passed", "start", .startPassed, .inline(.start)), ("scope_unsupported", "recurrence", .scopeUnsupported, .inline(.recurrence)),
            ("fold_unrepresentable", "start", .foldUnrepresentable, .inline(.start)), ("boundary_outside_day", "end", .boundaryOutsideDay, .inline(.end)), ("visible_outside_source", "none", .visibleOutsideSource, .formLevel),
            ("courts_none_listed", "court", .courtsNoneListed, .inline(.court)), ("length_missing", "none", .lengthMissing, .setupPrerequisite), ("role_required", "none", .roleRequired, .setupPrerequisite),
            ("role_not_offered", "none", .roleNotOffered, .formLevel), ("stale_fragment", "none", .staleFragment, .staleNeedsReselect), ("target_not_active_on_date", "none", .targetNotActiveOnDate, .staleNeedsReselect),
            ("range_invalid", "none", .rangeInvalid, .formLevel), ("something_new", "none", .unrecognized("something_new"), .formLevel), ("something_new", "court", .unrecognized("something_new"), .inline(.court)),
        ]
        for (reason, field, expectedReason, expectedDisposition) in cases {
            let parsed = try #require(refusal(reason, field: field))
            #expect(parsed.reason == expectedReason && parsed.disposition == expectedDisposition && parsed.message == "server words \(reason)", "\(reason) \(field)")
        }
        let minimum = try #require(refusal("below_minimum", field: "end", extra: ["minutes": .number(60), "role": .string("private")]))
        #expect(minimum.reason == .belowMinimum(minutes: 60, role: .private) && minimum.disposition == .inline(.end))
        let court = try #require(refusal("court_unavailable", field: "court", extra: ["courtId": .string("crt_9")]))
        #expect(court.reason == .courtUnavailable(courtId: "crt_9") && court.disposition == .inline(.court))
        let unknownDay = try #require(refusal("day_unknown", field: "none", status: 409, extra: ["unknownBecause": .string("rules_overlap")]))
        #expect(unknownDay.reason == .dayUnknown(.rulesOverlap) && unknownDay.disposition == .staleNeedsReselect)
        let busy = try #require(refusal("overlaps_busy", field: "end", status: 409, extra: ["kind": .string("busy"), "date": .string("2027-11-08")]))
        #expect(busy.reason == .overlapsBusy(.init(startsAt: nil, endsAt: nil, date: "2027-11-08")))
        let noField = try #require(refusal("end_before_start", field: "sideways"))
        #expect(noField.field == .none && noField.disposition == .formLevel)
    }

    @Test func anErrorWithoutATypedReasonIsNotARefusalSoTheViewShowsItsPlainMessageInline() throws {
        #expect(CalendarRefusal(error: APIError(code: "offline", message: "No connection", status: 0)) == nil)
        #expect(CalendarRefusal(error: APIError(code: "forbidden", message: "Not allowed", status: 403, details: .object(["note": .string("x")]))) == nil)
        #expect(CalendarRefusal(error: APIError(code: "bad_request", message: "x", status: 400, details: .string("text"))) == nil)
        let garbageDays = try #require(CalendarRefusal(error: APIError(code: "conflict", message: "m", status: 409, details: .object(["reason": .string("stale_revision"), "field": .string("none"), "days": .string("nope")]))))
        #expect(garbageDays.refreshedDays(timezone: "America/Los_Angeles") == nil && garbageDays.disposition == .staleNeedsReselect)
    }
}
