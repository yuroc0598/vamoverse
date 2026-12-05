import Foundation
import Testing
@testable import VamoKit

struct AvailabilityGapTests {
    private let scope = "usr_alex:1"

    private func readJSON(gap: Int, revision: Int64?) -> String {
        let rev = revision.map { "\($0)" } ?? "null"
        return #"{"timezone":"America/Los_Angeles","asOf":"2026-12-04T18:00:00.000Z","revision":\#(rev),"role":null,"prerequisite":null,"minimum":{},"gapMinutes":\#(gap),"courts":{"state":"confirmed_empty","list":[]},"capabilities":{},"days":[]}"#
    }

    private func read(gap: Int, revision: Int64? = 7) throws -> AvailabilityRead {
        try JSONDecoder().decode(AvailabilityRead.self, from: Data(readJSON(gap: gap, revision: revision).utf8))
    }

    private func result(gap: Int, revision: Int64? = 8, unchanged: Bool = false) throws -> AvailabilityGapResult {
        let body = String(readJSON(gap: gap, revision: revision).dropLast()) + ",\"unchanged\":\(unchanged)}"
        return try JSONDecoder().decode(AvailabilityGapResult.self, from: Data(body.utf8))
    }

    private func staleError(revision: Double = 9, gap: Double = 30, reason: String = "stale_revision", status: Int = 409, asOf: String? = "2026-12-04T18:00:00.000Z", message: String = "That changed. I reloaded it.") -> APIError {
        var details: [String: JSONValue] = ["reason": .string(reason), "field": .string("none"), "revision": .number(revision), "gapMinutes": .number(gap)]
        if let asOf { details["asOf"] = .string(asOf) }
        return APIError(code: "conflict", message: message, status: status, details: .object(details))
    }

    private func ready(gap: Int = 15, revision: Int64? = 7, scope custom: String? = nil) throws -> AvailabilityGapMachine {
        var machine = AvailabilityGapMachine()
        machine.open(scope: custom ?? scope)
        let token = try #require(machine.beginRead(current: custom ?? scope))
        #expect(machine.applyRead(try read(gap: gap, revision: revision), token: token, current: custom ?? scope) == (GapSnapshot(gapMinutes: gap, revision: revision) == nil ? .needsReread : .applied))
        return machine
    }

    @Test func theWriteInputCarriesOnlyTheChoiceTheRevisionAndTheExplicitRange() throws {
        func keys(_ input: AvailabilitySetGapInput) throws -> [String: Any] {
            try JSONSerialization.jsonObject(with: JSONEncoder().encode(input)) as? [String: Any] ?? [:]
        }
        let full = try keys(AvailabilitySetGapInput(gapMinutes: 30, revision: 7, range: AvailabilityRange(from: "2026-12-04", to: "2026-12-04")))
        #expect(Set(full.keys) == ["gapMinutes", "revision", "range"] && full["gapMinutes"] as? Int == 30 && full["revision"] as? Int == 7)
        #expect((full["range"] as? [String: String]) == ["from": "2026-12-04", "to": "2026-12-04"])
        let bare = try keys(AvailabilitySetGapInput(gapMinutes: 0, revision: 1))
        #expect(Set(bare.keys) == ["gapMinutes", "revision"] && bare["role"] == nil)
        #expect(Command<AvailabilitySetGapInput, AvailabilityGapResult>.availabilitySetGap.name == "availability.setGap")
    }

    @Test func theResultKeepsTheFullReadIncludingTheGapAndTheRevision() throws {
        let value = try result(gap: 30, revision: 8, unchanged: false)
        #expect(!value.unchanged && value.read.gapMinutes == 30 && value.read.revision == 8)
        #expect(try result(gap: 15, revision: 8, unchanged: true).unchanged)
        #expect(throws: (any Error).self) { try JSONDecoder().decode(AvailabilityGapResult.self, from: Data(self.readJSON(gap: 15, revision: 8).utf8)) }
        #expect(throws: (any Error).self) { try JSONDecoder().decode(AvailabilityGapResult.self, from: Data(#"{"unchanged":true}"#.utf8)) }
    }

