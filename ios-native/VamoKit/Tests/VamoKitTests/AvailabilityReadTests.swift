import Foundation
import Testing
@testable import VamoKit

struct AvailabilityReadTests {
    private typealias P = AvailabilityPayloads
    private let date = "2026-12-07"

    private func knownDay(_ read: AvailabilityRead, _ date: String? = nil) throws -> AvailabilityKnownDay {
        let state = try #require(read.state(for: date ?? self.date))
        guard case .known(let day) = state else { Issue.record("expected a known day, got \(state)"); throw Fail() }
        return day
    }

    private struct Fail: Error {}

    private func invalid(_ read: AvailabilityRead, _ date: String? = nil) -> AvailabilityInvalid? {
        guard let state = read.state(for: date ?? self.date), case .invalid(_, let reason) = state else { return nil }
        return reason
    }

    private func simple(_ mutate: (inout P.JSON) -> Void) throws -> AvailabilityRead {
        let f = P.frame(date)
        var json = P.day(date, occurrences: [P.occurrence("r:1@\(date)", source: (P.at(date, 10), P.at(date, 12)), fragments: [P.fragment("frag_a", P.at(date, 10), P.at(date, 12))])],
                         busy: [P.busy("blk_1", P.at(date, 13), P.at(date, 14), day: f)], occupied: [P.occupied(P.at(date, 15), P.at(date, 16), day: f)])
        mutate(&json)
        return try P.decode(P.read(days: [json]))
    }

    @Test func aFullKnownDayDecodesEveryContractFieldWithExactInstantsAndOpaqueKeys() throws {
        let read = try simple { _ in }
        #expect(read.timezone == P.zone && read.revision == 7 && read.role == .private && read.prerequisite == nil && read.gapMinutes == 15)
        #expect(read.minimum == AvailabilityMinimum(role: .private, minutes: 60, privateMinutes: 60, hittingMinutes: nil))
        #expect(read.courts.state == .known && read.courts.list.map(\.id) == ["crt_1", "crt_2"] && read.courts.list.map(\.name) == ["Fremont", "Mission"])
        #expect(read.capabilities.create == .closed && read.capabilities.edit == .closed && read.capabilities.remove == .closed)
        let day = try knownDay(read)
        #expect(day.date == date && day.weekday == 1 && !day.past && day.writable == false && day.frame == P.frame(date))
        let occurrence = try #require(day.occurrences.first)
        #expect(occurrence.key == "r:1@\(date)" && occurrence.ruleRef == "r:1" && occurrence.recurrence == .weekly && !occurrence.collapsed)
        #expect(occurrence.court == AvailabilityCourt(intent: .default, state: .resolved, id: "crt_1", name: "Fremont"))
        let fragment = try #require(occurrence.fragments.first)
        #expect(fragment.fragmentId == "frag_a" && fragment.start == P.at(date, 10) && fragment.end == P.at(date, 12) && fragment.startOffset == nil && fragment.endOffset == nil && fragment.bookable && !fragment.clipped)
        #expect(day.busy.map(\.id) == ["blk_1"] && day.busy[0].start == P.at(date, 13) && !day.busy[0].startsBeforeDay && !day.busy[0].weekly)
        #expect(day.occupied.count == 1 && day.occupied[0].end == P.at(date, 16))
        let mirror = Mirror(reflecting: day.busy[0]).children.compactMap(\.label)
        #expect(!mirror.contains("label") && !mirror.contains("title") && !mirror.contains("note"))
    }

    @Test func keysAreOpaqueSoTheCurrentAndFutureShapesBothDecodeUnchanged() throws {
        for key in ["r:1@2026-12-07", "o:9@2026-12-07", "legacy:1:10:00@2026-12-07", "w:1:10:00@2026-12-07", "anything-at-all"] {
            let read = try simple { json in
                var occurrences = json["occurrences"] as! [P.JSON]
                occurrences[0]["key"] = key
                json["occurrences"] = occurrences
            }
            #expect(try knownDay(read).occurrences.first?.key == key, "\(key)")
        }
        let empty = try simple { json in
            var occurrences = json["occurrences"] as! [P.JSON]
            occurrences[0]["key"] = ""
            json["occurrences"] = occurrences
        }
        #expect(invalid(empty) == .structure("key"))
    }

