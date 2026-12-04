import Foundation
import Testing
@testable import VamoKit

struct TodoReadGateTests {
    private let maya1 = TodoReadScope(userId: "usr_maya", generation: 1)
    private let maya2 = TodoReadScope(userId: "usr_maya", generation: 2)
    private let dave3 = TodoReadScope(userId: "usr_dave", generation: 3)
    private let out4 = TodoReadScope(userId: nil, generation: 4)

    @Test func aReadForTheCurrentScopeIsAppliedAndStartsNoFollowUp() {
        var gate = TodoReadGate<String>()
        let started = gate.begin(current: maya1)
        let again = started.map { gate.finish($0, result: "maya list", current: maya1) }
        #expect(started?.scope == maya1)
        #expect(again == false)
        #expect(gate.value == "maya list")
    }

    @Test func overlappingRequestsCoalesceIntoExactlyOneFollowUpLoad() {
        var gate = TodoReadGate<String>()
        let first = gate.begin(current: maya1)
        let second = gate.begin(current: maya1)
        let third = gate.begin(current: maya1)
        let again = first.map { gate.finish($0, result: "one", current: maya1) }
        let follow = gate.begin(current: maya1)
        let followAgain = follow.map { gate.finish($0, result: "two", current: maya1) }
        let afterwards = gate.begin(current: maya1)
        #expect(first?.scope == maya1)
        #expect(second == nil && third == nil)
        #expect(again == true)
        #expect(follow?.scope == maya1)
        #expect(followAgain == false)
        #expect(gate.value == "two")
        #expect(afterwards?.scope == maya1)
    }

    @Test func aLateResultOfAPreviousAccountIsDiscardedAndNeverRepopulatesTheLiveHost() {
        var gate = TodoReadGate<String>()
        let started = gate.begin(current: maya1)
        gate.scopeChanged(current: dave3)
        let again = started.map { gate.finish($0, result: "maya's private list", current: dave3) }
        #expect(gate.value == nil)
        #expect(again == true)
        let reload = gate.begin(current: dave3)
        let reloadAgain = reload.map { gate.finish($0, result: "dave list", current: dave3) }
        #expect(reload?.scope == dave3)
        #expect(reloadAgain == false)
        #expect(gate.value == "dave list")
    }

    @Test func aLateResultFromBeforeAReauthenticationOfTheSameAccountIsDiscarded() {
        var gate = TodoReadGate<String>()
        let started = gate.begin(current: maya1)
        gate.scopeChanged(current: maya2)
        let again = started.map { gate.finish($0, result: "old session list", current: maya2) }
        #expect(gate.value == nil)
        #expect(again == true)
        let reload = gate.begin(current: maya2)
        let reloadAgain = reload.map { gate.finish($0, result: "new session list", current: maya2) }
        #expect(reloadAgain == false)
        #expect(gate.value == "new session list")
    }

    @Test func aScopeChangeClearsTheStaleRowsAtOnceAndASignOutClearsAndStartsNothing() {
        var gate = TodoReadGate<String>()
        if let started = gate.begin(current: maya1) { _ = gate.finish(started, result: "maya list", current: maya1) }
        #expect(gate.value == "maya list")
        gate.scopeChanged(current: maya2)
        #expect(gate.value == nil)
        let signedOut = gate.begin(current: out4)
        #expect(signedOut == nil)
        #expect(gate.value == nil)
    }

    @Test func aReadInFlightWhenTheUserSignsOutIsDiscardedWithoutAFollowUp() {
        var gate = TodoReadGate<String>()
        let started = gate.begin(current: maya1)
        gate.scopeChanged(current: out4)
        let again = started.map { gate.finish($0, result: "late", current: out4) }
        #expect(again == false)
        #expect(gate.value == nil)
        let next = gate.begin(current: out4)
        #expect(next == nil)
    }