    @Test func onlyZeroFifteenAndThirtyWithARevisionMakeACoherentSnapshot() throws {
        for gap in [0, 15, 30] { #expect(GapSnapshot(gapMinutes: gap, revision: 3)?.gapMinutes == gap) }
        for gap in [-15, 5, 10, 45, 60, 1000] { #expect(GapSnapshot(gapMinutes: gap, revision: 3) == nil) }
        #expect(GapSnapshot(gapMinutes: 15, revision: nil) == nil && GapSnapshot(gapMinutes: 15, revision: -1) == nil)
        #expect(GapSnapshot(try read(gap: 15, revision: 4)) == GapSnapshot(gapMinutes: 15, revision: 4))
        #expect(GapSnapshot(try read(gap: 15, revision: nil)) == nil && GapSnapshot(try read(gap: 7, revision: 4)) == nil)
    }

    @Test func aStaleConflictIsUsableOnlyWhenTheTypedFreshReadIsWellFormed() {
        let parsed = AvailabilityGapStale.parse(staleError())
        #expect(parsed?.snapshot == GapSnapshot(gapMinutes: 30, revision: 9) && parsed?.message == "That changed. I reloaded it.")
        #expect(AvailabilityGapStale.parse(staleError(message: "  "))?.message == nil)
        #expect(AvailabilityGapStale.parse(staleError(reason: "stale_fragment")) == nil)
        #expect(AvailabilityGapStale.parse(staleError(reason: "unknown")) == nil)
        #expect(AvailabilityGapStale.parse(staleError(status: 400)) == nil && AvailabilityGapStale.parse(staleError(status: 500)) == nil)
        #expect(AvailabilityGapStale.parse(staleError(gap: 20)) == nil && AvailabilityGapStale.parse(staleError(gap: 15.5)) == nil && AvailabilityGapStale.parse(staleError(gap: -15)) == nil)
        #expect(AvailabilityGapStale.parse(staleError(revision: 9.5)) == nil && AvailabilityGapStale.parse(staleError(revision: -1)) == nil && AvailabilityGapStale.parse(staleError(revision: 1e18)) == nil)
        #expect(AvailabilityGapStale.parse(staleError(asOf: nil)) == nil && AvailabilityGapStale.parse(staleError(asOf: "yesterday")) == nil)
        #expect(AvailabilityGapStale.parse(APIError(code: "conflict", message: "m", status: 409, details: nil)) == nil)
        #expect(AvailabilityGapStale.parse(APIError(code: "conflict", message: "m", status: 409, details: .string("x"))) == nil)
        #expect(AvailabilityGapStale.parse(APIError(code: "conflict", message: "m", status: 409, details: .object(["reason": .string("stale_revision")]))) == nil)
    }

    @Test func noChoiceIsOfferedBeforeACoherentReadAndTheCurrentValueIsNeverASendableChoice() throws {
        var machine = AvailabilityGapMachine()
        machine.open(scope: scope)
        for choice in GapSnapshot.choices { #expect(!machine.canChoose(choice, current: scope)) }
        #expect(machine.selection == nil && machine.phase == .loading)
        let token = try #require(machine.beginRead(current: scope))
        #expect(machine.applyRead(try read(gap: 15, revision: 7), token: token, current: scope) == .applied)
        #expect(machine.selection == 15 && machine.phase == .ready)
        #expect(machine.canChoose(0, current: scope) && machine.canChoose(30, current: scope) && !machine.canChoose(15, current: scope) && !machine.canChoose(5, current: scope))
        #expect(machine.begin(15, current: scope) == nil && machine.phase == .ready)
        var incoherent = AvailabilityGapMachine()
        incoherent.open(scope: scope)
        let t = try #require(incoherent.beginRead(current: scope))
        #expect(incoherent.applyRead(try read(gap: 7, revision: 7), token: t, current: scope) == .needsReread)
        #expect(incoherent.selection == nil && GapSnapshot.choices.allSatisfy { !incoherent.canChoose($0, current: scope) })
        var noRevision = AvailabilityGapMachine()
        noRevision.open(scope: scope)
        let u = try #require(noRevision.beginRead(current: scope))
        #expect(noRevision.applyRead(try read(gap: 15, revision: nil), token: u, current: scope) == .needsReread && noRevision.begin(0, current: scope) == nil)
    }

    @Test func aDifferentChoiceStartsExactlyOneWriteWithTheConfirmedRevisionAndLocksEverythingWhileItRuns() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatch = try #require(machine.begin(30, current: scope))
        #expect(dispatch.gapMinutes == 30 && dispatch.revision == 7 && dispatch.scope == scope && machine.busy)
        #expect(machine.selection == 15, "no optimistic selection")
        for choice in GapSnapshot.choices { #expect(!machine.canChoose(choice, current: scope) && machine.begin(choice, current: scope) == nil) }
        #expect(!machine.requestReread(current: scope) && machine.beginRead(current: scope) == nil)
    }

    @Test func aChangedResultMatchingTheRequestIsSavedAndTheSelectionComesOnlyFromTheResponse() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatch = try #require(machine.begin(30, current: scope))
        #expect(machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: scope) == .saved)
        #expect(machine.selection == 30 && machine.confirmed == GapSnapshot(gapMinutes: 30, revision: 8) && machine.phase == .ready && machine.message == nil)
        let next = try #require(machine.begin(0, current: scope))
        #expect(next.revision == 8, "the next write uses the revision the server just returned")
    }

    @Test func anUnchangedOrMismatchedResultIsAppliedFromTheServerButNeverClaimedSaved() throws {
        var unchanged = try ready(gap: 15, revision: 7)
        let first = try #require(unchanged.begin(30, current: scope))
        #expect(unchanged.finish(id: first.id, outcome: .success(try result(gap: 15, revision: 7, unchanged: true)), current: scope) == .applied)
        #expect(unchanged.selection == 15 && unchanged.phase == .ready)
        var mismatch = try ready(gap: 15, revision: 7)
        let second = try #require(mismatch.begin(30, current: scope))
        #expect(mismatch.finish(id: second.id, outcome: .success(try result(gap: 0, revision: 8)), current: scope) == .applied)
        #expect(mismatch.selection == 0 && mismatch.confirmed?.revision == 8)
        var flagged = try ready(gap: 15, revision: 7)
        let third = try #require(flagged.begin(30, current: scope))
        #expect(flagged.finish(id: third.id, outcome: .success(try result(gap: 30, revision: 8, unchanged: true)), current: scope) == .applied)
    }

    @Test func aWellFormedStaleConflictShowsTheFreshValueAndMessageWithoutSavedOrAnyReplay() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatch = try #require(machine.begin(30, current: scope))
        let outcome = AvailabilityGapMachine.classify(.failure(staleError(revision: 9, gap: 0)))
        #expect(outcome == .stale(try #require(GapSnapshot(gapMinutes: 0, revision: 9)), "That changed. I reloaded it."))
        #expect(machine.finish(id: dispatch.id, outcome: outcome, current: scope) == .appliedStale)
        #expect(machine.selection == 0 && machine.confirmed == GapSnapshot(gapMinutes: 0, revision: 9) && machine.message == "That changed. I reloaded it.")
        #expect(machine.phase == .ready && !machine.busy && machine.rereadToken == 0, "applied as a read only: no write is pending and no reread is forced")
        let again = try #require(machine.begin(15, current: scope))
        #expect(again.revision == 9 && machine.message == nil, "a new tap is a new user choice against the fresh revision")
    }

    @Test func anyOtherOrAmbiguousOutcomeLocksTheChoicesUntilAnAuthoritativeRereadAndNeverClaimsAResult() throws {
        let failures: [APIError] = [APIError(code: "boom", message: "m", status: 500), APIError(code: "network", message: "m", status: 0), staleError(gap: 20), staleError(status: 500), APIError(code: "forbidden", message: "m", status: 403)]
        for error in failures {
            var machine = try ready(gap: 15, revision: 7)
            let dispatch = try #require(machine.begin(30, current: scope))
            #expect(AvailabilityGapMachine.classify(.failure(error)) == .failed)
            #expect(machine.finish(id: dispatch.id, outcome: .failed, current: scope) == .needsReread)
            #expect(machine.phase == .needsReread && machine.selection == nil && machine.confirmed == nil && machine.rereadToken == 1)
            for choice in GapSnapshot.choices { #expect(!machine.canChoose(choice, current: scope) && machine.begin(choice, current: scope) == nil) }
            let token = try #require(machine.beginRead(current: scope))
            #expect(machine.applyRead(try read(gap: 30, revision: 8), token: token, current: scope) == .applied)
            #expect(machine.phase == .ready && machine.selection == 30)
            let resumed = try #require(machine.begin(0, current: scope))
            #expect(resumed.revision == 8)
        }
        var malformed = try ready(gap: 15, revision: 7)
        let dispatch = try #require(malformed.begin(30, current: scope))
        #expect(malformed.finish(id: dispatch.id, outcome: .success(try result(gap: 7, revision: 8)), current: scope) == .needsReread && malformed.phase == .needsReread)
        var noRevision = try ready(gap: 15, revision: 7)
        let other = try #require(noRevision.begin(30, current: scope))
        #expect(noRevision.finish(id: other.id, outcome: .success(try result(gap: 30, revision: nil)), current: scope) == .needsReread)
    }

    @Test func aFailedRereadKeepsTheChoicesLockedAndOnlyAnExplicitRereadIsAllowed() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatch = try #require(machine.begin(30, current: scope))
        _ = machine.finish(id: dispatch.id, outcome: .failed, current: scope)
        let token = try #require(machine.beginRead(current: scope))
        #expect(machine.readFailed(token: token, current: scope) == .needsReread && machine.phase == .needsReread && machine.selection == nil)
        #expect(machine.requestReread(current: scope) && GapSnapshot.choices.allSatisfy { !machine.canChoose($0, current: scope) })
        var loading = AvailabilityGapMachine()
        loading.open(scope: scope)
        let t = try #require(loading.beginRead(current: scope))
        #expect(loading.readFailed(token: t, current: scope) == .needsReread && loading.phase == .needsReread)
        var steady = try ready(gap: 15, revision: 7)
        let s = try #require(steady.beginRead(current: scope))
        #expect(steady.readFailed(token: s, current: scope) == .keptCurrent && steady.phase == .ready && steady.selection == 15)
    }

    @Test func aCompletionFromAnotherViewerGenerationOrNavigationContextIsDroppedWithoutApplyingAnything() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatch = try #require(machine.begin(30, current: scope))
        #expect(machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: "usr_other:1") == .dropped)
        #expect(machine.phase == .closed && machine.confirmed == nil && machine.selection == nil && machine.message == nil)
        #expect(machine.beginRead(current: scope) == nil && machine.begin(0, current: scope) == nil)
        for other in [nil, "usr_alex:2", "usr_other:1"] as [String?] {
            var again = try ready(gap: 15, revision: 7)
            let token = try #require(again.beginRead(current: scope))
            #expect(again.applyRead(try read(gap: 30, revision: 9), token: token, current: other) == .dropped)
            #expect(again.selection == 15)
            let d = try #require(again.begin(30, current: scope))
            #expect(again.finish(id: d.id, outcome: .stale(try #require(GapSnapshot(gapMinutes: 0, revision: 9)), "m"), current: other) == .dropped && again.phase == .closed)
        }
        var left = try ready(gap: 15, revision: 7)
        let running = try #require(left.begin(30, current: scope))
        left.open(scope: nil)
        #expect(left.finish(id: running.id, outcome: .success(try result(gap: 30, revision: 8)), current: scope) == .ignored)
        #expect(left.selection == nil && left.phase == .closed)
        var unscoped = AvailabilityGapMachine()
        unscoped.open(scope: nil)
        #expect(unscoped.phase == .closed && unscoped.beginRead(current: nil) == nil && unscoped.begin(0, current: nil) == nil)
    }

