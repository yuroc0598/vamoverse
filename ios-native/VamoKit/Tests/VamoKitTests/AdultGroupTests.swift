import Foundation
import Testing
@testable import VamoKit

struct AdultGroupTests {
    static func error(_ status: Int, code: String = "x", reason: String? = nil) -> APIError {
        APIError(code: code, message: "m", status: status, details: reason.map { .object(["reason": .string($0)]) })
    }

    private static func json<T: Encodable>(_ value: T) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return String(decoding: try encoder.encode(value), as: UTF8.self)
    }

    private static func decode<T: Decodable>(_ type: T.Type, _ text: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(text.utf8))
    }

    @Test func theNewGroupEntryIsOffByDefault() {
        #expect(AdultGroupsFeature.newGroupEntry == false, "the client entry ships default-off")
    }

    @Test func commandNamesMatchThePinnedWire() {
        #expect(Command<NoInput, AdultGroupPeople>.messagesNewGroupPeople.name == "messages.newGroupPeople", "newGroupPeople")
        #expect(Command<NewGroupInput, NewGroupResult>.messagesNewGroup.name == "messages.newGroup", "newGroup")
        #expect(Command<AddGroupMembersInput, AddGroupMembersResult>.messagesAddGroupMembers.name == "messages.addGroupMembers", "addGroupMembers")
        #expect(Command<RemoveGroupMemberInput, RemoveGroupMemberResult>.messagesRemoveGroupMember.name == "messages.removeGroupMember", "removeGroupMember")
        #expect(Command<RenameGroupInput, RenameGroupResult>.messagesRenameGroup.name == "messages.renameGroup", "renameGroup")
        #expect(Command<ThreadIdInput, AdultGroupMembers>.messagesAdultGroupMembers.name == "messages.members", "members")
    }

    @Test func requestBodiesCarryExactlyTheContractFields() throws {
        let create = try Self.json(NewGroupInput(requestId: "r-1", name: "Sat crew", userIds: ["u2", "u3"]))
        let add = try Self.json(AddGroupMembersInput(threadId: "t1", userIds: ["u4"]))
        let remove = try Self.json(RemoveGroupMemberInput(threadId: "t1", memberRef: "abcdefghijklmnopqrstuv"))
        let rename = try Self.json(RenameGroupInput(threadId: "t1", name: "New"))
        #expect(create == #"{"name":"Sat crew","requestId":"r-1","userIds":["u2","u3"]}"#, "create body")
        #expect(add == #"{"threadId":"t1","userIds":["u4"]}"#, "add body")
        #expect(remove == #"{"memberRef":"abcdefghijklmnopqrstuv","threadId":"t1"}"#, "remove sends only the opaque ref")
        #expect(rename == #"{"name":"New","threadId":"t1"}"#, "rename body")
    }

    @Test func peopleDecodeToleratesMissingOptionalFields() throws {
        let people = try Self.decode(AdultGroupPeople.self, #"{"people":[{"userId":"u1","name":"Ann","username":"ann","photoUrl":null},{"userId":"u2","name":"Bo"}]}"#)
        #expect(people.people.map(\.userId) == ["u1", "u2"], "ids")
        #expect(people.people[1].username == nil && people.people[1].photoUrl == nil, "missing optionals are nil")
    }

    @Test func membersDecodeTheOpaqueRefAndTheAdminMarkerWithoutAnyUserId() throws {
        let text = #"{"members":[{"ref":"AAAAAAAAAAAAAAAAAAAAAA","admin":true,"mention":"m1","label":"Court 1","username":null,"photoUrl":null,"me":false,"coach":false,"shownAs":"alias","profile":null},{"ref":"BBBBBBBBBBBBBBBBBBBBBB","label":"Me","me":true}],"canLeave":true,"muted":false}"#
        let members = try Self.decode(AdultGroupMembers.self, text)
        #expect(members.members.map(\.ref) == ["AAAAAAAAAAAAAAAAAAAAAA", "BBBBBBBBBBBBBBBBBBBBBB"], "server order is kept")
        #expect(members.members[0].admin && !members.members[1].admin, "admin only where marked")
        #expect(members.members[1].me, "me")
        let bare = try Self.decode(AdultGroupMembers.self, #"{"members":[{"ref":"AAAAAAAAAAAAAAAAAAAAAA","label":"X"}]}"#)
        #expect(!bare.members[0].me && !bare.members[0].admin, "absent markers are false")
        #expect(members.canLeave, "canLeave")
        #expect(!members.viewerIsAdmin, "the viewer is not the admin")
        let asAdmin = AdultGroupMembers(members: [AdultGroupMember(ref: "AAAAAAAAAAAAAAAAAAAAAA", admin: true, me: true, label: "Me")])
        #expect(asAdmin.viewerIsAdmin, "the viewer is the admin when their own row carries the marker")
        let mirror = Mirror(reflecting: members.members[0]).children.compactMap(\.label)
        #expect(!mirror.contains("userId"), "no raw user id on a member")
    }

    @Test func aMembersPayloadWithoutARefFailsClosed() {
        let bad = #"{"members":[{"label":"X"}]}"#
        let decoded = try? JSONDecoder().decode(AdultGroupMembers.self, from: Data(bad.utf8))
        #expect(decoded == nil, "a member without a ref never decodes")
    }

    @Test func aMissingCanLeaveFailsClosed() throws {
        let members = try Self.decode(AdultGroupMembers.self, #"{"members":[{"ref":"AAAAAAAAAAAAAAAAAAAAAA","label":"X"}]}"#)
        #expect(members.canLeave == false, "an absent canLeave is false")
    }

    @Test func memberRefValidationMatchesTheServerPattern() {
        #expect(AdultGroupMemberRef.isValid("abcdefghijklmnopqrstuv"), "22 base64url characters")
        #expect(AdultGroupMemberRef.isValid("ab-_EFghijklmnopqrstu9"), "dash and underscore")
        #expect(!AdultGroupMemberRef.isValid("abcdefghijklmnopqrstu"), "21")
        #expect(!AdultGroupMemberRef.isValid("abcdefghijklmnopqrstuvw"), "23")
        #expect(!AdultGroupMemberRef.isValid("abcdefghijklmnopqrstu="), "padding")
        #expect(!AdultGroupMemberRef.isValid("abcdefghijklmnopqrstu+"), "plus")
        #expect(!AdultGroupMemberRef.isValid(""), "empty")
    }

    @Test func addResultCarriesOnlyTheMemberCount() throws {
        let result = try Self.decode(AddGroupMembersResult.self, #"{"memberCount":7}"#)
        #expect(result.memberCount == 7, "memberCount")
        let mirror = Mirror(reflecting: result).children.compactMap(\.label)
        #expect(mirror == ["memberCount"], "no per-id result is modelled")
    }

    @Test func failureClassificationKeysOnTheReasonAndFailsClosed() {
        let table: [(APIError, AdultGroupFailure)] = [
            (Self.error(503, reason: "adult_groups_busy"), .busy),
            (Self.error(503, reason: "deletion_busy"), .busy),
            (Self.error(503), .unconfirmed),
            (Self.error(503, reason: "something_else"), .unconfirmed),
            (Self.error(500), .unconfirmed),
            (Self.error(502), .unconfirmed),
            (Self.error(504), .unconfirmed),
            (APIError(code: "network", message: "x", status: 0), .unconfirmed),
            (APIError(code: "decoding", message: "x", status: 200), .unconfirmed),
            (APIError(code: "superseded", message: "x", status: 0), .unconfirmed),
            (Self.error(403, reason: "adult_groups_unavailable"), .unavailable),
            (Self.error(403, code: "adult_groups_unavailable"), .unavailable),
            (Self.error(403, reason: "setup_required"), .setupRequired),
            (Self.error(403, code: "setup_required"), .setupRequired),
            (Self.error(403, reason: "not_group_admin"), .notAdmin),
            (Self.error(403), .invalid),
            (Self.error(404), .notFound),
            (Self.error(400, reason: "group_full"), .full),
            (Self.error(400), .invalid),
            (Self.error(409, reason: "request_reused"), .requestReused),
            (Self.error(409, reason: "request_closed"), .requestClosed),
            (Self.error(409), .invalid),
            (Self.error(429), .rateLimited),
            (Self.error(401), .signedOut),
            (Self.error(418), .invalid),
            (Self.error(302), .unconfirmed),
            (Self.error(200), .unconfirmed),
        ]
        for (error, expected) in table {
            let got = AdultGroupFailure.classify(error)
            #expect(got == expected, "classification of \(error.status) \(error.reason ?? error.code)")
        }
    }

    @Test func onlyAnUnconfirmedFailureMaySayNothingWasWrittenIsFalse() {
        #expect(AdultGroupFailure.unconfirmed.wroteNothing == false, "unconfirmed never claims nothing changed")
        #expect(AdultGroupFailure.busy.wroteNothing, "busy is a known rollback")
        #expect(AdultGroupFailure.notFound.wroteNothing, "a refusal wrote nothing")
    }

    @Test func theUnconfirmedCopyNeverClaimsNothingChangedOrBusy() {
        let text = AdultGroupCopy.message(.unconfirmed).lowercased()
        #expect(!text.contains("nothing"), "no nothing-changed claim")
        #expect(!text.contains("busy"), "no busy copy")
        #expect(!text.contains("wasn’t created") && !text.contains("not created"), "no claim that it was not created")
        #expect(AdultGroupCopy.message(.busy).contains("Nothing was created"), "only the busy rollback says nothing was created")
    }

    @Test func pinnedCopyIsExact() {
        #expect(AdultGroupCopy.empty == "No eligible connections yet.", "empty")
        #expect(AdultGroupCopy.refused == "Couldn’t create the group. My draft is still here.", "refused")
        #expect(AdultGroupCopy.selectionGone == "One of my selections is no longer available. I can go back to choose again.", "selection gone")
        #expect(AdultGroupCopy.continueLabel == "Continue" && AdultGroupCopy.createLabel == "Create group" && AdultGroupCopy.cancel == "Cancel", "labels")
        #expect(AdultGroupCopy.groupNameLabel == "Group name" && AdultGroupCopy.admin == "Admin", "field and marker")
        #expect(AdultGroupCopy.unconfirmed == "Couldn’t confirm whether the group was created. My draft is still here.", "unknown outcome")
        #expect(AdultGroupCopy.retry == "Retry", "retry label")
        #expect(AdultGroupCopy.unavailable == "New groups aren’t available right now.", "create refusal")
        #expect(AdultGroupCopy.addUnavailable == "Adding people isn’t available right now.", "add refusal")
        #expect(AdultGroupCopy.message(.notFound) == AdultGroupCopy.selectionGone, "a 404 is the selection copy")
        #expect(AdultGroupCopy.message(.invalid) == AdultGroupCopy.refused, "a definite refusal is the pinned copy")
    }

    @Test func adminStateRules() {
        let me = AdultGroupMember(ref: "AAAAAAAAAAAAAAAAAAAAAA", admin: true, me: true, label: "Me")
        let other = AdultGroupMember(ref: "BBBBBBBBBBBBBBBBBBBBBB", label: "Ann")
        let broken = AdultGroupMember(ref: "short", label: "Bad")
        let state = AdultGroupAdminState(threadId: "t", title: "G", isAdmin: true, members: [me, other, broken], posting: .everyone, canLeave: true)
        #expect(state.canRename && state.canSetPosting && state.canAdd, "admin controls")
        #expect(state.showsLeave, "the admin can leave")
        #expect(!state.canRemove(me), "never the admin or oneself")
        #expect(state.canRemove(other), "another member")
        #expect(!state.canRemove(broken), "a malformed ref is never sent")
        let member = AdultGroupAdminState(threadId: "t", title: "G", isAdmin: false, members: [other], posting: .adminOnly, canLeave: true)
        #expect(!member.canRename && !member.canSetPosting && !member.canAdd && !member.canRemove(other), "members have no admin controls")
        #expect(member.showsLeave, "members can leave")
        let off = AdultGroupAdminState(threadId: "t", title: "G", isAdmin: true, members: [me], posting: .everyone, canLeave: true, admissionsAvailable: false)
        #expect(!off.canAdd, "admissions off hides add only")
        #expect(off.canRename && off.canSetPosting && off.showsLeave, "management stays with admissions off")
        let full = AdultGroupAdminState(threadId: "t", title: "G", isAdmin: true, members: (0..<100).map { AdultGroupMember(ref: "r\($0)", label: "m") }, posting: .everyone, canLeave: true)
        #expect(!full.canAdd && full.admissionsSlots == 0, "a full group cannot add")
        #expect(state.admissionsSlots == 97, "slots left")
    }

    @Test func removeRulesAreIndependentPerClause() {
        let meOnly = AdultGroupMember(ref: "AAAAAAAAAAAAAAAAAAAAAA", admin: false, me: true, label: "Me")
        let adminOnly = AdultGroupMember(ref: "BBBBBBBBBBBBBBBBBBBBBB", admin: true, me: false, label: "Admin")
        let state = AdultGroupAdminState(threadId: "t", title: "G", isAdmin: true, members: [meOnly, adminOnly], posting: .everyone, canLeave: true)
        #expect(!state.canRemove(meOnly), "never oneself")
        #expect(!state.canRemove(adminOnly), "never the admin row")
    }

    @Test func admissionSlotsAreBoundedByTheCapAndTheRequestLimit() {
        let empty = AdultGroupAdminState(threadId: "t", title: "G", isAdmin: true, members: [], posting: .everyone, canLeave: true)
        #expect(empty.admissionsSlots == 99, "one request admits at most 99")
        let over = AdultGroupAdminState(threadId: "t", title: "G", isAdmin: true, members: (0..<105).map { AdultGroupMember(ref: "r\($0)", label: "m") }, posting: .everyone, canLeave: true)
        #expect(over.admissionsSlots == 0, "never negative")
    }

    @Test func postingMapsToTheModeStrings() {
        #expect(AdultGroupPosting(mode: "chat") == .everyone && AdultGroupPosting.everyone.label == "Everyone", "everyone")
        #expect(AdultGroupPosting(mode: "announcement") == .adminOnly && AdultGroupPosting.adminOnly.label == "Only me", "only me")
        #expect(AdultGroupPosting(mode: "other") == nil && AdultGroupPosting(mode: nil) == nil, "unknown")
        #expect(AdultGroupPosting.everyone.rawValue == "chat" && AdultGroupPosting.adminOnly.rawValue == "announcement", "wire values")
    }

    @Test func nameRulesCountTheWayTheServerTrimsAndCounts() {
        #expect(AdultGroupName.isValid("  A  "), "trimmed")
        #expect(!AdultGroupName.isValid("   "), "blank")
        #expect(AdultGroupName.isValid(String(repeating: "a", count: 60)), "60")
        #expect(!AdultGroupName.isValid(String(repeating: "a", count: 61)), "61")
        #expect(AdultGroupName.isValid(String(repeating: "🎾", count: 30)), "30 emoji are 60 units")
        #expect(!AdultGroupName.isValid(String(repeating: "🎾", count: 31)), "31 emoji are 62 units")
        #expect(AdultGroupName.tooLong(String(repeating: "a", count: 61)) && !AdultGroupName.tooLong("ok"), "tooLong")
    }

    @Test func theLimitsMatchTheContract() {
        #expect(AdultGroupLimits.nameMax == 60 && AdultGroupLimits.membersMax == 100 && AdultGroupLimits.selectedMax == 99, "limits")
    }
}
