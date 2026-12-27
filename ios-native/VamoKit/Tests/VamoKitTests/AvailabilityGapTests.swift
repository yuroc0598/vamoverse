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
        let tokenOpt = machine.beginRead(current: custom ?? scope)
        let token = try #require(tokenOpt)
        let hoisted1 = try (machine.applyRead(try read(gap: gap, revision: revision), token: token, current: custom ?? scope) == (GapSnapshot(gapMinutes: gap, revision: revision) == nil ? .needsReread : .applied))
        #expect(hoisted1)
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
        #expect(Call<AvailabilitySetGapInput, AvailabilityGapResult>.setLessonGap.operation.name == "setLessonGap")
    }

    @Test func theResultKeepsTheFullReadIncludingTheGapAndTheRevision() throws {
        let value = try result(gap: 30, revision: 8, unchanged: false)
        #expect(!value.unchanged && value.read.gapMinutes == 30 && value.read.revision == 8)
        let hoisted2 = try (try result(gap: 15, revision: 8, unchanged: true).unchanged)
        #expect(hoisted2)
        let badData = Data(self.readJSON(gap: 15, revision: 8).utf8)
        #expect(throws: (any Error).self) { try JSONDecoder().decode(AvailabilityGapResult.self, from: badData) }
        #expect(throws: (any Error).self) { try JSONDecoder().decode(AvailabilityGapResult.self, from: Data(#"{"unchanged":true}"#.utf8)) }
    }

    @Test func onlyFiveMinuteStepsTo175WithARevisionMakeACoherentSnapshot() throws {
        for gap in [0, 5, 15, 30, 60, 95, 175] { #expect(GapSnapshot(gapMinutes: gap, revision: 3)?.gapMinutes == gap) }
        for gap in [-15, 7, 22, 176, 1000] { #expect(GapSnapshot(gapMinutes: gap, revision: 3) == nil) }
        #expect(GapSnapshot(gapMinutes: 15, revision: nil) == nil && GapSnapshot(gapMinutes: 15, revision: -1) == nil)
        let hoisted3 = try (GapSnapshot(try read(gap: 15, revision: 4)) == GapSnapshot(gapMinutes: 15, revision: 4))
        #expect(hoisted3)
        let hoisted4 = try (GapSnapshot(try read(gap: 15, revision: nil)) == nil && GapSnapshot(try read(gap: 7, revision: 4)) == nil)
        #expect(hoisted4)
    }

    @Test func aStaleConflictIsUsableOnlyWhenTheTypedFreshReadIsWellFormed() {
        let parsed = AvailabilityGapStale.parse(staleError())
        #expect(parsed?.snapshot == GapSnapshot(gapMinutes: 30, revision: 9) && parsed?.message == "That changed. I reloaded it.")
        #expect(AvailabilityGapStale.parse(staleError(message: "  "))?.message == nil)
        #expect(AvailabilityGapStale.parse(staleError(reason: "stale_fragment")) == nil)
        #expect(AvailabilityGapStale.parse(staleError(reason: "unknown")) == nil)
        #expect(AvailabilityGapStale.parse(staleError(status: 400)) == nil && AvailabilityGapStale.parse(staleError(status: 500)) == nil)
        #expect(AvailabilityGapStale.parse(staleError(gap: 22)) == nil && AvailabilityGapStale.parse(staleError(gap: 15.5)) == nil && AvailabilityGapStale.parse(staleError(gap: -15)) == nil)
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
        let tokenOpt = machine.beginRead(current: scope)
        let token = try #require(tokenOpt)
        let hoisted5 = try (machine.applyRead(try read(gap: 15, revision: 7), token: token, current: scope) == .applied)
        #expect(hoisted5)
        #expect(machine.selection == 15 && machine.phase == .ready)
        #expect(machine.canChoose(0, current: scope) && machine.canChoose(30, current: scope) && machine.canChoose(95, current: scope) && !machine.canChoose(15, current: scope) && !machine.canChoose(7, current: scope))
        let hoisted6 = (machine.begin(15, current: scope) == nil && machine.phase == .ready)
        #expect(hoisted6)
        var incoherent = AvailabilityGapMachine()
        incoherent.open(scope: scope)
        let tOpt = incoherent.beginRead(current: scope)
        let t = try #require(tOpt)
        let hoisted7 = try (incoherent.applyRead(try read(gap: 7, revision: 7), token: t, current: scope) == .needsReread)
        #expect(hoisted7)
        #expect(incoherent.selection == nil && GapSnapshot.choices.allSatisfy { !incoherent.canChoose($0, current: scope) })
        var noRevision = AvailabilityGapMachine()
        noRevision.open(scope: scope)
        let uOpt = noRevision.beginRead(current: scope)
        let u = try #require(uOpt)
        let hoisted8 = try (noRevision.applyRead(try read(gap: 15, revision: nil), token: u, current: scope) == .needsReread && noRevision.begin(0, current: scope) == nil)
        #expect(hoisted8)
    }

    @Test func aDifferentChoiceStartsExactlyOneWriteWithTheConfirmedRevisionAndLocksEverythingWhileItRuns() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatchOpt = machine.begin(30, current: scope)
        let dispatch = try #require(dispatchOpt)
        #expect(dispatch.gapMinutes == 30 && dispatch.revision == 7 && dispatch.scope == scope && machine.busy)
        #expect(machine.selection == 15, "no optimistic selection")
        for choice in GapSnapshot.choices { let hoisted9 = (!machine.canChoose(choice, current: scope) && machine.begin(choice, current: scope) == nil); #expect(hoisted9) }
        let hoisted10 = (!machine.requestReread(current: scope) && machine.beginRead(current: scope) == nil)
        #expect(hoisted10)
    }

    @Test func aChangedResultMatchingTheRequestIsSavedAndTheSelectionComesOnlyFromTheResponse() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatchOpt = machine.begin(30, current: scope)
        let dispatch = try #require(dispatchOpt)
        let hoisted11 = try (machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: scope) == .saved)
        #expect(hoisted11)
        #expect(machine.selection == 30 && machine.confirmed == GapSnapshot(gapMinutes: 30, revision: 8) && machine.phase == .ready && machine.message == nil)
        let nextOpt = machine.begin(0, current: scope)
        let next = try #require(nextOpt)
        #expect(next.revision == 8, "the next write uses the revision the server just returned")
    }

    @Test func anUnchangedOrMismatchedResultIsAppliedFromTheServerButNeverClaimedSaved() throws {
        var unchanged = try ready(gap: 15, revision: 7)
        let firstOpt = unchanged.begin(30, current: scope)
        let first = try #require(firstOpt)
        let hoisted12 = try (unchanged.finish(id: first.id, outcome: .success(try result(gap: 15, revision: 7, unchanged: true)), current: scope) == .applied)
        #expect(hoisted12)
        #expect(unchanged.selection == 15 && unchanged.phase == .ready)
        var mismatch = try ready(gap: 15, revision: 7)
        let secondOpt = mismatch.begin(30, current: scope)
        let second = try #require(secondOpt)
        let hoisted13 = try (mismatch.finish(id: second.id, outcome: .success(try result(gap: 0, revision: 8)), current: scope) == .applied)
        #expect(hoisted13)
        #expect(mismatch.selection == 0 && mismatch.confirmed?.revision == 8)
        var flagged = try ready(gap: 15, revision: 7)
        let thirdOpt = flagged.begin(30, current: scope)
        let third = try #require(thirdOpt)
        let hoisted14 = try (flagged.finish(id: third.id, outcome: .success(try result(gap: 30, revision: 8, unchanged: true)), current: scope) == .applied)
        #expect(hoisted14)
    }

    @Test func aWellFormedStaleConflictShowsTheFreshValueAndMessageWithoutSavedOrAnyReplay() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatchOpt = machine.begin(30, current: scope)
        let dispatch = try #require(dispatchOpt)
        let outcome = AvailabilityGapMachine.classify(.failure(staleError(revision: 9, gap: 0)))
        let hoisted15 = try (outcome == .stale(try #require(GapSnapshot(gapMinutes: 0, revision: 9)), "That changed. I reloaded it."))
        #expect(hoisted15)
        let hoisted16 = (machine.finish(id: dispatch.id, outcome: outcome, current: scope) == .appliedStale)
        #expect(hoisted16)
        #expect(machine.selection == 0 && machine.confirmed == GapSnapshot(gapMinutes: 0, revision: 9) && machine.message == "That changed. I reloaded it.")
        #expect(machine.phase == .ready && !machine.busy && machine.rereadToken == 0, "applied as a read only: no write is pending and no reread is forced")
        let againOpt = machine.begin(15, current: scope)
        let again = try #require(againOpt)
        #expect(again.revision == 9 && machine.message == nil, "a new tap is a new user choice against the fresh revision")
    }

    @Test func anyOtherOrAmbiguousOutcomeLocksTheChoicesUntilAnAuthoritativeRereadAndNeverClaimsAResult() throws {
        let failures: [APIError] = [APIError(code: "boom", message: "m", status: 500), APIError(code: "network", message: "m", status: 0), staleError(gap: 22), staleError(status: 500), APIError(code: "forbidden", message: "m", status: 403)]
        for error in failures {
            var machine = try ready(gap: 15, revision: 7)
            let dispatchOpt = machine.begin(30, current: scope)
            let dispatch = try #require(dispatchOpt)
            #expect(AvailabilityGapMachine.classify(.failure(error)) == .failed)
            let hoisted17 = (machine.finish(id: dispatch.id, outcome: .failed, current: scope) == .needsReread)
            #expect(hoisted17)
            #expect(machine.phase == .needsReread && machine.selection == nil && machine.confirmed == nil && machine.rereadToken == 1)
            for choice in GapSnapshot.choices { let hoisted18 = (!machine.canChoose(choice, current: scope) && machine.begin(choice, current: scope) == nil); #expect(hoisted18) }
            let tokenOpt = machine.beginRead(current: scope)
            let token = try #require(tokenOpt)
            let hoisted19 = try (machine.applyRead(try read(gap: 30, revision: 8), token: token, current: scope) == .applied)
            #expect(hoisted19)
            #expect(machine.phase == .ready && machine.selection == 30)
            let resumedOpt = machine.begin(0, current: scope)
            let resumed = try #require(resumedOpt)
            #expect(resumed.revision == 8)
        }
        var malformed = try ready(gap: 15, revision: 7)
        let dispatchOpt = malformed.begin(30, current: scope)
        let dispatch = try #require(dispatchOpt)
        let hoisted20 = try (malformed.finish(id: dispatch.id, outcome: .success(try result(gap: 7, revision: 8)), current: scope) == .needsReread && malformed.phase == .needsReread)
        #expect(hoisted20)
        var noRevision = try ready(gap: 15, revision: 7)
        let otherOpt = noRevision.begin(30, current: scope)
        let other = try #require(otherOpt)
        let hoisted21 = try (noRevision.finish(id: other.id, outcome: .success(try result(gap: 30, revision: nil)), current: scope) == .needsReread)
        #expect(hoisted21)
    }

    @Test func aFailedRereadKeepsTheChoicesLockedAndOnlyAnExplicitRereadIsAllowed() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatchOpt = machine.begin(30, current: scope)
        let dispatch = try #require(dispatchOpt)
        _ = machine.finish(id: dispatch.id, outcome: .failed, current: scope)
        let tokenOpt = machine.beginRead(current: scope)
        let token = try #require(tokenOpt)
        let hoisted22 = (machine.readFailed(token: token, current: scope) == .needsReread && machine.phase == .needsReread && machine.selection == nil)
        #expect(hoisted22)
        let hoisted23 = (machine.requestReread(current: scope) && GapSnapshot.choices.allSatisfy { !machine.canChoose($0, current: scope) })
        #expect(hoisted23)
        var loading = AvailabilityGapMachine()
        loading.open(scope: scope)
        let tOpt = loading.beginRead(current: scope)
        let t = try #require(tOpt)
        let hoisted24 = (loading.readFailed(token: t, current: scope) == .needsReread && loading.phase == .needsReread)
        #expect(hoisted24)
        var steady = try ready(gap: 15, revision: 7)
        let sOpt = steady.beginRead(current: scope)
        let s = try #require(sOpt)
        let hoisted25 = (steady.readFailed(token: s, current: scope) == .keptCurrent && steady.phase == .ready && steady.selection == 15)
        #expect(hoisted25)
    }

    @Test func aCompletionFromAnotherViewerGenerationOrNavigationContextIsDroppedWithoutApplyingAnything() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatchOpt = machine.begin(30, current: scope)
        let dispatch = try #require(dispatchOpt)
        let hoisted26 = try (machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: "usr_other:1") == .dropped)
        #expect(hoisted26)
        #expect(machine.phase == .closed && machine.confirmed == nil && machine.selection == nil && machine.message == nil)
        let hoisted27 = (machine.beginRead(current: scope) == nil && machine.begin(0, current: scope) == nil)
        #expect(hoisted27)
        for other in [nil, "usr_alex:2", "usr_other:1"] as [String?] {
            var again = try ready(gap: 15, revision: 7)
            let tokenOpt = again.beginRead(current: scope)
            let token = try #require(tokenOpt)
            let hoisted28 = try (again.applyRead(try read(gap: 30, revision: 9), token: token, current: other) == .dropped)
            #expect(hoisted28)
            #expect(again.selection == 15)
            let dOpt = again.begin(30, current: scope)
            let d = try #require(dOpt)
            let hoisted29 = try (again.finish(id: d.id, outcome: .stale(try #require(GapSnapshot(gapMinutes: 0, revision: 9)), "m"), current: other) == .dropped && again.phase == .closed)
            #expect(hoisted29)
        }
        var left = try ready(gap: 15, revision: 7)
        let runningOpt = left.begin(30, current: scope)
        let running = try #require(runningOpt)
        left.open(scope: nil)
        let hoisted30 = try (left.finish(id: running.id, outcome: .success(try result(gap: 30, revision: 8)), current: scope) == .ignored)
        #expect(hoisted30)
        #expect(left.selection == nil && left.phase == .closed)
        var unscoped = AvailabilityGapMachine()
        unscoped.open(scope: nil)
        let hoisted31 = (unscoped.phase == .closed && unscoped.beginRead(current: nil) == nil && unscoped.begin(0, current: nil) == nil)
        #expect(hoisted31)
    }

    @Test func anOlderReadNeverOverwritesANewerOneAndNoReadLandsWhileAWriteRuns() throws {
        var machine = AvailabilityGapMachine()
        machine.open(scope: scope)
        let oldOpt = machine.beginRead(current: scope)
        let old = try #require(oldOpt)
        let newOpt = machine.beginRead(current: scope)
        let new = try #require(newOpt)
        let hoisted32 = try (machine.applyRead(try read(gap: 30, revision: 9), token: new, current: scope) == .applied)
        #expect(hoisted32)
        let hoisted33 = try (machine.applyRead(try read(gap: 0, revision: 3), token: old, current: scope) == .ignored)
        #expect(hoisted33)
        #expect(machine.selection == 30 && machine.confirmed?.revision == 9)
        let dispatchOpt = machine.begin(0, current: scope)
        let dispatch = try #require(dispatchOpt)
        let late = machine.beginRead(current: scope)
        #expect(late == nil)
        let hoisted34 = try (machine.applyRead(try read(gap: 15, revision: 10), token: new + 1, current: scope) == .ignored)
        #expect(hoisted34)
        #expect(machine.phase == .writing(id: dispatch.id, wanted: 0, revision: 9))
    }

    @Test func aQueuedDispatchIsRefusedAfterDismissalProviderLossAScopeChangeOrWhenItIsNoLongerTheActiveTicket() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatchOpt = machine.begin(30, current: scope)
        let dispatch = try #require(dispatchOpt)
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
        let hoisted35 = try (machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: scope) == .ignored)
        #expect(hoisted35)
        #expect(machine.selection == nil)
    }

    @Test func abandoningAnUnsentDispatchClosesTheMachineWithoutSelectionOrAnyResult() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatchOpt = machine.begin(30, current: scope)
        let dispatch = try #require(dispatchOpt)
        machine.abandon(dispatch)
        #expect(machine.phase == .closed && machine.selection == nil && machine.confirmed == nil && machine.message == nil && !machine.busy)
        let hoisted36 = (machine.begin(0, current: scope) == nil && machine.beginRead(current: scope) == nil)
        #expect(hoisted36)
        var other = try ready(gap: 15, revision: 7)
        let activeOpt = other.begin(30, current: scope)
        let active = try #require(activeOpt)
        let stranger = AvailabilityGapMachine.Dispatch(id: active.id + 5, gapMinutes: 30, revision: 7, scope: scope)
        other.abandon(stranger)
        #expect(other.busy && other.mayDispatch(active, current: scope), "abandoning a different ticket changes nothing")
    }

    @Test func aReadStartedBeforeAWriteCannotReplaceTheCommittedSelectionAfterTheWriteCompletes() throws {
        var machine = try ready(gap: 15, revision: 7)
        let earlyOpt = machine.beginRead(current: scope)
        let early = try #require(earlyOpt)
        let dispatchOpt = machine.begin(30, current: scope)
        let dispatch = try #require(dispatchOpt)
        let hoisted37 = try (machine.applyRead(try read(gap: 15, revision: 7), token: early, current: scope) == .ignored)
        #expect(hoisted37)
        let hoisted38 = try (machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: scope) == .saved)
        #expect(hoisted38)
        let hoisted39 = try (machine.applyRead(try read(gap: 15, revision: 7), token: early, current: scope) == .ignored)
        #expect(hoisted39)
        let hoisted40 = (machine.readFailed(token: early, current: scope) == .ignored)
        #expect(hoisted40)
        #expect(machine.selection == 30 && machine.confirmed == GapSnapshot(gapMinutes: 30, revision: 8) && machine.phase == .ready)
    }

    @Test func aReadFromBeforeACloseAndReopenOfTheSameScopeIsNeverAcceptedAndTokensAreNeverReused() throws {
        var machine = AvailabilityGapMachine()
        machine.open(scope: scope)
        let firstOpt = machine.beginRead(current: scope)
        let first = try #require(firstOpt)
        machine.open(scope: scope)
        let secondOpt = machine.beginRead(current: scope)
        let second = try #require(secondOpt)
        #expect(second > first)
        let hoisted41 = try (machine.applyRead(try read(gap: 0, revision: 3), token: first, current: scope) == .ignored && machine.selection == nil && machine.phase == .loading)
        #expect(hoisted41)
        machine.open(scope: nil)
        machine.open(scope: scope)
        let hoisted42 = try (machine.applyRead(try read(gap: 0, revision: 3), token: second, current: scope) == .ignored)
        #expect(hoisted42)
        let thirdOpt = machine.beginRead(current: scope)
        let third = try #require(thirdOpt)
        #expect(third > second)
        let hoisted43 = try (machine.applyRead(try read(gap: 15, revision: 9), token: third, current: scope) == .applied && machine.selection == 15)
        #expect(hoisted43)
        let hoisted44 = try (machine.applyRead(try read(gap: 0, revision: 3), token: third, current: scope) == .ignored)
        #expect(hoisted44, "a token is consumed once")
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
            let dispatchOpt = machine.begin(30, current: scope)
            let dispatch = try #require(dispatchOpt)
            let hoisted45 = (machine.finish(id: dispatch.id, outcome: outcome, current: scope) == .needsReread)
            #expect(hoisted45, "\(label)")
            #expect(machine.phase == .needsReread && machine.selection == nil && machine.confirmed == nil && machine.message == nil && machine.rereadToken == 1, "\(label)")
            #expect(GapSnapshot.choices.allSatisfy { !machine.canChoose($0, current: scope) }, "\(label)")
        }
        var forward = try ready(gap: 15, revision: 7)
        let aOpt = forward.begin(30, current: scope)
        let a = try #require(aOpt)
        let hoisted46 = try (forward.finish(id: a.id, outcome: .success(try result(gap: 30, revision: 8)), current: scope) == .saved)
        #expect(hoisted46)
        var unchangedSame = try ready(gap: 15, revision: 7)
        let bOpt = unchangedSame.begin(30, current: scope)
        let b = try #require(bOpt)
        let hoisted47 = try (unchangedSame.finish(id: b.id, outcome: .success(try result(gap: 15, revision: 7, unchanged: true)), current: scope) == .applied)
        #expect(hoisted47)
        var newer = try ready(gap: 15, revision: 7)
        let cOpt = newer.begin(30, current: scope)
        let c = try #require(cOpt)
        let hoisted48 = try (newer.finish(id: c.id, outcome: .stale(try #require(GapSnapshot(gapMinutes: 0, revision: 8)), "m"), current: scope) == .appliedStale)
        #expect(hoisted48)
    }

    @Test func aReadThatRegressesTheKnownRevisionIsRejectedEvenDuringReconciliationAndStaysLocked() throws {
        var machine = try ready(gap: 15, revision: 7)
        let dispatchOpt = machine.begin(30, current: scope)
        let dispatch = try #require(dispatchOpt)
        let hoisted49 = (machine.finish(id: dispatch.id, outcome: .failed, current: scope) == .needsReread)
        #expect(hoisted49)
        let lowerOpt = machine.beginRead(current: scope)
        let lower = try #require(lowerOpt)
        let hoisted50 = try (machine.applyRead(try read(gap: 0, revision: 6), token: lower, current: scope) == .needsReread)
        #expect(hoisted50)
        #expect(machine.phase == .needsReread && machine.selection == nil && GapSnapshot.choices.allSatisfy { !machine.canChoose($0, current: scope) })
        let sameOpt = machine.beginRead(current: scope)
        let same = try #require(sameOpt)
        let hoisted51 = try (machine.applyRead(try read(gap: 15, revision: 7), token: same, current: scope) == .applied && machine.selection == 15)
        #expect(hoisted51)
        var steady = try ready(gap: 15, revision: 9)
        let refreshOpt = steady.beginRead(current: scope)
        let refresh = try #require(refreshOpt)
        let hoisted52 = try (steady.applyRead(try read(gap: 0, revision: 8), token: refresh, current: scope) == .needsReread && steady.phase == .needsReread && steady.selection == nil)
        #expect(hoisted52)
        let forwardOpt = steady.beginRead(current: scope)
        let forward = try #require(forwardOpt)
        let hoisted53 = try (steady.applyRead(try read(gap: 30, revision: 12), token: forward, current: scope) == .applied && steady.selection == 30)
        #expect(hoisted53)
        steady.open(scope: scope)
        let freshOpt = steady.beginRead(current: scope)
        let fresh = try #require(freshOpt)
        let hoisted54 = try (steady.applyRead(try read(gap: 0, revision: 1), token: fresh, current: scope) == .applied)
        #expect(hoisted54, "a new opening starts with no floor")
    }

    @Test func theWindowIsPartOfTheOpeningScopeSoAnotherDayNeverSharesStateWithThisOne() throws {
        let today = "usr_alex:1#2026-12-04"
        let tomorrow = "usr_alex:1#2026-12-05"
        var machine = try ready(gap: 15, revision: 7, scope: today)
        let dispatchOpt = machine.begin(30, current: today)
        let dispatch = try #require(dispatchOpt)
        #expect(dispatch.scope == today && !machine.mayDispatch(dispatch, current: tomorrow))
        let hoisted55 = try (machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: tomorrow) == .dropped && machine.phase == .closed)
        #expect(hoisted55)
    }

    @Test func aFailedReadWhileReadyKeepsTheSteadyStateButConsumesItsToken() throws {
        var machine = try ready(gap: 15, revision: 7)
        let failedOpt = machine.beginRead(current: scope)
        let failed = try #require(failedOpt)
        let hoisted56 = (machine.readFailed(token: failed, current: scope) == .keptCurrent && machine.phase == .ready && machine.selection == 15)
        #expect(hoisted56)
        let hoisted57 = try (machine.applyRead(try read(gap: 0, revision: 9), token: failed, current: scope) == .ignored)
        #expect(hoisted57, "a failed read's token is consumed")
        let hoisted58 = (machine.readFailed(token: failed, current: scope) == .ignored && machine.selection == 15 && machine.confirmed?.revision == 7)
        #expect(hoisted58)
        let nextOpt = machine.beginRead(current: scope)
        let next = try #require(nextOpt)
        let hoisted59 = try (next > failed && machine.applyRead(try read(gap: 30, revision: 8), token: next, current: scope) == .applied && machine.selection == 30)
        #expect(hoisted59)
    }

    @Test func theLiveKeyUsesTheCurrentProviderLocalDayAndTheOpeningWindowMustMatchIt() throws {
        let opening = "usr_alex:1#2026-12-04"
        var machine = try ready(gap: 15, revision: 7, scope: opening)
        let dispatchOpt = machine.begin(30, current: opening)
        let dispatch = try #require(dispatchOpt)
        #expect(machine.mayDispatch(dispatch, current: opening))
        let rolled = "usr_alex:1#2026-12-05"
        #expect(!machine.mayDispatch(dispatch, current: rolled) && !machine.mayDispatch(dispatch, current: nil))
        let hoisted60 = try (machine.finish(id: dispatch.id, outcome: .success(try result(gap: 30, revision: 8)), current: rolled) == .dropped && machine.phase == .closed && machine.selection == nil)
        #expect(hoisted60)
        var steady = try ready(gap: 15, revision: 7, scope: opening)
        let tokenOpt = steady.beginRead(current: opening)
        let token = try #require(tokenOpt)
        let hoisted61 = try (steady.applyRead(try read(gap: 0, revision: 9), token: token, current: rolled) == .dropped && steady.selection == 15)
        #expect(hoisted61)
        let hoisted62 = (!steady.canChoose(30, current: rolled) && steady.begin(30, current: rolled) == nil)
        #expect(hoisted62)
    }

    @Test func onlyACurrentReadFailureHasUserVisibleEffectsAndSupersededOrInvalidatedTokensAreSilent() throws {
        var current = try ready(gap: 15, revision: 7)
        let liveOpt = current.beginRead(current: scope)
        let live = try #require(liveOpt)
        let hoisted63 = (current.readFailed(token: live, current: scope) == .keptCurrent)
        #expect(hoisted63)
        var superseded = try ready(gap: 15, revision: 7)
        let oldOpt = superseded.beginRead(current: scope)
        let old = try #require(oldOpt)
        let newerOpt = superseded.beginRead(current: scope)
        let newer = try #require(newerOpt)
        let hoisted64 = (superseded.readFailed(token: old, current: scope) == .ignored && superseded.phase == .ready && superseded.selection == 15)
        #expect(hoisted64)
        let hoisted65 = (superseded.readFailed(token: newer, current: scope) == .keptCurrent)
        #expect(hoisted65)
        var beforeWrite = try ready(gap: 15, revision: 7)
        let earlyOpt = beforeWrite.beginRead(current: scope)
        let early = try #require(earlyOpt)
        let beforeWriteOpt = beforeWrite.begin(30, current: scope)
        _ = try #require(beforeWriteOpt)
        let hoisted66 = (beforeWrite.readFailed(token: early, current: scope) == .ignored)
        #expect(hoisted66)
        var reopened = AvailabilityGapMachine()
        reopened.open(scope: scope)
        let firstOpt = reopened.beginRead(current: scope)
        let first = try #require(firstOpt)
        reopened.open(scope: scope)
        let hoisted67 = (reopened.readFailed(token: first, current: scope) == .ignored && reopened.phase == .loading)
        #expect(hoisted67)
        var otherViewer = try ready(gap: 15, revision: 7)
        let tokenOpt = otherViewer.beginRead(current: scope)
        let token = try #require(tokenOpt)
        let hoisted68 = (otherViewer.readFailed(token: token, current: "usr_other:1") == .dropped)
        #expect(hoisted68)
        var loading = AvailabilityGapMachine()
        loading.open(scope: scope)
        let tOpt = loading.beginRead(current: scope)
        let t = try #require(tOpt)
        let hoisted69 = (loading.readFailed(token: t, current: scope) == .needsReread)
        #expect(hoisted69)
        let hoisted70 = (loading.readFailed(token: t, current: scope) == .ignored)
        #expect(hoisted70, "a consumed token never produces a second effect")
    }

    @Test func rereadIsOnlyAllowedWhenReadyOrLocked() throws {
        var machine = AvailabilityGapMachine()
        machine.open(scope: scope)
        let hoisted71 = (!machine.requestReread(current: scope))
        #expect(hoisted71)
        let tokenOpt = machine.beginRead(current: scope)
        let token = try #require(tokenOpt)
        _ = machine.applyRead(try read(gap: 15, revision: 7), token: token, current: scope)
        let hoisted72 = (machine.requestReread(current: scope) && !machine.requestReread(current: "usr_other:1"))
        #expect(hoisted72)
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
        let hoisted73 = try (screen.contains("try await session.api.run(.listAvailability, AvailabilityInput(from: date, to: date, role: nil))"))
        #expect(hoisted73)
        let hoisted74 = try (screen.contains("try await session.api.run(.setLessonGap, AvailabilitySetGapInput(gapMinutes: dispatch.gapMinutes, revision: dispatch.revision, range: AvailabilityRange(from: date, to: date)))"))
        #expect(hoisted74)
        for forbidden in ["hoursSet", "hoursGet", "hours.set", "availabilityAdd", "availabilityEdit", "availabilityRemove", "availabilityBlock", "providerUpdate"] { #expect(!screen.contains(forbidden), "\(forbidden)") }
        let hoisted75 = (screen.contains("guard let dispatch = machine.begin(choice, current: live()) else { return }") && screen.contains("machine.finish(id: dispatch.id, outcome: AvailabilityGapMachine.classify(result), current: live())"))
        #expect(hoisted75)
        #expect(screen.contains("if effect == .saved { toasts.success(\"Saved\") }") && screen.components(separatedBy: "toasts.success(").count - 1 == 1)
        #expect(screen.contains("ForEach(Array(GapSnapshot.choices.enumerated()), id: \\.element)") && screen.contains("Text(\"\\(choice) min\")") && screen.contains(".frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)"))
        #expect(screen.contains(".background(EP.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))") && screen.contains(".overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))"), "frame 10 groups the gap choices in a boxed card")
        #expect(screen.contains(".accessibilityAddTraits(machine.selection == choice ? .isSelected : [])") && screen.contains(".disabled(machine.phase != .ready || machine.busy)"))
        let hoisted76 = (screen.contains(".onChange(of: live()) { _, now in if now != window { machine.open(scope: nil) } }") && screen.contains(".onDisappear { machine.open(scope: nil) }"))
        #expect(hoisted76)
        #expect(screen.contains("guard machine.scope != window, live() == window else { return }"))
        let hoisted77 = (screen.contains("let effect = machine.readFailed(token: token, current: live())\n            guard effect == .needsReread || effect == .keptCurrent else { return }\n            session.handle(error)\n            toasts.error(error)"))
        #expect(hoisted77)
        let live = screen.components(separatedBy: "    private func live() -> String? {")[1].components(separatedBy: "\n    }\n")[0]
        #expect(live.contains("guard session.account?.isProvider == true, let current = navigator.coachNav?.today else { return nil }") && live.contains("return checkoutScope(session).map { \"\\($0)#\\(current)\" }"))
        #expect(!live.contains("\\(date)") && !live.contains("date") && screen.contains("@Environment(Navigator.self) private var navigator\n    @Environment(Toasts.self) private var toasts"))
        #expect(screen.contains("private var window: String { \"\\(scope)#\\(date)\" }"), "the pinned opening window still uses the captured date")
        #expect(screen.contains("private var window: String { \"\\(scope)#\\(date)\" }\n\n    private func live() -> String? {\n        guard session.account?.isProvider == true, let current = navigator.coachNav?.today else { return nil }\n        return checkoutScope(session).map { \"\\($0)#\\(current)\" }\n    }"))
        let write = screen.components(separatedBy: "    private func write(_ dispatch: AvailabilityGapMachine.Dispatch) async {")[1].components(separatedBy: "\n    }\n")[0]
        let gate = write.range(of: "guard machine.mayDispatch(dispatch, current: live()) else {\n            machine.abandon(dispatch)\n            return\n        }")
        let call = write.range(of: "try await session.api.run(.setLessonGap")
        #expect(gate != nil && call != nil && gate!.lowerBound < call!.lowerBound, "the gate runs immediately before the API call")
        let hoisted78 = (write.contains("machine.finish(id: dispatch.id, outcome: AvailabilityGapMachine.classify(result), current: live())"))
        #expect(hoisted78)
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