    @Test func anOlderReadNeverOverwritesANewerOneAndNoReadLandsWhileAWriteRuns() throws {
        var machine = AvailabilityGapMachine()
        machine.open(scope: scope)
        let old = try #require(machine.beginRead(current: scope))
        let new = try #require(machine.beginRead(current: scope))
        #expect(machine.applyRead(try read(gap: 30, revision: 9), token: new, current: scope) == .applied)
        #expect(machine.applyRead(try read(gap: 0, revision: 3), token: old, current: scope) == .ignored)
        #expect(machine.selection == 30 && machine.confirmed?.revision == 9)
        let dispatch = try #require(machine.begin(0, current: scope))
        let late = machine.beginRead(current: scope)
        #expect(late == nil)
        #expect(machine.applyRead(try read(gap: 15, revision: 10), token: new + 1, current: scope) == .ignored)
        #expect(machine.phase == .writing(id: dispatch.id, wanted: 0, revision: 9))
    }

    @Test func aQueuedDispatchIsRefusedAfterDismissalProviderLossAScopeChangeOrWhenItIsNoLongerTheActiveTicket() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatch = try #require(machine.begin(30, current: scope))
        #expect(machine.mayDispatch(dispatch, current: scope))
        #expect(!machine.mayDispatch(dispatch, current: nil), "provider or confirmation lost in the same generation")
        #expect(!machine.mayDispatch(dispatch, current: "usr_other:1") && !machine.mayDispatch(dispatch, current: "usr_alex:2"))
        let wrongRevision = AvailabilityGapMachine.Dispatch(id: dispatch.id, gapMinutes: 30, revision: 6, scope: scope)
        let wrongChoice = AvailabilityGapMachine.Dispatch(id: dispatch.id, gapMinutes: 0, revision: 7, scope: scope)
        let wrongId = AvailabilityGapMachine.Dispatch(id: dispatch.id + 1, gapMinutes: 30, revision: 7, scope: scope)
        let wrongScope = AvailabilityGapMachine.Dispatch(id: dispatch.id, gapMinutes: 30, revision: 7, scope: "usr_other:1")
        for forged in [wrongRevision, wrongChoice, wrongId, wrongScope] { #expect(!machine.mayDispatch(forged, current: scope)) }
        machine.open(scope: nil)
        #expect(!machine.mayDispatch(dispatch, current: scope) && machine.phase == .closed)
        machine.abandon(dispatch)
        #expect(machine.phase == .closed && machine.confirmed == nil)
        #expect(machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: scope) == .ignored)
        #expect(machine.selection == nil)
    }