    @Test func aKnownDayWithNothingAvailableIsKnownEmptyAndAnUnknownDayIsNeverEmpty() throws {
        let f = P.frame(date)
        let known = try P.decode(P.read(days: [P.day(date, occurrences: [], busy: [], occupied: [])]))
        let day = try knownDay(known)
        #expect(day.occurrences.isEmpty && day.busy.isEmpty && day.occupied.isEmpty && f == day.frame)
        let reasons: [(String?, AvailabilityUnknownReason)] = [("length_missing", .lengthMissing), ("role_required", .roleRequired), ("rules_overlap", .rulesOverlap),
                                                              ("time_off_clock_change", .timeOffClockChange), (nil, .unspecified), ("future_reason", .unrecognized("future_reason"))]
        for (wire, expected) in reasons {
            let unknown = try P.decode(P.read(days: [P.day(date, state: "unknown", because: wire)]))
            #expect(unknown.state(for: date) == .unknown(date: date, because: expected), "\(String(describing: wire))")
        }
        let unknownWithJunk = try P.decode(P.read(days: [{
            var json = P.day(date, state: "unknown", because: "rules_overlap")
            json["occurrences"] = [["garbage": true]]
            return json
        }()]))
        #expect(unknownWithJunk.state(for: date) == .unknown(date: date, because: .rulesOverlap))
    }

    @Test func oneBadDayNeverAffectsTheOthersInTheSameRead() throws {
        let days = ["2026-12-06", "2026-12-07", "2026-12-08"]
        let good = days.map { P.day($0) }
        var broken = good
        broken[1]["startsAt"] = "2026-12-07T09:00:00Z"
        let read = try P.decode(P.read(days: broken))
        #expect(read.days.count == 3 && read.state(for: "2026-12-06") != nil)
        guard case .known = read.days[0], case .invalid(let d1, .dayBounds) = read.days[1], case .known = read.days[2] else { Issue.record("unexpected states \(read.days)"); return }
        #expect(d1 == "2026-12-07")
        var garbage = good
        garbage[2] = ["date": "2026-12-08", "state": 7]
        let withGarbage = try P.decode(P.read(days: garbage))
        #expect(withGarbage.days[2] == .invalid(date: "2026-12-08", .unreadable) && withGarbage.days[0].date == "2026-12-06")
        garbage[2] = ["not": "a day"]
        #expect(try P.decode(P.read(days: garbage)).days[2] == .invalid(date: nil, .unreadable))
    }

    @Test func aDayWhoseBoundsWeekdayDateOrFrameDoNotMatchTheProviderZoneIsInvalidNeverKnown() throws {
        let tokyo = P.frame(date, zone: "Asia/Tokyo")
        let viewerBounds = try simple { json in json["startsAt"] = P.iso(tokyo.start); json["endsAt"] = P.iso(tokyo.end) }
        #expect(invalid(viewerBounds) == .dayBounds)
        let shortDay = try simple { json in json["endsAt"] = P.iso(P.frame(date).end.addingTimeInterval(-3600)) }
        #expect(invalid(shortDay) == .dayBounds)
        let wrongWeekday = try simple { json in json["weekday"] = 3 }
        #expect(invalid(wrongWeekday) == .weekday)
        let badDate = try P.decode(P.read(days: [{ var json = P.day(date); json["date"] = "2026-02-30"; return json }()]))
        #expect(badDate.days[0] == .invalid(date: "2026-02-30", .date))
        let badState = try simple { json in json["state"] = "maybe" }
        #expect(invalid(badState) == .stateUnrecognized("maybe"))
        let lordHowe = try P.decode(P.read(days: [P.day("2026-10-04", zone: "Australia/Lord_Howe")], zone: "Australia/Lord_Howe"))
        #expect(lordHowe.days[0] == .invalid(date: "2026-10-04", .unsupportedFrame(minutes: 1410)))
        let badZone = try P.decode(P.read(days: [{ var json = P.day(date); json["startsAt"] = "2026-12-07T08:00:00Z"; return json }()], zone: "Not/AZone"))
        #expect(badZone.days[0] == .invalid(date: date, .timezone))
    }

