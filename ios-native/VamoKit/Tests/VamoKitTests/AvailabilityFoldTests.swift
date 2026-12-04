import Foundation
import Testing
@testable import VamoKit

struct AvailabilityFoldTests {
    private typealias P = AvailabilityPayloads
    private let fall = "2026-11-01"
    private let spring = "2026-03-08"

    private func utc(_ text: String) -> Date { VamoJSON.parseDate(text)! }

    private func read(_ date: String, zone: String = P.zone, fragments: [P.JSON] = [], busy: [P.JSON] = [], occupied: [P.JSON] = [], source: (Date, Date)? = nil) throws -> AvailabilityRead {
        let occurrences = fragments.isEmpty ? [] : [P.occurrence("r:1@\(date)", source: source ?? (utc("2026-11-01T07:00:00Z"), utc("2026-11-01T11:00:00Z")), fragments: fragments)]
        return try P.decode(P.read(days: [P.day(date, zone: zone, occurrences: occurrences, busy: busy, occupied: occupied)], zone: zone))
    }

    private func status(_ read: AvailabilityRead, _ date: String) -> AvailabilityInvalid? {
        guard case .invalid(_, let reason)? = read.state(for: date) else { return nil }
        return reason
    }

    private func fragment(_ id: String, _ from: String, _ to: String, startOffset: String? = nil, endOffset: String? = nil) -> P.JSON {
        P.fragment(id, utc(from), utc(to), startOffset: startOffset, endOffset: endOffset)
    }

    @Test func aFragmentTouchingTheRepeatedHourMustCarryTheServersAttestedOffsetsAndTheyAreKept() throws {
        let good = try read(fall, fragments: [fragment("a", "2026-11-01T08:30:00Z", "2026-11-01T09:30:00Z", startOffset: "-07:00", endOffset: "-08:00")])
        guard case .known(let day)? = good.state(for: fall) else { Issue.record("expected known"); return }
        let kept = try #require(day.occurrences.first?.fragments.first)
        #expect(kept.startOffset == -7 * 3600 && kept.endOffset == -8 * 3600 && day.frame.lengthMinutes == 1500)
        let both = try read(fall, fragments: [fragment("a", "2026-11-01T08:00:00Z", "2026-11-01T09:00:00Z", startOffset: "-07:00", endOffset: "-08:00")])
        #expect(status(both, fall) == nil)
        let secondOccurrenceOnly = try read(fall, fragments: [fragment("a", "2026-11-01T09:00:00Z", "2026-11-01T10:00:00Z", startOffset: "-08:00")])
        guard case .known(let secondDay)? = secondOccurrenceOnly.state(for: fall) else { Issue.record("expected known"); return }
        #expect(secondDay.occurrences[0].fragments[0].startOffset == -8 * 3600 && secondDay.occurrences[0].fragments[0].endOffset == nil)
        let ordinaryAroundFold = try read(fall, fragments: [fragment("a", "2026-11-01T07:00:00Z", "2026-11-01T07:45:00Z"), fragment("b", "2026-11-01T10:00:00Z", "2026-11-01T11:00:00Z")])
        guard case .known(let aroundDay)? = ordinaryAroundFold.state(for: fall) else { Issue.record("expected known"); return }
        #expect(aroundDay.occurrences[0].fragments.allSatisfy { $0.startOffset == nil && $0.endOffset == nil })
    }

    @Test func theBoundaryOfTheRepeatedHourFollowsOneRulePendingTheServersConfirmation() throws {
        let endsWhereTheHourStarts = try read(fall, fragments: [fragment("a", "2026-11-01T07:00:00Z", "2026-11-01T08:00:00Z")])
        #expect(status(endsWhereTheHourStarts, fall) == .offsets("fragment: missing attested offset"))
        let attested = try read(fall, fragments: [fragment("a", "2026-11-01T07:00:00Z", "2026-11-01T08:00:00Z", endOffset: "-07:00")])
        #expect(status(attested, fall) == nil)
        let endsWhereItEnds = try read(fall, fragments: [fragment("a", "2026-11-01T09:00:00Z", "2026-11-01T10:00:00Z", startOffset: "-08:00")])
        #expect(status(endsWhereItEnds, fall) == nil)
        let startsWhereItEnds = try read(fall, fragments: [fragment("a", "2026-11-01T10:00:00Z", "2026-11-01T11:00:00Z")])
        #expect(status(startsWhereItEnds, fall) == nil)
    }

