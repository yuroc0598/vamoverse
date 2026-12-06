import Foundation
import Testing
@testable import VamoKit

struct AdultGroupAdminFlowTests {
    private static func ref(_ letter: Character) -> String { String(repeating: letter, count: 22) }

    private static let me = AdultGroupMember(ref: ref("A"), admin: true, me: true, label: "Pat Admin")
    private static let sam = AdultGroupMember(ref: ref("B"), label: "Sam Member", username: "sam")
    private static let lee = AdultGroupMember(ref: ref("C"), label: "Lee Member")

    private static func state(admin: Bool = true, members: [AdultGroupMember]? = nil, posting: AdultGroupPosting = .everyone, canLeave: Bool = true, admissions: Bool? = nil, title: String = "Saturday crew") -> AdultGroupAdminState {
        let list = members ?? (admin ? [me, sam, lee] : [AdultGroupMember(ref: ref("A"), admin: true, label: "Pat Admin"), AdultGroupMember(ref: ref("M"), me: true, label: "Me Member"), sam])
        return AdultGroupAdminState(threadId: "thr_1", title: title, isAdmin: admin, members: list, posting: posting, canLeave: canLeave, admissionsAvailable: admissions)
    }

    private static func people(_ n: Int) -> [AdultGroupPerson] { (0..<n).map { AdultGroupPerson(userId: "u\($0)", name: "P\($0)") } }

    @Test func onlyTheAdminSeesAdminActionsAndEveryoneWhoMayLeaveSeesLeave() {
        let admin = Self.state()
        #expect(admin.canRename && admin.canSetPosting && admin.canAdd && admin.showsLeave && admin.canRemove(Self.sam))
        let member = Self.state(admin: false)
        #expect(!member.canRename && !member.canSetPosting && !member.canAdd && member.showsLeave)
        #expect(!member.canRemove(Self.sam))
        let stuck = Self.state(canLeave: false)
        #expect(!stuck.showsLeave)
        var flow = AdultGroupAdminFlow()
        let attempt = flow.beginRename("New name", state: member)
        #expect(attempt == nil && flow.banner == nil && !flow.isBusy)
    }

    @Test func theAdmissionsSwitchOnlyHidesAddAndNeverRenameRemovePostingOrLeave() {
        let off = Self.state(admissions: false)
        #expect(!off.canAdd && off.canRename && off.canSetPosting && off.canRemove(Self.sam) && off.showsLeave)
        var flow = AdultGroupAdminFlow()
        let add = flow.beginAdd(["u1"], state: off)
        #expect(add == nil && !flow.isBusy)
        let rename = flow.beginRename("Other name", state: off)
        #expect(rename?.action == .rename("Other name"))
        let full = Self.state(members: (0..<AdultGroupLimits.membersMax).map { i in AdultGroupMember(ref: String(format: "%022d", i), admin: i == 0, me: i == 0, label: "M\(i)") })
        #expect(!full.canAdd && full.canRename && full.admissionsSlots == 0)
    }

    @Test func renameTrimsRefusesEmptyOrLongNamesAndSkipsAnUnchangedName() {
        var flow = AdultGroupAdminFlow()
        let state = Self.state()
        let empty = flow.beginRename("   ", state: state)
        #expect(empty == nil && flow.banner == .error("Enter a group name."))
        let long = flow.beginRename(String(repeating: "x", count: 61), state: state)
        #expect(long == nil && flow.banner == .error(AdultGroupCopy.nameTooLong))
        let same = flow.beginRename("  Saturday crew ", state: state)
        #expect(same == nil && !flow.isBusy)
        let fine = flow.beginRename("  Sunday crew ", state: state)
        #expect(fine?.action == .rename("Sunday crew") && flow.banner == nil && flow.isBusy)
        let again = flow.beginRename("Third", state: state)
        #expect(again == nil, "one admin action at a time")
    }

    @Test func addingRespectsTheSlotsDedupesAndNeedsSomeone() {
        let state = Self.state()
        var flow = AdultGroupAdminFlow()
        let none = flow.beginAdd([], state: state)
        #expect(none == nil)
        let tooMany = flow.beginAdd((0..<(state.admissionsSlots + 1)).map { "u\($0)" }, state: state)
        #expect(tooMany == nil)
        let deduped = flow.beginAdd(["u1", "u2", "u1"], state: state)
        #expect(deduped?.action == .add(["u1", "u2"]))
    }