    @Test func aFailedReadKeepsTheCurrentScopesListButNeverAnotherScopes() {
        var gate = TodoReadGate<String>()
        if let started = gate.begin(current: maya1) { _ = gate.finish(started, result: "maya list", current: maya1) }
        if let started = gate.begin(current: maya1) { _ = gate.finish(started, result: nil, current: maya1) }
        #expect(gate.value == "maya list")
        gate.scopeChanged(current: dave3)
        if let started = gate.begin(current: dave3) { _ = gate.finish(started, result: nil, current: dave3) }
        #expect(gate.value == nil)
    }

    @Test func anUnchangedScopeNeverClearsTheListAndAnEqualResultKeepsIt() {
        var gate = TodoReadGate<String>()
        if let started = gate.begin(current: maya1) { _ = gate.finish(started, result: "same", current: maya1) }
        gate.scopeChanged(current: maya1)
        #expect(gate.value == "same")
        if let started = gate.begin(current: maya1) { _ = gate.finish(started, result: "same", current: maya1) }
        #expect(gate.value == "same")
    }

    @Test func theFirstResponseOfAnOlderRequestIsAppliedOnlyUntilTheFollowUpReplacesItSoTheNewestWins() {
        var gate = TodoReadGate<String>()
        let first = gate.begin(current: maya1)
        _ = gate.begin(current: maya1)
        let again = first.map { gate.finish($0, result: "older", current: maya1) }
        let valueAfterTheFirst = gate.value
        let follow = gate.begin(current: maya1)
        let followAgain = follow.map { gate.finish($0, result: "newest", current: maya1) }
        #expect(again == true)
        #expect(valueAfterTheFirst == "older")
        #expect(followAgain == false)
        #expect(gate.value == "newest")
    }

    @Test func aRoundTripBackToTheSameScopeNeverResurrectsAResponseStartedBeforeTheDetour() {
        var gate = TodoReadGate<String>()
        let started = gate.begin(current: maya1)
        gate.scopeChanged(current: dave3)
        gate.scopeChanged(current: maya1)
        let again = started.map { gate.finish($0, result: "resurrected", current: maya1) }
        #expect(gate.value == nil)
        #expect(again == true)
        let fresh = gate.begin(current: maya1)
        let freshAgain = fresh.map { gate.finish($0, result: "fresh", current: maya1) }
        #expect(freshAgain == false)
        #expect(gate.value == "fresh")
    }

    @Test func aRoundTripThroughANewSignInGenerationAlsoDiscardsTheOlderResponse() {
        var gate = TodoReadGate<String>()
        let maya5 = TodoReadScope(userId: "usr_maya", generation: 5)
        let started = gate.begin(current: maya1)
        gate.scopeChanged(current: dave3)
        gate.scopeChanged(current: maya5)
        let again = started.map { gate.finish($0, result: "old maya", current: maya5) }
        #expect(gate.value == nil)
        #expect(again == true)
    }

    @Test func theValueIsReadableOnlyForTheScopeThatOwnsItSoARenderAfterASwitchNeverReusesCachedRows() {
        var gate = TodoReadGate<String>()
        if let ticket = gate.begin(current: maya1) { _ = gate.finish(ticket, result: "maya list", current: maya1) }
        let own = gate.value(for: maya1)
        let otherUser = gate.value(for: dave3)
        let newGeneration = gate.value(for: maya2)
        let signedOut = gate.value(for: out4)
        let raw = gate.value
        #expect(own == "maya list")
        #expect(otherUser == nil)
        #expect(newGeneration == nil)
        #expect(signedOut == nil)
        #expect(raw == "maya list")
    }

    @Test func aNeverLoadedGateAndAClearedGateHaveNoValueForAnyScope() {
        var gate = TodoReadGate<String>()
        let fresh = gate.value(for: maya1)
        if let ticket = gate.begin(current: maya1) { _ = gate.finish(ticket, result: "maya list", current: maya1) }
        gate.scopeChanged(current: dave3)
        let afterSwitch = gate.value(for: maya1)
        let forNewOwner = gate.value(for: dave3)
        #expect(fresh == nil)
        #expect(afterSwitch == nil)
        #expect(forNewOwner == nil)
    }
}

