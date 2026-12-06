import Foundation
import Testing
@testable import VamoKit

struct MyPageTests {
    private func row(_ key: String) -> [String: Any] {
        ["key": key, "title": key]
    }

    private func page(_ settingsRows: [String]?, family: Bool = false) throws -> MePage {
        var groups: [[String: Any]] = []
        if let settingsRows {
            groups.append(["key": "settings", "title": "Settings", "rows": settingsRows.map { row($0) }])
        }
        if family {
            groups.append(["key": "family", "title": "Family", "rows": [row("family")]])
        }
        let body: [String: Any] = ["groups": groups]
        return try VamoJSON.decoder().decode(MePage.self, from: JSONSerialization.data(withJSONObject: body))
    }

    @Test func aFreshReadWithTheFirstChildRowIsTheOnlyZeroChildSignal() throws {
        #expect(MyPage.hasNoManagedChildren(try page(["addChild", "notifications"])))
        #expect(!MyPage.hasNoManagedChildren(try page(["notifications"])))
        #expect(!MyPage.hasNoManagedChildren(try page(nil)))
        #expect(!MyPage.hasNoManagedChildren(nil))
    }

    @Test func startCoachingNeedsAConfirmedAdultNonProviderWithAFreshReadWhateverTheirRoleOrChildren() throws {
        let none = try page(["addChild"])
        let parent = try page(["notifications"], family: true)
        let neither = try page(["notifications"])
        let both = try page(["addChild"], family: true)
        for read in [none, parent, neither, both] {
            #expect(MyPage.startCoachingEligible(isProvider: false, adultConfirmed: true, page: read))
        }
        #expect(!MyPage.startCoachingEligible(isProvider: true, adultConfirmed: true, page: parent))
        #expect(!MyPage.startCoachingEligible(isProvider: false, adultConfirmed: false, page: parent))
        #expect(!MyPage.startCoachingEligible(isProvider: true, adultConfirmed: true, page: none))
        #expect(!MyPage.startCoachingEligible(isProvider: false, adultConfirmed: false, page: none))
        #expect(!MyPage.startCoachingEligible(isProvider: false, adultConfirmed: true, page: nil))
    }

    @Test func theRatingShowsOnlyWhenRealNeverForThePromptABlankOrAMissingValue() {
        #expect(MyPage.ownRating("NTRP 3.5") == "NTRP 3.5")
        #expect(MyPage.ownRating(MyPage.addRatingPrompt) == nil)
        #expect(MyPage.ownRating("  ") == nil)
        #expect(MyPage.ownRating(nil) == nil)
    }

    private func key(generation: Int = 3, confirmed: Int = 3, onboarded: Bool = true, next: String? = nil, choosingPassword: Bool = false,
                     adult: Bool = true, provider: Bool = false, visit: Int = 1, version: Int = 7, user: String? = "usr_1") -> StartCoachingKey? {
        StartCoachingGate.key(userId: user, generation: generation, confirmedGeneration: confirmed, onboarded: onboarded, next: next,
                              choosingPassword: choosingPassword, adultConfirmed: adult, isProvider: provider, visit: visit, dataVersion: version)
    }

    @Test func onlyAConfirmedOnboardedAdultNonProviderSessionHasAKey() {
        #expect(key() != nil)
        #expect(key(confirmed: 2) == nil)
        #expect(key(user: nil) == nil)
        #expect(key(onboarded: false) == nil)
        #expect(key(next: "level") == nil)
        #expect(key(choosingPassword: true) == nil)
        #expect(key(adult: false) == nil)
        #expect(key(provider: true) == nil)
    }

    @Test func aChangeOfViewerGenerationVisitOrDataVersionMakesANewKey() {
        let base = key()
        #expect(key(generation: 4, confirmed: 4) != base)
        #expect(key(visit: 2) != base)
        #expect(key(version: 8) != base)
        #expect(key(user: "usr_2") != base)
        #expect(key() == base)
    }

    @Test func aFreshZeroChildSuccessIsAcceptedOnlyForTheKeyItStartedWith() throws {
        let started = key()
        let none = try page(["addChild"])
        #expect(StartCoachingGate.accepts(started: started, current: key(), page: none))
        #expect(!StartCoachingGate.accepts(started: started, current: key(version: 8), page: none))
        #expect(!StartCoachingGate.accepts(started: started, current: key(visit: 2), page: none))
    }

