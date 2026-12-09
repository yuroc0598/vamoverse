import Foundation
import Testing
@testable import VamoKit

struct FindBoundaryTests {
    private static let alex = ReadScope.confirmed(viewer: "usr_alex:1", generation: 1)
    private static let alexAgain = ReadScope.confirmed(viewer: "usr_alex:2", generation: 2)
    private static let dave = ReadScope.confirmed(viewer: "usr_dave:1", generation: 1)

    @Test func onlyAConfirmedViewerHasABoundaryKeyAndTheLocalStateResetsWhenItChangesOrEnds() {
        #expect(FindBoundary.key(Self.alex) == "usr_alex:1" && FindBoundary.key(.unconfirmed(generation: 1)) == nil && FindBoundary.key(.signedOut) == nil)
        #expect(!FindBoundary.resets(from: nil, to: nil) && !FindBoundary.resets(from: nil, to: "usr_alex:1") && !FindBoundary.resets(from: "usr_alex:1", to: "usr_alex:1"))
        #expect(FindBoundary.resets(from: "usr_alex:1", to: "usr_dave:1") && FindBoundary.resets(from: "usr_alex:1", to: "usr_alex:2") && FindBoundary.resets(from: "usr_alex:1", to: nil))
    }

    @Test func readsStartOnlyForTheConfirmedViewerOrAGuestNeverDuringUnconfirmedAuth() {
        #expect(FindBoundary.mayRead(Self.alex, signedIn: true) && FindBoundary.mayRead(.signedOut, signedIn: false))
        #expect(!FindBoundary.mayRead(.unconfirmed(generation: 3), signedIn: true) && !FindBoundary.mayRead(.unconfirmed(generation: 3), signedIn: false))
        #expect(!FindBoundary.mayRead(.signedOut, signedIn: true) && !FindBoundary.mayRead(Self.alex, signedIn: false))
    }

    private static func loaded(_ scope: ReadScope, value: Int = 7) -> FindLoad<Int> {
        var load = FindLoad<Int>()
        let ticket = load.begin(scope: scope)
        _ = load.accept(value, ticket: ticket, current: scope)
        return load
    }

