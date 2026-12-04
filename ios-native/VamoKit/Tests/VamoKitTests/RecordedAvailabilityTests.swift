import Foundation
import Testing
@testable import VamoKit

struct RecordedAvailabilityTests {
    private func decode(_ text: String) throws -> AvailabilityRead { try VamoJSON.decoder().decode(AvailabilityRead.self, from: Data(text.utf8)) }
    private func utc(_ text: String) -> Date { VamoJSON.parseDate(text)! }

    private func known(_ read: AvailabilityRead, _ date: String) throws -> AvailabilityKnownDay {
        guard case .known(let day)? = read.state(for: date) else { Issue.record("not known: \(String(describing: read.state(for: date)))"); throw Missing() }
        return day
    }

    private struct Missing: Error {}

    @Test func theRecordedFallBackReadDecodesEveryDayKnownWithTheExactTwentyFiveHourBounds() throws {
        let read = try decode(RecordedAvailability.daysFallBack20271107)
        #expect(read.timezone == "America/Los_Angeles" && read.revision == 1 && read.role == .private && read.minimum.minutes == 30 && read.gapMinutes == 0 && read.courts.state == .known)
        #expect(read.days.compactMap(\.date) == ["2027-11-06", "2027-11-07", "2027-11-08"])
        let fall = try known(read, "2027-11-07")
        #expect(fall.frame.start == utc("2027-11-07T07:00:00.000Z") && fall.frame.end == utc("2027-11-08T08:00:00.000Z") && fall.frame.lengthMinutes == 1500)
        let occurrence = try #require(fall.occurrences.first)
        #expect(occurrence.recurrence == .weekly && occurrence.key.hasPrefix("r:avr_") && occurrence.key.hasSuffix("@2027-11-07") && occurrence.ruleRef == String(occurrence.key.dropLast("@2027-11-07".count)))
        #expect(occurrence.source.startOffset == nil && occurrence.source.endOffset == nil && occurrence.court.intent == .default && occurrence.court.state == .resolved && occurrence.court.name == "Acorn Park")
        let fragment = try #require(occurrence.fragments.first)
        #expect(fragment.start == utc("2027-11-07T07:30:00.000Z") && fragment.end == utc("2027-11-07T11:00:00.000Z") && fragment.startOffset == nil && fragment.endOffset == nil)
        #expect(read.capabilities.create.allowed && read.capabilities.edit.allowed && read.capabilities.remove.allowed && fall.writable == true && !fall.past)
        let neighbours = try [known(read, "2027-11-06"), known(read, "2027-11-08")]
        #expect(neighbours.allSatisfy { $0.frame.lengthMinutes == 1440 && $0.occurrences.isEmpty })
    }

    @Test func theRecordedSpringForwardReadHasTheTwentyThreeHourDayAndNoOffsets() throws {
        let read = try decode(RecordedAvailability.daysSpringForward20270314)
        let spring = try known(read, "2027-03-14")
        #expect(spring.frame.start == utc("2027-03-14T08:00:00.000Z") && spring.frame.end == utc("2027-03-15T07:00:00.000Z") && spring.frame.lengthMinutes == 1380 && spring.frame.kind == .springForward(skippedWallHour: 2))
        let fragment = try #require(spring.occurrences.first?.fragments.first)
        #expect(fragment.start == utc("2027-03-14T08:30:00.000Z") && fragment.end == utc("2027-03-14T10:00:00.000Z") && fragment.startOffset == nil && fragment.endOffset == nil)
    }