    @Test func aMissingWrongOrMisplacedOffsetMakesTheDayInvalidNeverKnown() throws {
        let missing = try read(fall, fragments: [fragment("a", "2026-11-01T08:30:00Z", "2026-11-01T09:30:00Z", startOffset: "-07:00")])
        #expect(status(missing, fall) == .offsets("fragment: missing attested offset"))
        let missingStart = try read(fall, fragments: [fragment("a", "2026-11-01T08:30:00Z", "2026-11-01T09:30:00Z", endOffset: "-08:00")])
        #expect(status(missingStart, fall) == .offsets("fragment: missing attested offset"))
        let wrong = try read(fall, fragments: [fragment("a", "2026-11-01T08:30:00Z", "2026-11-01T09:30:00Z", startOffset: "-08:00", endOffset: "-08:00")])
        #expect(status(wrong, fall) == .offsets("fragment: offset does not match the provider zone"))
        let viewerZone = try read(fall, fragments: [fragment("a", "2026-11-01T08:30:00Z", "2026-11-01T09:30:00Z", startOffset: "+09:00", endOffset: "-08:00")])
        #expect(status(viewerZone, fall) == .offsets("fragment: offset does not match the provider zone"))
        let outside = try read(fall, fragments: [fragment("a", "2026-11-01T07:00:00Z", "2026-11-01T07:30:00Z", startOffset: "-07:00")])
        #expect(status(outside, fall) == .offsets("fragment: offset outside the repeated hour"))
        let atTheEnd = try read(fall, fragments: [fragment("a", "2026-11-01T09:00:00Z", "2026-11-01T10:00:00Z", startOffset: "-08:00", endOffset: "-08:00")])
        #expect(status(atTheEnd, fall) == .offsets("fragment: offset outside the repeated hour"))
        let ordinaryDayWithOffset = try P.decode(P.read(days: [P.day("2026-12-07", occurrences: [P.occurrence("r:1@2026-12-07", source: (P.at("2026-12-07", 10), P.at("2026-12-07", 12)),
                                                                                     fragments: [P.fragment("a", P.at("2026-12-07", 10), P.at("2026-12-07", 11), startOffset: "-08:00")])])]))
        #expect(status(ordinaryDayWithOffset, "2026-12-07") == .offsets("fragment: offset outside the repeated hour"))
        for text in ["-0700", "-7:00", "+24:00", "-07:60", "--07:00", "UTC", "", "-07:0a"] {
            let malformed = try read(fall, fragments: [fragment("a", "2026-11-01T08:30:00Z", "2026-11-01T09:30:00Z", startOffset: text, endOffset: "-08:00")])
            #expect(status(malformed, fall) == .unreadable, "\(text)")
        }
    }

    @Test func busyOccupiedAndSourceBoundariesFollowTheSameRule() throws {
        let f = P.frame(fall)
        let goodBusy = try read(fall, busy: [P.busy("blk", utc("2026-11-01T08:30:00Z"), utc("2026-11-01T11:00:00Z"), day: f, startOffset: "-07:00")])
        #expect(status(goodBusy, fall) == nil)
        let busyMissing = try read(fall, busy: [P.busy("blk", utc("2026-11-01T08:30:00Z"), utc("2026-11-01T11:00:00Z"), day: f)])
        #expect(status(busyMissing, fall) == .offsets("busy: missing attested offset"))
        let goodOccupied = try read(fall, occupied: [P.occupied(utc("2026-11-01T07:00:00Z"), utc("2026-11-01T09:30:00Z"), day: f, endOffset: "-08:00")])
        #expect(status(goodOccupied, fall) == nil)
        let occupiedWrong = try read(fall, occupied: [P.occupied(utc("2026-11-01T07:00:00Z"), utc("2026-11-01T09:30:00Z"), day: f, endOffset: "-07:00")])
        #expect(status(occupiedWrong, fall) == .offsets("occupied: offset does not match the provider zone"))
        let sourceInFold = try read(fall, fragments: [fragment("a", "2026-11-01T10:00:00Z", "2026-11-01T11:00:00Z")], source: (utc("2026-11-01T08:30:00Z"), utc("2026-11-01T11:00:00Z")))
        #expect(status(sourceInFold, fall) == .offsets("source: missing attested offset"))
    }

    @Test func theLondonFoldUsesItsOwnZoneOffsetsIncludingAZeroOffset() throws {
        let zone = "Europe/London"
        let date = "2026-10-25"
        let good = try read(date, zone: zone, fragments: [fragment("a", "2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z", startOffset: "+01:00", endOffset: "+00:00")], source: (utc("2026-10-24T23:00:00Z"), utc("2026-10-25T03:00:00Z")))
        guard case .known(let day)? = good.state(for: date) else { Issue.record("expected known, got \(String(describing: good.state(for: date)))"); return }
        #expect(day.frame.lengthMinutes == 1500 && day.occurrences[0].fragments[0].startOffset == 3600 && day.occurrences[0].fragments[0].endOffset == 0)
        let wrong = try read(date, zone: zone, fragments: [fragment("a", "2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z", startOffset: "+00:00", endOffset: "+00:00")], source: (utc("2026-10-24T23:00:00Z"), utc("2026-10-25T03:00:00Z")))
        #expect(status(wrong, date) == .offsets("fragment: offset does not match the provider zone"))
    }

    @Test func theSpringForwardDayIsTwentyThreeHoursNeedsNoOffsetsAndKeepsItsExactBounds() throws {
        let f = P.frame(spring)
        #expect(f.lengthMinutes == 1380 && f.kind == .springForward(skippedWallHour: 2))
        let read = try P.decode(P.read(days: [P.day(spring, occurrences: [P.occurrence("r:1@\(spring)", source: (P.at(spring, 3), P.at(spring, 5)), fragments: [P.fragment("a", P.at(spring, 3), P.at(spring, 4))])],
                                               busy: [P.busy("blk", P.at(spring, 1), P.at(spring, 3), day: f)])]))
        guard case .known(let day)? = read.state(for: spring) else { Issue.record("expected known"); return }
        #expect(day.frame.end.timeIntervalSince(day.frame.start) == 23 * 3600 && day.occurrences[0].fragments[0].startOffset == nil)
        let shortened = P.day(spring)
        var wrongEnd = shortened
        wrongEnd["endsAt"] = P.iso(f.end.addingTimeInterval(3600))
        #expect(try P.decode(P.read(days: [wrongEnd])).days[0] == .invalid(date: spring, .dayBounds))
    }
}
