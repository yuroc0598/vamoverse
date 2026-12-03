import Foundation
import Testing
@testable import VamoKit

struct ViewerScopedTests {
    @Test func aFailedRefreshKeepsTheOpenSnapshotVisible() {
        var held = ViewerScoped(viewer: "usr_1", value: 1)
        held.apply(nil, current: "usr_1")
        #expect(held.visible(for: "usr_1") == 1)
    }

    @Test func aSuccessfulRefreshReplacesIt() {
        var held = ViewerScoped(viewer: "usr_1", value: 1)
        held.apply(2, current: "usr_1")
        #expect(held.visible(for: "usr_1") == 2)
    }

    @Test func aRefreshThatLandsAfterTheViewerChangedIsDropped() {
        var held = ViewerScoped(viewer: "usr_1", value: 1)
        held.apply(2, current: "usr_2")
        held.apply(3, current: nil)
        #expect(held.value == 1)
    }

    @Test func theSnapshotIsNeverShownToAnotherViewerOrASignedOutSession() {
        let held = ViewerScoped(viewer: "usr_1", value: 1)
        #expect(held.visible(for: "usr_2") == nil)
        #expect(held.visible(for: nil) == nil)
    }
}
