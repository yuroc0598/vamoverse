import Foundation
import Testing
@testable import VamoKit

struct InviteKidPickerTests {
    private static func kids() -> [PeerChild] {
        [PeerChild(id: "k_noah", name: "Noah Kim"), PeerChild(id: "k_leo", name: "Leo Kim")]
    }

    @Test func emptyQueryShowsEveryKidInOrder() {
        #expect(InviteKidPickerFilter.visibleKids(Self.kids(), query: "").map { $0.id } == ["k_noah", "k_leo"])
    }

    @Test func queryMatchesNameCaseInsensitivelyAndTrims() {
        #expect(InviteKidPickerFilter.visibleKids(Self.kids(), query: "noah").map { $0.id } == ["k_noah"])
        #expect(InviteKidPickerFilter.visibleKids(Self.kids(), query: "  LEO ").map { $0.id } == ["k_leo"])
        #expect(InviteKidPickerFilter.visibleKids(Self.kids(), query: "kim").count == 2)
        #expect(InviteKidPickerFilter.visibleKids(Self.kids(), query: "zoe").isEmpty)
    }

    @Test func lockedCopyIsExact() {
        #expect(InviteKidPickerCopy.sheetTitle == "Invite to a session · Who is it for?")
        #expect(InviteKidPickerCopy.searchPlaceholder == "Search name or phone")
        #expect(InviteKidPickerCopy.helper == "You can pick more than one.")
        #expect(InviteKidPickerCopy.done == "Continue")
    }

    @Test func groupTitleNamesPickedKids() {
        #expect(InviteKidPickerCopy.groupTitle(names: []) == "Invite to a session · Who is it for?")
        #expect(InviteKidPickerCopy.groupTitle(names: ["Noah"]) == "Invite Noah to a session")
        #expect(InviteKidPickerCopy.groupTitle(names: ["Noah", "Leo"]) == "Invite Noah and Leo to a session")
        #expect(InviteKidPickerCopy.groupTitle(names: ["A", "B", "C"]) == "Invite A, B and C to a session")
    }

    @Test func orderedIdsFollowKidsOrderAndHelperDoneRules() {
        #expect(InviteKidPickerSelection.orderedIds(kids: Self.kids(), selection: ["k_leo", "k_noah"]) == ["k_noah", "k_leo"])
        #expect(InviteKidPickerSelection.orderedIds(kids: Self.kids(), selection: ["k_noah"]) == ["k_noah"])
        #expect(InviteKidPickerSelection.orderedIds(kids: Self.kids(), selection: []) == [])
        #expect(InviteKidPickerSelection.showHelper(pickedCount: 0))
        #expect(!InviteKidPickerSelection.showHelper(pickedCount: 1))
        #expect(!InviteKidPickerSelection.showDone(pickedCount: 0))
        #expect(InviteKidPickerSelection.showDone(pickedCount: 2))
    }
}
