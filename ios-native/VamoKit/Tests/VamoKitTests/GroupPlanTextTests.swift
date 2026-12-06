import Foundation
import Testing
@testable import VamoKit

struct GroupPlanTextTests {
    @Test func aMissingOrBlankPlanShowsTheEmptyCopyAndNothingElse() {
        #expect(GroupPlanText.empty == "No plan yet")
        for plan in [nil, "", " ", "   ", "\n", " \n\t ", "\u{00A0}"] as [String?] {
            #expect(GroupPlanText.shown(plan) == "No plan yet", "\(String(describing: plan))")
        }
    }

    @Test func aRealPlanIsShownAsStoredWithOnlyTheOuterWhitespaceTrimmed() {
        #expect(GroupPlanText.shown("Serve, then footwork") == "Serve, then footwork")
        #expect(GroupPlanText.shown("  Serve and return \n") == "Serve and return")
        #expect(GroupPlanText.shown("Warm up\nServes\nPoints") == "Warm up\nServes\nPoints")
    }

    @Test func theEmptyCopyIsTheOnlyFallbackAndIsNeverAnotherFieldsText() {
        #expect(GroupPlanText.shown(nil) == GroupPlanText.empty)
        #expect(GroupPlanText.shown("Bring water.") == "Bring water.")
        #expect(GroupPlanText.shown("") != GroupDetailsCopy.noDescription)
    }

    @Test func theAnnouncementRowKeepsTheFrozenAvatarSizeAndAtLeastAFortyFourPointTarget() {
        #expect(AnnouncementRowLook.avatarSize == 36 && AnnouncementRowLook.avatarGap == 12)
        #expect(AnnouncementRowLook.minHeight >= 44)
        #expect(AnnouncementRowLook.avatarSize <= AnnouncementRowLook.minHeight)
    }

    @Test func theAvatarFollowsTheProjectedAuthorOnlyAndFallsBackToGeneratedInitials() {
        #expect(GroupFace.make(label: "Alex Rivera", photoUrl: "https://x.test/a.jpg", shownAs: "real") == .photo(name: "Alex Rivera", url: "https://x.test/a.jpg"))
        let fallbacks: [(String?, String)] = [(nil, "real"), ("", "real"), ("   ", "real"), ("https://x.test/a.jpg", "alias"), ("https://x.test/a.jpg", "deleted"), ("https://x.test/a.jpg", "")]
        for (photo, shown) in fallbacks {
            #expect(GroupFace.make(label: "Alex Rivera", photoUrl: photo, shownAs: shown) == .generated(name: "Alex Rivera"), "\(String(describing: photo)) \(shown)")
        }
        #expect(GroupFace.make(label: "  Alias  ", photoUrl: nil, shownAs: "alias") == .generated(name: "Alias"))
    }
}