    @Test func aLoadedResultIsVisibleOnlyUnderTheScopeItWasReadForAndNeverToAnotherViewer() {
        let load = Self.loaded(Self.alex)
        #expect(load.phase(for: Self.alex) == .loaded(7))
        for other in [Self.dave, Self.alexAgain, ReadScope.signedOut, ReadScope.unconfirmed(generation: 1)] { #expect(load.phase(for: other) == .loading, "\(other)") }
        let fresh = FindLoad<Int>()
        #expect(fresh.phase(for: Self.alex) == .loading && fresh.phase(for: .signedOut) == .loading)
    }

    @Test func aReadStartedBeforeConfirmationStaysVisibleOnceThatSameSessionConfirmsAndAFailureIsScopedToo() {
        var load = FindLoad<Int>()
        let ticket = load.begin(scope: .unconfirmed(generation: 4))
        _ = load.accept(5, ticket: ticket, current: .unconfirmed(generation: 4))
        #expect(load.phase(for: .confirmed(viewer: "usr_alex:4", generation: 4)) == .loaded(5) && load.phase(for: .confirmed(viewer: "usr_alex:5", generation: 5)) == .loading)
        var failed = FindLoad<Int>()
        let t = failed.begin(scope: Self.alex)
        _ = failed.fail("Something went wrong.", ticket: t, current: Self.alex)
        #expect(failed.phase(for: Self.alex) == .failed("Something went wrong.") && failed.phase(for: Self.dave) == .loading)
    }

    @Test func aResultFromAnOldViewerIsRefusedAndANewReadReplacesWhatWasVisible() {
        var load = Self.loaded(Self.alex)
        let late = load.begin(scope: Self.alex)
        let moved = load.begin(scope: Self.dave)
        #expect(!load.accept(9, ticket: late, current: Self.dave) && load.phase(for: Self.dave) == .loading && load.phase(for: Self.alex) == .loading)
        #expect(load.accept(11, ticket: moved, current: Self.dave) && load.phase(for: Self.dave) == .loaded(11) && load.phase(for: Self.alex) == .loading)
    }

    private static let viewer = FindViewer(children: [FindChild(id: "ply_noah", firstName: "Noah"), FindChild(id: "ply_leo", firstName: "Leo")])

    @Test func aStaleChildIsClearedWithItsLevelAndNeverFallsBackToAnotherChild() {
        var filters = FindFilters()
        filters.childId = "ply_gone"
        filters.anyLevel = true
        let cleared = filters.reconciled(Self.viewer)
        #expect(cleared.childId == nil && !cleared.anyLevel)
        #expect(cleared.input(query: "", viewer: Self.viewer).forPlayer == .browse && !cleared.matchesLevel(Self.viewer))
        #expect(cleared.activeChild(Self.viewer) == nil)
    }

    @Test func aStillAuthorizedChildAndItsLevelChoiceSurviveAndReconcilingIsIdempotent() {
        var filters = FindFilters()
        filters.toggleChild("ply_leo")
        filters.anyLevel = true
        filters.what = .group
        filters.setPrice(low: 0, high: 60)
        let kept = filters.reconciled(Self.viewer)
        #expect(kept == filters && kept.childId == "ply_leo" && kept.anyLevel && kept.reconciled(Self.viewer) == kept)
        #expect(kept.input(query: "", viewer: Self.viewer).forPlayer == .player("ply_leo"))
    }

    @Test func aViewerWithNoChildrenCannotKeepAChildAndAGuardianCannotKeepAHiddenAdultAudience() {
        var adult = FindFilters()
        adult.childId = "ply_noah"
        adult.anyLevel = true
        adult.audience = .kids
        let solo = FindViewer(children: [])
        let cleared = adult.reconciled(solo)
        #expect(cleared.childId == nil && !cleared.anyLevel && cleared.audience == .kids)
        var hidden = FindFilters()
        hidden.audience = .adults
        #expect(hidden.reconciled(Self.viewer).audience == nil && hidden.reconciled(solo).audience == .adults)
        #expect(FindFilters().reconciled(solo) == FindFilters() && FindFilters().reconciled(Self.viewer) == FindFilters())
    }

    @Test func playersDiscoveryStaysAdultOnlyAndUntouchedByTheBoundary() {
        let input = PlayersFilters().input(query: "al")
        #expect(input.adultOnly && input.query == "al")
        var filters = PlayersFilters()
        filters.role = .coach
        #expect(filters.input(query: "").adultOnly && filters.input(query: "").role == "coach")
    }

    @Test func aTaskMayDispatchOnlyWhileItsOwnScopeIsStillTheConfirmedCurrentOne() {
        let confirmed = Self.alex
        #expect(FindBoundary.mayDispatch(ticket: confirmed, current: confirmed, signedIn: true))
        #expect(!FindBoundary.mayDispatch(ticket: confirmed, current: Self.dave, signedIn: true) && !FindBoundary.mayDispatch(ticket: confirmed, current: Self.alexAgain, signedIn: true))
        #expect(!FindBoundary.mayDispatch(ticket: confirmed, current: .unconfirmed(generation: 1), signedIn: true) && !FindBoundary.mayDispatch(ticket: confirmed, current: .signedOut, signedIn: true))
        #expect(FindBoundary.mayDispatch(ticket: .unconfirmed(generation: 4), current: .confirmed(viewer: "usr_alex:4", generation: 4), signedIn: true))
        #expect(!FindBoundary.mayDispatch(ticket: .unconfirmed(generation: 4), current: .confirmed(viewer: "usr_alex:5", generation: 5), signedIn: true))
        #expect(!FindBoundary.mayDispatch(ticket: .unconfirmed(generation: 4), current: .unconfirmed(generation: 4), signedIn: true))
        #expect(FindBoundary.mayDispatch(ticket: .signedOut, current: .signedOut, signedIn: false) && !FindBoundary.mayDispatch(ticket: .signedOut, current: .signedOut, signedIn: true))
        #expect(!FindBoundary.mayDispatch(ticket: .signedOut, current: Self.alex, signedIn: true) && !FindBoundary.mayDispatch(ticket: Self.alex, current: Self.alex, signedIn: false))
    }
}
