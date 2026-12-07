import Foundation
import Testing
@testable import VamoKit

struct AdultGroupSettingsPhaseTests {
    private static func members(adminMe: Bool, adminOther: Bool = false) -> AdultGroupMembers {
        AdultGroupMembers(members: [
            AdultGroupMember(ref: "AAAAAAAAAAAAAAAAAAAAAA", admin: adminMe, me: true, label: "Me"),
            AdultGroupMember(ref: "BBBBBBBBBBBBBBBBBBBBBB", admin: adminOther, me: false, label: "Maya"),
        ])
    }

    @Test func anUnloadedRosterIsAVisibleLoadingRowSoTheLoadHasAHost() {
        let phase = AdultGroupSettingsPhase.of(loaded: nil, failed: false)
        #expect(phase == .loading && phase.showsRow, "the mount renders a row before the roster arrives")
    }

    @Test func aFailedLoadIsAVisibleRetryRow() {
        let phase = AdultGroupSettingsPhase.of(loaded: nil, failed: true)
        #expect(phase == .failed && phase.showsRow, "a failed read is shown with a retry")
    }

    @Test func aLoadedRosterWithTheViewerAsAdminShowsTheAdminSections() {
        let phase = AdultGroupSettingsPhase.of(loaded: Self.members(adminMe: true), failed: false)
        #expect(phase == .admin && phase.showsRow, "the admin sections")
    }

    @Test func aLoadedRosterWhereSomeoneElseIsAdminShowsNothingForTheViewer() {
        let phase = AdultGroupSettingsPhase.of(loaded: Self.members(adminMe: false, adminOther: true), failed: false)
        #expect(phase == .member && !phase.showsRow, "a member sees no admin rows")
    }

    @Test func aLoadedRosterWinsOverAStaleFailureFlag() {
        let phase = AdultGroupSettingsPhase.of(loaded: Self.members(adminMe: true), failed: true)
        #expect(phase == .admin, "a loaded roster is authoritative")
    }
}