    @Test func instantsMustBeStrictUtcMinuteAlignedAndRealOrTheDayIsUnreadable() throws {
        let f = P.frame(date)
        let bad: [(String, String)] = [
            ("offsetless", "2026-12-07T10:00:00"), ("non-Z offset", "2026-12-07T02:00:00-08:00"), ("impossible", "2026-02-30T10:00:00Z"), ("date only", "2026-12-07"),
            ("seconds", "2026-12-07T18:00:30Z"), ("millis", "2026-12-07T18:00:00.500Z"), ("rollover", "2026-12-07T25:00:00Z"), ("garbage", "soon"),
        ]
        for (label, text) in bad {
            let read = try simple { json in
                var occurrences = json["occurrences"] as! [P.JSON]
                var fragments = occurrences[0]["fragments"] as! [P.JSON]
                fragments[0]["startsAt"] = text
                occurrences[0]["fragments"] = fragments
                json["occurrences"] = occurrences
            }
            #expect(invalid(read) == .unreadable, "\(label)")
        }
        let wholeDayBad = try simple { json in json["endsAt"] = "2026-12-08T08:00:00" }
        #expect(invalid(wholeDayBad) == .unreadable)
        _ = f
    }

    @Test func spanRulesRejectReversedOutsideOverlappingAndInconsistentLayersAsInvalid() throws {
        let f = P.frame(date)
        func withFragments(_ fragments: [P.JSON]) throws -> AvailabilityRead {
            try simple { json in
                var occurrences = json["occurrences"] as! [P.JSON]
                occurrences[0]["fragments"] = fragments
                json["occurrences"] = occurrences
            }
        }
        #expect(invalid(try withFragments([P.fragment("a", P.at(date, 12), P.at(date, 11))])) == .span("fragment reversed"))
        #expect(invalid(try withFragments([P.fragment("a", P.at(date, 12), P.at(date, 12))])) == .span("fragment reversed"))
        #expect(invalid(try withFragments([P.fragment("a", P.at("2026-12-06", 23), P.at(date, 1))])) == .span("fragment outside the day"))
        #expect(invalid(try withFragments([P.fragment("a", P.at(date, 22), P.at("2026-12-08", 1))])) == .span("fragment outside the day"))
        #expect(invalid(try withFragments([P.fragment("a", P.at(date, 10), P.at(date, 12)), P.fragment("b", P.at(date, 11), P.at(date, 13))])) == .span("overlapping fragments"))
        let touching = try withFragments([P.fragment("a", P.at(date, 10), P.at(date, 11)), P.fragment("b", P.at(date, 11), P.at(date, 12))])
        #expect(try knownDay(touching).occurrences[0].fragments.count == 2)
        let busyWrongFlag = try simple { json in
            var busy = json["busy"] as! [P.JSON]
            busy[0]["startsBeforeDay"] = true
            json["busy"] = busy
        }
        #expect(invalid(busyWrongFlag) == .flags("busy"))
        let busyOutside = try simple { json in json["busy"] = [P.busy("blk", P.at("2026-12-08", 9), P.at("2026-12-08", 10), day: f)] }
        #expect(invalid(busyOutside) == .span("busy"))
        let occupiedReversed = try simple { json in json["occupied"] = [P.occupied(P.at(date, 16), P.at(date, 15), day: f)] }
        #expect(invalid(occupiedReversed) == .span("occupied"))
        let crossing = try simple { json in
            json["busy"] = [P.busy("blk", P.at("2026-12-06", 23), P.at(date, 1), day: f)]
            json["occupied"] = [P.occupied(P.at(date, 23), P.at("2026-12-08", 1), day: f)]
        }
        let day = try knownDay(crossing)
        #expect(day.busy[0].startsBeforeDay && !day.busy[0].endsAfterDay && day.occupied[0].endsAfterDay && !day.occupied[0].startsBeforeDay)
        let overlappingAcross = try simple { json in
            var occurrences = json["occurrences"] as! [P.JSON]
            occurrences.append(P.occurrence("r:2@\(date)", ruleRef: "r:2", source: (P.at(date, 11), P.at(date, 13)), fragments: [P.fragment("c", P.at(date, 11), P.at(date, 13))]))
            json["occurrences"] = occurrences
        }
        #expect(invalid(overlappingAcross) == .span("overlapping fragments across occurrences"))
    }