    @Test func removeOnlyAppliesToAnotherNonAdminMemberWithAValidRefInTheCurrentList() {
        let state = Self.state()
        var flow = AdultGroupAdminFlow()
        let self_ = flow.beginRemove(Self.me, state: state)
        #expect(self_ == nil)
        let stranger = flow.beginRemove(AdultGroupMember(ref: Self.ref("Z"), label: "Gone"), state: state)
        #expect(stranger == nil, "a member that is not in the current list is not removable")
        let bad = AdultGroupMember(ref: "short", label: "Bad")
        let badState = Self.state(members: [Self.me, bad])
        let invalid = flow.beginRemove(bad, state: badState)
        #expect(invalid == nil)
        let ok = flow.beginRemove(Self.sam, state: state)
        #expect(ok?.action == .remove(Self.ref("B")) && flow.isBusy)
    }

    @Test func postingChangesOnlyWhenTheAdminPicksADifferentValue() {
        var flow = AdultGroupAdminFlow()
        let state = Self.state()
        let same = flow.beginPosting(.everyone, state: state)
        #expect(same == nil)
        let change = flow.beginPosting(.adminOnly, state: state)
        #expect(change?.action == .setPosting(.adminOnly))
        #expect(AdultGroupPosting.everyone.label == "Everyone" && AdultGroupPosting.adminOnly.label == "Only me")
        var other = AdultGroupAdminFlow()
        let member = other.beginPosting(.adminOnly, state: Self.state(admin: false))
        #expect(member == nil)
    }

    @Test func leaveIsOfferedToTheAdminAndMembersAndOnlyWhenTheServerAllowsIt() {
        for admin in [true, false] {
            var flow = AdultGroupAdminFlow()
            let ticket = flow.beginLeave(state: Self.state(admin: admin))
            #expect(ticket?.action == .leave, "admin \(admin)")
        }
        var flow = AdultGroupAdminFlow()
        let blocked = flow.beginLeave(state: Self.state(canLeave: false))
        #expect(blocked == nil)
        #expect(AdultGroupCopy.leaveGroup == "Leave group" && AdultGroupCopy.admin == "Admin")
        #expect(AdultGroupAdminCopy.leaveMessage(isAdmin: true).contains("Admin") && !AdultGroupAdminCopy.leaveMessage(isAdmin: false).contains("Admin"))
    }

    @Test func aDoneOutcomeRefreshesAndALeaveEndsOnTheLeftEffect() {
        var flow = AdultGroupAdminFlow()
        let state = Self.state()
        let rename = flow.beginRename("Sunday crew", state: state)!
        #expect(flow.finish(rename, .done, current: "thr_1") == .refresh && flow.banner == nil && !flow.isBusy)
        let leave = flow.beginLeave(state: state)!
        #expect(flow.finish(leave, .done, current: "thr_1") == .left && !flow.isBusy)
    }

    @Test func anUnconfirmedOutcomeIsNeverBusyOrNothingChangedAndAlwaysRefreshes() {
        var flow = AdultGroupAdminFlow()
        let state = Self.state()
        for action in 0..<5 {
            let ticket: AdultGroupAdminFlow.Ticket
            switch action {
            case 0: ticket = flow.beginRename("N\(action)", state: state)!
            case 1: ticket = flow.beginAdd(["u1"], state: state)!
            case 2: ticket = flow.beginRemove(Self.sam, state: state)!
            case 3: ticket = flow.beginPosting(.adminOnly, state: state)!
            default: ticket = flow.beginLeave(state: state)!
            }
            #expect(flow.finish(ticket, .unconfirmed, current: "thr_1") == .refresh, "\(action)")
            #expect(flow.banner == .neutral("I’m not sure that went through. The list shows the current group."), "\(action)")
            #expect(!(flow.banner?.text ?? "").lowercased().contains("nothing changed") && !(flow.banner?.text ?? "").lowercased().contains("busy"), "\(action)")
            #expect(!flow.isBusy)
        }
    }

