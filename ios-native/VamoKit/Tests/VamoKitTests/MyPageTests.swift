import Foundation
import Testing
@testable import VamoKit

struct MyPageTests {
    private func row(_ key: String) -> [String: Any] {
        ["key": key, "title": key]
    }

    private func page(_ settingsRows: [String]?) throws -> MePage {
        var groups: [[String: Any]] = []
        if let settingsRows {
            groups.append(["key": "settings", "title": "Settings", "rows": settingsRows.map { row($0) }])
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

    @Test func startCoachingNeedsAConfirmedAdultNonProviderWithNoManagedChildren() throws {
        let none = try page(["addChild"])
        let parent = try page(["notifications"])
        #expect(MyPage.startCoachingEligible(isProvider: false, adultConfirmed: true, page: none))
        #expect(!MyPage.startCoachingEligible(isProvider: false, adultConfirmed: true, page: parent))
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

    @Test func aFailedOrChildBearingReadIsNeverAccepted() throws {
        let started = key()
        #expect(!StartCoachingGate.accepts(started: started, current: started, page: nil))
        #expect(!StartCoachingGate.accepts(started: started, current: started, page: try page(["notifications"])))
        #expect(!StartCoachingGate.accepts(started: started, current: started, page: try page(nil)))
    }
}