    @Test func aCollapsedOccurrenceWithNoFragmentsIsKnownAndAnyOtherNonForwardSourceIsInvalid() throws {
        func withOccurrence(source: (Date, Date), collapsed: Bool, fragments: [P.JSON]) throws -> AvailabilityRead {
            try simple { json in
                var occurrence = P.occurrence("r:1@\(date)", source: source, fragments: fragments)
                occurrence["collapsed"] = collapsed
                json["occurrences"] = [occurrence]
            }
        }
        let collapsed = try withOccurrence(source: (P.at(date, 10), P.at(date, 10)), collapsed: true, fragments: [])
        let day = try knownDay(collapsed)
        #expect(day.occurrences.count == 1 && day.occurrences[0].collapsed && day.occurrences[0].fragments.isEmpty)
        let reversed = try withOccurrence(source: (P.at(date, 11), P.at(date, 10)), collapsed: true, fragments: [])
        #expect(try knownDay(reversed).occurrences[0].collapsed)
        #expect(invalid(try withOccurrence(source: (P.at(date, 10), P.at(date, 10)), collapsed: false, fragments: [])) == .span("source"))
        #expect(invalid(try withOccurrence(source: (P.at(date, 10), P.at(date, 10)), collapsed: true, fragments: [P.fragment("f", P.at(date, 10), P.at(date, 11))])) == .span("collapsed source"))
        #expect(invalid(try withOccurrence(source: (P.at(date, 10), P.at(date, 12)), collapsed: true, fragments: [])) == .span("collapsed source"))
        let ordinary = try withOccurrence(source: (P.at(date, 10), P.at(date, 12)), collapsed: false, fragments: [P.fragment("f", P.at(date, 10), P.at(date, 12))])
        #expect(try knownDay(ordinary).occurrences[0].fragments.count == 1)
    }

    @Test func courtShapesAreStrictAndAnExplicitDeletedCourtNeverReadsAsResolved() throws {
        func withCourt(_ court: P.JSON) throws -> AvailabilityRead {
            try simple { json in
                var occurrences = json["occurrences"] as! [P.JSON]
                occurrences[0]["court"] = court
                json["occurrences"] = occurrences
            }
        }
        let explicit = try withCourt(["intent": "explicit", "state": "resolved", "id": "crt_2", "name": "Mission"])
        #expect(try knownDay(explicit).occurrences[0].court == AvailabilityCourt(intent: .explicit, state: .resolved, id: "crt_2", name: "Mission"))
        let deleted = try withCourt(["intent": "explicit", "state": "unavailable", "id": NSNull(), "name": NSNull()])
        #expect(try knownDay(deleted).occurrences[0].court == AvailabilityCourt(intent: .explicit, state: .unavailable, id: nil, name: nil))
        let none = try withCourt(["intent": "default", "state": "none_listed", "id": NSNull(), "name": NSNull()])
        #expect(try knownDay(none).occurrences[0].court.state == .noneListed)
        #expect(invalid(try withCourt(["intent": "default", "state": "resolved", "id": NSNull(), "name": NSNull()])) == .structure("resolved court without id"))
        #expect(invalid(try withCourt(["intent": "explicit", "state": "unavailable", "id": "crt_9", "name": NSNull()])) == .structure("unresolved court with id"))
        #expect(invalid(try withCourt(["intent": "sometimes", "state": "resolved", "id": "crt_1", "name": "x"])) == .structure("court"))
        #expect(invalid(try withCourt(["intent": "default", "state": "pending", "id": NSNull(), "name": NSNull()])) == .structure("court"))
        let badRecurrence = try simple { json in
            var occurrences = json["occurrences"] as! [P.JSON]
            occurrences[0]["recurrence"] = "daily"
            json["occurrences"] = occurrences
        }
        #expect(invalid(badRecurrence) == .structure("recurrence"))
    }