    @Test func definiteRefusalsUseTheRightCopyAndRefreshOnlyWhenTheGroupMayHaveMoved() {
        func refusal(_ failure: AdultGroupFailure, _ make: (inout AdultGroupAdminFlow, AdultGroupAdminState) -> AdultGroupAdminFlow.Ticket?) -> (AdultGroupAdminFlow.Effect, AdultGroupAdminFlow.Banner?) {
            var flow = AdultGroupAdminFlow()
            let state = Self.state()
            let ticket = make(&flow, state)!
            let effect = flow.finish(ticket, .refused(failure), current: "thr_1")
            return (effect, flow.banner)
        }
        let add: (inout AdultGroupAdminFlow, AdultGroupAdminState) -> AdultGroupAdminFlow.Ticket? = { flow, state in flow.beginAdd(["u1"], state: state) }
        let remove: (inout AdultGroupAdminFlow, AdultGroupAdminState) -> AdultGroupAdminFlow.Ticket? = { flow, state in flow.beginRemove(Self.sam, state: state) }
        let rename: (inout AdultGroupAdminFlow, AdultGroupAdminState) -> AdultGroupAdminFlow.Ticket? = { flow, state in flow.beginRename("Other", state: state) }
        let unavailable = refusal(.unavailable, add)
        #expect(unavailable.0 == .none && unavailable.1 == .error("Adding people isn’t available right now."))
        let addGone = refusal(.notFound, add)
        #expect(addGone.0 == .refresh && addGone.1 == .error("Someone could not be added."))
        let removeGone = refusal(.notFound, remove)
        #expect(removeGone.0 == .refresh && removeGone.1 == .error("That person is no longer in the group."))
        let renameGone = refusal(.notFound, rename)
        #expect(renameGone.1 == .error("This group is no longer available."))
        let notAdmin = refusal(.notAdmin, remove)
        #expect(notAdmin.0 == .refresh && notAdmin.1 == .error("Only the Admin can do that."))
        let full = refusal(.full, add)
        #expect(full.0 == .refresh && full.1 == .error("A group can have up to 100 people."))
        let busy = refusal(.busy, rename)
        #expect(busy.0 == .none && busy.1 == .error("Vamoverse is busy. Nothing changed. Try again."))
        let limited = refusal(.rateLimited, add)
        #expect(limited.0 == .none && limited.1 == .error("Too many tries. Try again later."))
        let invalid = refusal(.invalid, rename)
        #expect(invalid.1 == .error("Enter a group name."))
    }

    @Test func aStaleOutcomeIsIgnoredSilentlyAndOnlyFreesTheAttempt() {
        var flow = AdultGroupAdminFlow()
        let state = Self.state()
        let first = flow.beginRename("Sunday crew", state: state)!
        #expect(flow.finish(first, .refused(.notAdmin), current: "thr_1") == .refresh && flow.banner != nil)
        let before = flow.banner
        let second = flow.beginRemove(Self.sam, state: state)!
        #expect(flow.banner == nil, "a new attempt clears the previous line")
        #expect(flow.finish(second, .stale, current: "thr_1") == .none && flow.banner == nil && !flow.isBusy)
        _ = before
        let third = flow.beginLeave(state: state)!
        #expect(flow.finish(third, .stale, current: "thr_1") == .none && flow.banner == nil)
    }

    @Test func aResultForAnAbandonedOrReplacedAttemptChangesNothing() {
        var flow = AdultGroupAdminFlow()
        let state = Self.state()
        let ticket = flow.beginRename("Sunday crew", state: state)!
        #expect(flow.finish(ticket, .done, current: "thr_other") == .none && flow.isBusy, "another thread is not this attempt")
        #expect(flow.finish(ticket, .done, current: "thr_1") == .refresh)
        #expect(flow.finish(ticket, .refused(.notAdmin), current: "thr_1") == .none && flow.banner == nil, "a second answer for the same ticket is ignored")
    }

    @Test func thePickerSelectionRespectsTheSlotLimitAndDropsPeopleWhoLeftTheList() {
        var selection = AdultGroupPickerSelection(limit: 2)
        #expect(selection.toggle("a") && selection.toggle("b"))
        let third = selection.toggle("c")
        #expect(!third && selection.ids == ["a", "b"] && selection.isFull)
        let off = selection.toggle("a")
        #expect(off && selection.ids == ["b"] && !selection.isFull)
        selection.keep(only: [AdultGroupPerson(userId: "c", name: "C"), AdultGroupPerson(userId: "d", name: "D")])
        #expect(selection.isEmpty)
        var none = AdultGroupPickerSelection(limit: 0)
        let blocked = none.toggle("a")
        #expect(!blocked && none.isEmpty)
    }

    @Test func thePickerContentIsEmptyOrAUniquePersonListOrAMappedFailure() {
        #expect(AdultGroupPickerContent.from(.success([])) == .empty)
        let dup = [AdultGroupPerson(userId: "u1", name: "A"), AdultGroupPerson(userId: "u1", name: "A again"), AdultGroupPerson(userId: "u2", name: "B")]
        #expect(AdultGroupPickerContent.from(.success(dup)) == .people([dup[0], dup[2]]))
        #expect(AdultGroupPickerContent.from(.failure(.unavailable)) == .failed("Adding people isn’t available right now."))
        #expect(AdultGroupPickerContent.from(.failure(.busy)) == .failed("Couldn’t load my connections."))
        #expect(AdultGroupCopy.empty == "No eligible connections yet.")
        #expect(AdultGroupCopy.selected(3) == "3 selected")
    }

    @Test func slotsNeverExceedWhatTheGroupHasRoomFor() {
        let state = Self.state()
        #expect(state.admissionsSlots == min(AdultGroupLimits.selectedMax, AdultGroupLimits.membersMax - 3))
        _ = Self.people(1)
    }
}