    @Test func abandoningAnUnsentDispatchClosesTheMachineWithoutSelectionOrAnyResult() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatch = try #require(machine.begin(30, current: scope))
        machine.abandon(dispatch)
        #expect(machine.phase == .closed && machine.selection == nil && machine.confirmed == nil && machine.message == nil && !machine.busy)
        #expect(machine.begin(0, current: scope) == nil && machine.beginRead(current: scope) == nil)
        var other = try ready(gap: 15, revision: 7)
        let active = try #require(other.begin(30, current: scope))
        let stranger = AvailabilityGapMachine.Dispatch(id: active.id + 5, gapMinutes: 30, revision: 7, scope: scope)
        other.abandon(stranger)
        #expect(other.busy && other.mayDispatch(active, current: scope), "abandoning a different ticket changes nothing")
    }

    @Test func aReadStartedBeforeAWriteCannotReplaceTheCommittedSelectionAfterTheWriteCompletes() throws {
        var machine = try ready(gap: 15, revision: 7)
        let early = try #require(machine.beginRead(current: scope))
        let dispatch = try #require(machine.begin(30, current: scope))
        #expect(machine.applyRead(try read(gap: 15, revision: 7), token: early, current: scope) == .ignored)
        #expect(machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: scope) == .saved)
        #expect(machine.applyRead(try read(gap: 15, revision: 7), token: early, current: scope) == .ignored)
        #expect(machine.readFailed(token: early, current: scope) == .ignored)
        #expect(machine.selection == 30 && machine.confirmed == GapSnapshot(gapMinutes: 30, revision: 8) && machine.phase == .ready)
    }

    @Test func aReadFromBeforeACloseAndReopenOfTheSameScopeIsNeverAcceptedAndTokensAreNeverReused() throws {
        var machine = AvailabilityGapMachine()
        machine.open(scope: scope)
        let first = try #require(machine.beginRead(current: scope))
        machine.open(scope: scope)
        let second = try #require(machine.beginRead(current: scope))
        #expect(second > first)
        #expect(machine.applyRead(try read(gap: 0, revision: 3), token: first, current: scope) == .ignored && machine.selection == nil && machine.phase == .loading)
        machine.open(scope: nil)
        machine.open(scope: scope)
        #expect(machine.applyRead(try read(gap: 0, revision: 3), token: second, current: scope) == .ignored)
        let third = try #require(machine.beginRead(current: scope))
        #expect(third > second)
        #expect(machine.applyRead(try read(gap: 15, revision: 9), token: third, current: scope) == .applied && machine.selection == 15)
        #expect(machine.applyRead(try read(gap: 0, revision: 3), token: third, current: scope) == .ignored, "a token is consumed once")
        #expect(machine.selection == 15)
    }

    @Test func aResponseThatRegressesTheDispatchRevisionIsNeverAppliedAndRoutesThroughTheAuthoritativeReread() throws {
        let regressing: [(AvailabilityGapMachine.Outcome, String)] = [
            (.success(try result(gap: 30, revision: 7, unchanged: false)), "changed success must move the revision forward"),
            (.success(try result(gap: 30, revision: 6, unchanged: false)), "changed success regressed"),
            (.success(try result(gap: 15, revision: 6, unchanged: true)), "unchanged success regressed"),
            (.stale(try #require(GapSnapshot(gapMinutes: 0, revision: 7)), "m"), "stale must be strictly newer"),
            (.stale(try #require(GapSnapshot(gapMinutes: 0, revision: 6)), "m"), "stale regressed"),
        ]
        for (outcome, label) in regressing {
            var machine = try ready(gap: 15, revision: 7)
            let dispatch = try #require(machine.begin(30, current: scope))
            #expect(machine.finish(id: dispatch.id, outcome: outcome, current: scope) == .needsReread, "\(label)")
            #expect(machine.phase == .needsReread && machine.selection == nil && machine.confirmed == nil && machine.message == nil && machine.rereadToken == 1, "\(label)")
            #expect(GapSnapshot.choices.allSatisfy { !machine.canChoose($0, current: scope) }, "\(label)")
        }
        var forward = try ready(gap: 15, revision: 7)
        let a = try #require(forward.begin(30, current: scope))
        #expect(forward.finish(id: a.id, outcome: .success(try result(gap: 30, revision: 8)), current: scope) == .saved)
        var unchangedSame = try ready(gap: 15, revision: 7)
        let b = try #require(unchangedSame.begin(30, current: scope))
        #expect(unchangedSame.finish(id: b.id, outcome: .success(try result(gap: 15, revision: 7, unchanged: true)), current: scope) == .applied)
        var newer = try ready(gap: 15, revision: 7)
        let c = try #require(newer.begin(30, current: scope))
        #expect(newer.finish(id: c.id, outcome: .stale(try #require(GapSnapshot(gapMinutes: 0, revision: 8)), "m"), current: scope) == .appliedStale)
    }

    @Test func aReadThatRegressesTheKnownRevisionIsRejectedEvenDuringReconciliationAndStaysLocked() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatch = try #require(machine.begin(30, current: scope))
        #expect(machine.finish(id: dispatch.id, outcome: .failed, current: scope) == .needsReread)
        let lower = try #require(machine.beginRead(current: scope))
        #expect(machine.applyRead(try read(gap: 0, revision: 6), token: lower, current: scope) == .needsReread)
        #expect(machine.phase == .needsReread && machine.selection == nil && GapSnapshot.choices.allSatisfy { !machine.canChoose($0, current: scope) })
        let same = try #require(machine.beginRead(current: scope))
        #expect(machine.applyRead(try read(gap: 15, revision: 7), token: same, current: scope) == .applied && machine.selection == 15)
        var steady = try ready(gap: 15, revision: 9)
        let refresh = try #require(steady.beginRead(current: scope))
        #expect(steady.applyRead(try read(gap: 0, revision: 8), token: refresh, current: scope) == .needsReread && steady.phase == .needsReread && steady.selection == nil)
        let forward = try #require(steady.beginRead(current: scope))
        #expect(steady.applyRead(try read(gap: 30, revision: 12), token: forward, current: scope) == .applied && steady.selection == 30)
        steady.open(scope: scope)
        let fresh = try #require(steady.beginRead(current: scope))
        #expect(steady.applyRead(try read(gap: 0, revision: 1), token: fresh, current: scope) == .applied, "a new opening starts with no floor")
    }

    @Test func theWindowIsPartOfTheOpeningScopeSoAnotherDayNeverSharesStateWithThisOne() throws {
        let today = "usr_alex:1#2026-12-04"
        let tomorrow = "usr_alex:1#2026-12-05"
        var machine = try ready(gap: 15, revision: 7, scope: today)
        let dispatch = try #require(machine.begin(30, current: today))
        #expect(dispatch.scope == today && !machine.mayDispatch(dispatch, current: tomorrow))
        #expect(machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: tomorrow) == .dropped && machine.phase == .closed)
    }

    @Test func aFailedReadWhileReadyKeepsTheSteadyStateButConsumesItsToken() throws {
        var machine = try ready(gap: 15, revision: 7)
        let failed = try #require(machine.beginRead(current: scope))
        #expect(machine.readFailed(token: failed, current: scope) == .keptCurrent && machine.phase == .ready && machine.selection == 15)
        #expect(machine.applyRead(try read(gap: 0, revision: 9), token: failed, current: scope) == .ignored, "a failed read's token is consumed")
        #expect(machine.readFailed(token: failed, current: scope) == .ignored && machine.selection == 15 && machine.confirmed?.revision == 7)
        let next = try #require(machine.beginRead(current: scope))
        #expect(next > failed && machine.applyRead(try read(gap: 30, revision: 8), token: next, current: scope) == .applied && machine.selection == 30)
    }

    @Test func theLiveKeyUsesTheCurrentProviderLocalDayAndTheOpeningWindowMustMatchIt() throws {
        let opening = "usr_alex:1#2026-12-04"
        var machine = try ready(gap: 15, revision: 7, scope: opening)
        let dispatch = try #require(machine.begin(30, current: opening))
        #expect(machine.mayDispatch(dispatch, current: opening))
        let rolled = "usr_alex:1#2026-12-05"
        #expect(!machine.mayDispatch(dispatch, current: rolled) && !machine.mayDispatch(dispatch, current: nil))
        #expect(machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: rolled) == .dropped && machine.phase == .closed && machine.selection == nil)
        var steady = try ready(gap: 15, revision: 7, scope: opening)
        let token = try #require(steady.beginRead(current: opening))
        #expect(steady.applyRead(try read(gap: 0, revision: 9), token: token, current: rolled) == .dropped && steady.selection == 15)
        #expect(!steady.canChoose(30, current: rolled) && steady.begin(30, current: rolled) == nil)
    }

    @Test func onlyACurrentReadFailureHasUserVisibleEffectsAndSupersededOrInvalidatedTokensAreSilent() throws {
        var current = try ready(gap: 15, revision: 7)
        let live = try #require(current.beginRead(current: scope))
        #expect(current.readFailed(token: live, current: scope) == .keptCurrent)
        var superseded = try ready(gap: 15, revision: 7)
        let old = try #require(superseded.beginRead(current: scope))
        let newer = try #require(superseded.beginRead(current: scope))
        #expect(superseded.readFailed(token: old, current: scope) == .ignored && superseded.phase == .ready && superseded.selection == 15)
        #expect(superseded.readFailed(token: newer, current: scope) == .keptCurrent)
        var beforeWrite = try ready(gap: 15, revision: 7)
        let early = try #require(beforeWrite.beginRead(current: scope))
        _ = try #require(beforeWrite.begin(30, current: scope))
        #expect(beforeWrite.readFailed(token: early, current: scope) == .ignored)
        var reopened = AvailabilityGapMachine()
        reopened.open(scope: scope)
        let first = try #require(reopened.beginRead(current: scope))
        reopened.open(scope: scope)
        #expect(reopened.readFailed(token: first, current: scope) == .ignored && reopened.phase == .loading)
        var otherViewer = try ready(gap: 15, revision: 7)
        let token = try #require(otherViewer.beginRead(current: scope))
        #expect(otherViewer.readFailed(token: token, current: "usr_other:1") == .dropped)
        var loading = AvailabilityGapMachine()
        loading.open(scope: scope)
        let t = try #require(loading.beginRead(current: scope))
        #expect(loading.readFailed(token: t, current: scope) == .needsReread)
        #expect(loading.readFailed(token: t, current: scope) == .ignored, "a consumed token never produces a second effect")
    }

    @Test func rereadIsOnlyAllowedWhenReadyOrLocked() throws {
        var machine = AvailabilityGapMachine()
        machine.open(scope: scope)
        #expect(!machine.requestReread(current: scope))
        let token = try #require(machine.beginRead(current: scope))
        _ = machine.applyRead(try read(gap: 15, revision: 7), token: token, current: scope)
        #expect(machine.requestReread(current: scope) && !machine.requestReread(current: "usr_other:1"))
    }

    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func theGapRouteIsNativeOnlyKeepsTheCalendarPathAndIsNeverProducedByParsingAPath() {
        #expect(AppLink.calendarGap.path == "/calendar" && AppLink.calendarGap.activityScreen.name == AppLink.coachCalendar(view: nil).activityScreen.name)
        for path in ["/calendar", "/calendar?view=week", "/calendar/gap", "/me/hours", "/settings/calendar", "vamoverse://calendar"] { #expect(AppLink.parse(path) != .calendarGap, "\(path)") }
        #expect(AppLink.calendarGap != AppLink.calendarCourts && AppLink.calendarGap != AppLink.coachCalendar(view: nil))
    }

    @Test(.enabled(if: !AvailabilityGapTests.source("CalendarGapScreen.swift").isEmpty)) func theScreenReadsOnlyAvailabilityDaysForTheProviderLocalDayWritesOnlySetGapAndKeepsEveryGuard() {
        let screen = Self.source("CalendarGapScreen.swift")
        #expect(screen.contains("if session.account?.isProvider == true, let scope = checkoutScope(session), let date = navigator.coachNav?.today {\n                CalendarGapContent(scope: scope, date: date).id(\"\\(scope)#\\(date)\")"))
        #expect(!screen.contains("phoneToday") && !screen.contains("Date()") && !screen.contains("TimeZone"))
        #expect(screen.components(separatedBy: "session.api.run(").count - 1 == 2)
        #expect(screen.contains("try await session.api.run(.availabilityDays, AvailabilityInput(from: date, to: date, role: nil))"))
        #expect(screen.contains("try await session.api.run(.availabilitySetGap, AvailabilitySetGapInput(gapMinutes: dispatch.gapMinutes, revision: dispatch.revision, range: AvailabilityRange(from: date, to: date)))"))
        for forbidden in ["hoursSet", "hoursGet", "hours.set", "availabilityAdd", "availabilityEdit", "availabilityRemove", "availabilityBlock", "providerUpdate"] { #expect(!screen.contains(forbidden), forbidden) }
        #expect(screen.contains("guard let dispatch = machine.begin(choice, current: live()) else { return }") && screen.contains("machine.finish(id: dispatch.id, outcome: AvailabilityGapMachine.classify(result), current: live())"))
        #expect(screen.contains("if effect == .saved { toasts.success(\"Saved\") }") && screen.components(separatedBy: "toasts.success(").count - 1 == 1)
        #expect(screen.contains("ForEach(GapSnapshot.choices, id: \\.self) { choice in") && screen.contains("Text(\"\\(choice) min\")") && screen.contains(".frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)"))
        #expect(screen.contains(".accessibilityAddTraits(machine.selection == choice ? .isSelected : [])") && screen.contains(".disabled(machine.phase != .ready || machine.busy)"))
        #expect(screen.contains(".onChange(of: live()) { _, now in if now != window { machine.open(scope: nil) } }") && screen.contains(".onDisappear { machine.open(scope: nil) }"))
        #expect(screen.contains("guard machine.scope != window, live() == window else { return }"))
        #expect(screen.contains("let effect = machine.readFailed(token: token, current: live())\n            guard effect == .needsReread || effect == .keptCurrent else { return }\n            session.handle(error)\n            toasts.error(error)"))
        let live = screen.components(separatedBy: "    private func live() -> String? {")[1].components(separatedBy: "\n    }\n")[0]
        #expect(live.contains("guard session.account?.isProvider == true, let current = navigator.coachNav?.today else { return nil }") && live.contains("return checkoutScope(session).map { \"\\($0)#\\(current)\" }"))
        #expect(!live.contains("\\(date)") && !live.contains("date") && screen.contains("@Environment(Navigator.self) private var navigator\n    @Environment(Toasts.self) private var toasts"))
        #expect(screen.contains("private var window: String { \"\\(scope)#\\(date)\" }"), "the pinned opening window still uses the captured date")
        #expect(screen.contains("private var window: String { \"\\(scope)#\\(date)\" }\n\n    private func live() -> String? {\n        guard session.account?.isProvider == true, let current = navigator.coachNav?.today else { return nil }\n        return checkoutScope(session).map { \"\\($0)#\\(current)\" }\n    }"))
        let write = screen.components(separatedBy: "    private func write(_ dispatch: AvailabilityGapMachine.Dispatch) async {")[1].components(separatedBy: "\n    }\n")[0]
        let gate = write.range(of: "guard machine.mayDispatch(dispatch, current: live()) else {\n            machine.abandon(dispatch)\n            return\n        }")
        let call = write.range(of: "try await session.api.run(.availabilitySetGap")
        #expect(gate != nil && call != nil && gate!.lowerBound < call!.lowerBound, "the gate runs immediately before the API call")
        #expect(write.contains("machine.finish(id: dispatch.id, outcome: AvailabilityGapMachine.classify(result), current: live())"))
        #expect(!screen.contains("Task.sleep") && !screen.contains("retry"))
        #expect(!screen.contains("selection = ") && !screen.contains("optimistic"))
    }

    @Test(.enabled(if: !AvailabilityGapTests.source("Navigator.swift").isEmpty)) func theGapRoutePushesOnTheCurrentStackAndIsProviderGatedAtTheDestination() {
        let navigator = Self.source("Navigator.swift")
        #expect(navigator.contains("case .calendarGap: if account.isProvider { CalendarGapScreen() } else { ContentUnavailableView(CoachCalendarChrome.gapUnavailable, systemImage: \"lock\") }"))
        #expect(navigator.components(separatedBy: ".calendarGap").count - 1 == 1)
        let root = navigator.components(separatedBy: "private func rootTab(for link: AppLink, isProvider: Bool) -> AppTab? {")[1].components(separatedBy: "\n    }\n")[0]
        #expect(!root.contains(".calendarGap") && root.contains("default: nil"))
        #expect(navigator.contains("paths[selected, default: []].append(link)"))
    }

    @Test(.enabled(if: !AvailabilityGapTests.source("CoachCalendar.swift").isEmpty)) func hoursSetAndTheExistingAvailabilityWritesAreNeverCalledFromTheMenuOrTheNewScreen() {
        for name in ["CoachCalendar.swift", "CalendarGapScreen.swift", "Navigator.swift"] {
            let text = Self.source(name)
            for forbidden in ["hoursSet", "hoursGet", ".hoursSave", "hours.set"] { #expect(!text.contains(forbidden), "\(name) \(forbidden)") }
        }
    }
}