    @Test func topLevelFieldsAreStrictWhereTheyGateWritesAndClosedWhenAbsent() throws {
        let f = P.frame(date)
        _ = f
        let minimal = try P.decode(P.read(days: [P.day(date)]) { json in
            json.removeValue(forKey: "revision"); json.removeValue(forKey: "capabilities"); json["role"] = "padel"; json["prerequisite"] = ["step": "offer", "reason": "something_new", "role": NSNull()] as P.JSON
        })
        #expect(minimal.revision == nil && minimal.capabilities.create == .closed && minimal.capabilities.edit == .closed && minimal.capabilities.remove == .closed && minimal.role == nil)
        #expect(minimal.prerequisite == AvailabilityPrerequisite(reason: .other("something_new"), role: nil))
        let blocked = try P.decode(P.read(days: [P.day(date)]) { json in
            json["capabilities"] = ["create": ["allowed": false, "blockedBy": ["courts_none_listed"]], "edit": ["allowed": true], "remove": ["allowed": true, "blockedBy": []]] as P.JSON
            json["courts"] = ["state": "confirmed_empty", "orderedBy": "name", "list": [P.JSON]()] as P.JSON
            json["prerequisite"] = ["step": "offer", "reason": "length_missing", "role": "private"] as P.JSON
        })
        #expect(blocked.capabilities.create == AvailabilityCapability(allowed: false, blockedBy: ["courts_none_listed"]) && blocked.capabilities.edit.allowed && blocked.capabilities.edit.blockedBy.isEmpty)
        #expect(blocked.courts.state == .confirmedEmpty && blocked.courts.list.isEmpty && blocked.prerequisite == AvailabilityPrerequisite(reason: .lengthMissing, role: .private))
        let revisionText = try P.decode(P.read(days: [P.day(date)]) { json in json["revision"] = "7" })
        #expect(revisionText.revision == nil)
        for broken: (String, (inout P.JSON) -> Void) in [
            ("timezone", { $0.removeValue(forKey: "timezone") }), ("asOf", { $0["asOf"] = "now" }), ("minimum", { $0.removeValue(forKey: "minimum") }),
            ("courts", { $0["courts"] = ["state": "maybe", "list": [P.JSON]()] as P.JSON }), ("gap", { $0.removeValue(forKey: "gapMinutes") }), ("days", { $0["days"] = "none" }),
        ] {
            #expect(throws: (any Error).self) { _ = try P.decode(P.read(days: [P.day(date)], edit: broken.1)) }
        }
    }

    @Test func theRequestBodyCarriesTheRangeAndOnlyAnExplicitRole() throws {
        func body(_ input: AvailabilityInput) throws -> [String: String] {
            try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(input)) as? [String: String] ?? ["bad": "bad"]
        }
        #expect(Call<AvailabilityInput, AvailabilityRead>.listAvailability.operation.name == "listAvailability")
        #expect(try body(AvailabilityInput(from: "2026-12-07", to: "2026-12-07", role: nil)) == ["from": "2026-12-07", "to": "2026-12-07"])
        #expect(try body(AvailabilityInput(from: "2026-12-07", to: "2026-12-13", role: .private)) == ["from": "2026-12-07", "to": "2026-12-13", "role": "private"])
        #expect(try body(AvailabilityInput(from: "2026-12-07", to: "2026-12-07", role: .hitting))["role"] == "hitting")
    }
}