    @Test func aLateSuccessAfterAProviderAdultUnconfirmedOrReplacedViewerChangeIsRefused() throws {
        let started = key()
        let none = try page(["addChild"])
        #expect(!StartCoachingGate.accepts(started: started, current: key(provider: true), page: none))
        #expect(!StartCoachingGate.accepts(started: started, current: key(adult: false), page: none))
        #expect(!StartCoachingGate.accepts(started: started, current: key(confirmed: 2), page: none))
        #expect(!StartCoachingGate.accepts(started: started, current: key(generation: 4, confirmed: 4, user: "usr_2"), page: none))
        #expect(!StartCoachingGate.accepts(started: started, current: nil, page: none))
        #expect(!StartCoachingGate.accepts(started: nil, current: nil, page: none))
    }

    @Test func aFailedReadIsNeverAcceptedButAnyFreshReadIsAcceptedForItsOwnKeyWhateverTheRole() throws {
        let started = key()
        #expect(!StartCoachingGate.accepts(started: started, current: started, page: nil))
        #expect(StartCoachingGate.accepts(started: started, current: started, page: try page(["notifications"], family: true)))
        #expect(StartCoachingGate.accepts(started: started, current: started, page: try page(["notifications"])))
        #expect(StartCoachingGate.accepts(started: started, current: started, page: try page(nil)))
    }

    @Test func aParentIsRefusedForAProviderUnconfirmedStaleOrReplacedViewerExactlyLikeAPlayer() throws {
        let started = key()
        let parent = try page(["notifications"], family: true)
        #expect(StartCoachingGate.accepts(started: started, current: key(), page: parent))
        #expect(!StartCoachingGate.accepts(started: started, current: key(provider: true), page: parent))
        #expect(!StartCoachingGate.accepts(started: started, current: key(adult: false), page: parent))
        #expect(!StartCoachingGate.accepts(started: started, current: key(version: 8), page: parent))
        #expect(!StartCoachingGate.accepts(started: started, current: key(visit: 2), page: parent))
        #expect(!StartCoachingGate.accepts(started: started, current: key(confirmed: 2), page: parent))
        #expect(!StartCoachingGate.accepts(started: started, current: key(generation: 4, confirmed: 4, user: "usr_2"), page: parent))
        #expect(key(adult: false) == nil && key(provider: true) == nil && key(onboarded: false) == nil && key(next: "level") == nil)
    }

    @Test func theRoleIsPlayerOnTheFirstChildRowParentOnTheFamilyGroupAndOmittedOtherwise() throws {
        #expect(MyPage.role(try page(["addChild"])) == .player)
        #expect(MyPage.role(try page(["notifications"], family: true)) == .parent)
        #expect(MyPage.role(try page(["notifications"])) == nil)
        #expect(MyPage.role(try page(["addChild"], family: true)) == nil)
        #expect(MyPage.role(try page(nil)) == nil)
        #expect(MyPage.role(nil) == nil)
        #expect(MyPageRole.player.rawValue == "Player" && MyPageRole.parent.rawValue == "Parent")
    }

    @Test func contradictoryStateShowsNoRoleLabelButTheRoleLabelNoLongerDecidesStartCoaching() throws {
        let started = key()
        let both = try page(["addChild"], family: true)
        let verdict = try #require(StartCoachingGate.verdict(started: started, current: key(), page: both))
        #expect(verdict.role == nil && verdict.startCoaching)
        #expect(StartCoachingGate.accepts(started: started, current: key(), page: both))
        #expect(MyPage.startCoachingEligible(isProvider: false, adultConfirmed: true, page: both))
        let neither = try page(["notifications"])
        let roleless = try #require(StartCoachingGate.verdict(started: started, current: key(), page: neither))
        #expect(roleless.role == nil && roleless.startCoaching)
    }

    @Test func theVerdictCarriesTheRoleAndTheGateOnlyForTheKeyItStartedWith() throws {
        let started = key()
        let verdict = try #require(StartCoachingGate.verdict(started: started, current: key(), page: try page(["addChild"])))
        #expect(verdict.role == .player && verdict.startCoaching && verdict.key == started)
        let parent = try #require(StartCoachingGate.verdict(started: started, current: key(), page: try page(["notifications"], family: true)))
        #expect(parent.role == .parent && parent.startCoaching && parent.key == started)
        #expect(StartCoachingGate.verdict(started: started, current: key(version: 8), page: try page(["addChild"])) == nil)
        #expect(StartCoachingGate.verdict(started: started, current: key(), page: nil) == nil)
        #expect(StartCoachingGate.verdict(started: nil, current: nil, page: try page(["addChild"])) == nil)
    }
}