    @Test func theRecordedRepeatedHourCarriesEachSpansOwnAttestedOffsetsAndTheRulesStartIsNotTheFragmentsStart() throws {
        let read = try decode(RecordedAvailability.daysFallBackRepeatedHour20271107)
        let day = try known(read, "2027-11-07")
        let occurrence = try #require(day.occurrences.first)
        #expect(occurrence.source.start == utc("2027-11-07T08:00:00.000Z") && occurrence.source.startOffset == -7 * 3600 && occurrence.source.end == utc("2027-11-07T10:00:00.000Z") && occurrence.source.endOffset == nil)
        let fragment = try #require(occurrence.fragments.first)
        #expect(fragment.start == utc("2027-11-07T09:10:00.000Z") && fragment.startOffset == -8 * 3600 && fragment.end == utc("2027-11-07T10:00:00.000Z") && fragment.endOffset == nil && fragment.clipped && fragment.bookable)
        let busy = try #require(day.busy.first)
        #expect(busy.id == "blk_f" && busy.start == utc("2027-11-07T08:20:00.000Z") && busy.startOffset == -7 * 3600 && busy.end == utc("2027-11-07T09:10:00.000Z") && busy.endOffset == -8 * 3600)
        #expect(!RecordedAvailability.daysFallBackRepeatedHour20271107.contains("note"))
    }

    @Test func tamperingWithARecordedOffsetOrBoundMakesThatDayInvalid() throws {
        let original = RecordedAvailability.daysFallBackRepeatedHour20271107
        func tampered(_ from: String, _ to: String) throws -> AvailabilityRead {
            #expect(original.contains(from), "\(from)")
            return try decode(original.replacingOccurrences(of: from, with: to))
        }
        func reason(_ read: AvailabilityRead) -> AvailabilityInvalid? {
            guard case .invalid(_, let r)? = read.state(for: "2027-11-07") else { return nil }
            return r
        }
        #expect(reason(try tampered("\"startOffset\": \"-08:00\"", "\"startOffset\": \"-07:00\"")) == .offsets("fragment: offset does not match the provider zone"))
        #expect(reason(try tampered("\"startOffset\": \"-08:00\"", "\"startOffset\": null")) == .offsets("fragment: missing attested offset"))
        #expect(reason(try tampered("\"endOffset\": \"-08:00\"", "\"endOffset\": null")) == .offsets("busy: missing attested offset"))
        #expect(reason(try tampered("\"endsAt\": \"2027-11-08T08:00:00.000Z\"", "\"endsAt\": \"2027-11-08T07:00:00.000Z\"")) == .dayBounds)
        #expect(reason(try tampered("\"startsAt\": \"2027-11-07T09:10:00.000Z\"", "\"startsAt\": \"2027-11-07T09:10:30.000Z\"")) == .unreadable)
        #expect(reason(try tampered("\"timezone\": \"America/Los_Angeles\"", "\"timezone\": \"America/New_York\"")) == .dayBounds)
    }

    @Test func theRecordedWriteSuccessCarriesTheRefreshedDaysAndTheRecordedRefusalsKeepTheirTypedDetails() throws {
        struct Envelope: Decodable { let status: Int; let code: String; let message: String; let details: JSONValue }
        let success = try JSONSerialization.jsonObject(with: Data(RecordedAvailability.addSuccess.utf8)) as? [String: Any]
        #expect(success?["unchanged"] as? Bool == false && success?["revision"] as? Int == 2 && (success?["days"] as? [Any])?.count == 1)
        let stale = try VamoJSON.decoder().decode(Envelope.self, from: Data(RecordedAvailability.addErrorStaleRevision.utf8))
        #expect(stale.status == 409 && stale.code == "conflict" && stale.details["reason"] == .string("stale_revision") && stale.details["field"] == .string("none") && stale.details["revision"] == .number(2))
        if case .array(let days)? = stale.details["days"] { #expect(days.count == 1) } else { Issue.record("stale refusal must carry days") }
        let overlap = try VamoJSON.decoder().decode(Envelope.self, from: Data(RecordedAvailability.addErrorOverlapsAvailable.utf8))
        #expect(overlap.status == 409 && overlap.message == "This overlaps Available at 9:00 AM." && overlap.details["reason"] == .string("overlaps_available") && overlap.details["field"] == .string("end") && overlap.details["kind"] == .string("available"))
        let minute = try VamoJSON.decoder().decode(Envelope.self, from: Data(RecordedAvailability.editErrorNotMinuteAligned.utf8))
        #expect(minute.status == 400 && minute.details["reason"] == .string("not_minute_aligned") && minute.details["field"] == .string("end") && minute.details["days"] == nil)
    }
}
