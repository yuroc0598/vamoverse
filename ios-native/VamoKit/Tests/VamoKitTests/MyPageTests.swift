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
}
