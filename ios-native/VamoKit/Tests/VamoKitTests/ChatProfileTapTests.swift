import Foundation
import Testing
@testable import VamoKit

struct ChatProfileTapTests {
    private let scope = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 4)
    private let group = "offering"

    private func messages(_ file: String) throws -> [ChatMessage] {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)").data, as: Conversation.self).messages
    }

    private func message(kind: String? = "text", mine: Bool = false, name: String = "Alex Rivera", photo: String? = nil, shownAs: ChatShownAs? = .real, profile: ChatProfileTarget? = .provider(slug: "alex-rivera")) -> ChatMessage {
        ChatMessage(id: "msg_1", senderName: name, body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: mine, kind: kind, senderPhotoUrl: photo, senderShownAs: shownAs, senderProfile: profile)
    }

    private func act(_ message: ChatMessage, kind: String = "offering", loaded: GroupContext?? = .some(GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 4)), current: GroupContext = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 4), actionable: Bool = true) -> ChatProfileTap.Action {
        ChatProfileTap.action(message, threadKind: kind, loaded: loaded ?? nil, current: current, actionable: actionable)
    }

    private func decode(_ extra: String) throws -> ChatMessage {
        try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"m","senderName":"A","body":"b","createdAt":"2026-12-03T10:00:00.000Z","mine":false\#(extra)}"#.utf8))
    }

    @Test func theRecordedMergedServerShapesDecodeShownAsAndTheTypedTarget() throws {
        let direct = try messages("messages.read.player.profile-direct.json")
        let coachMessage = try #require(direct.first { !$0.mine && $0.kind == "text" })
        #expect(coachMessage.senderShownAs == .real && coachMessage.senderProfile == .provider(slug: "alex-rivera"))
        let system = try #require(direct.first { $0.kind != "text" })
        #expect(system.senderShownAs == nil && system.senderProfile == nil)
        let group = try messages("messages.read.player.profile-group.json")
        let alias = try #require(group.first { $0.senderShownAs == .alias })
        #expect(alias.senderProfile == nil && alias.senderPhotoUrl == nil && !alias.mine)
        let host = try messages("messages.read.coach.profile-group.json")
        let person = try #require(host.first { if case .person? = $0.senderProfile { true } else { false } })
        #expect(person.senderShownAs == .real)
        let sent = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "messages.send.player.profile.json" }).data, as: ChatMessage.self)
        #expect(sent.mine && sent.senderShownAs == .real && sent.senderProfile == nil)
    }

    @Test func unknownMissingOrMalformedFieldsDecodeButNeverBecomeATarget() throws {
        let plain = try decode("")
        #expect(plain.senderShownAs == nil && plain.senderProfile == nil && plain.kind == nil && plain.senderPhotoUrl == nil)
        for bad in [#","senderShownAs":"Real""#, #","senderShownAs":"ALIAS""#, #","senderShownAs":"future""#, #","senderShownAs":1"#, #","senderShownAs":null"#, #","senderShownAs":true"#] {
            #expect(try decode(bad).senderShownAs == nil, "\(bad)")
        }
        for bad in [#","senderProfile":{"type":"provider"}"#, #","senderProfile":{"type":"person"}"#, #","senderProfile":{"type":"provider","slug":5}"#, #","senderProfile":{"type":"family","playerId":"p"}"#, #","senderProfile":{"type":"crew","slug":"x"}"#, #","senderProfile":"alex-rivera""#, #","senderProfile":[]"#, #","senderProfile":null"#, #","senderProfile":{}"#] {
            #expect(try decode(bad).senderProfile == nil, "\(bad)")
        }
        let ok = try decode(#","senderShownAs":"real","senderProfile":{"type":"provider","slug":"alex-rivera","extra":1},"future":{"x":1}"#)
        #expect(ok.senderShownAs == .real && ok.senderProfile == .provider(slug: "alex-rivera"))
    }

    @Test func aRealSenderWithASupportedProviderTargetInAGroupOpensTheExistingProfile() {
        let real = message()
        for kind in ["offering", "event", "group"] {
            #expect(act(real, kind: kind) == .provider(slug: "alex-rivera"), "\(kind)")
            #expect(ChatProfileTap.isTappable(real, threadKind: kind, loaded: scope, current: scope, actionable: true))
        }
    }

    @Test func aPlainAdultAccountTargetOpensThePlayerPage() throws {
        let adult = try decode(#","senderShownAs":"real","senderProfile":{"type":"account","userId":"usr_dave"}"#)
        #expect(adult.senderProfile == .account(userId: "usr_dave"))
        let built = message(profile: .account(userId: "usr_dave"))
        #expect(act(built, kind: "direct") == .account(userId: "usr_dave"))
        #expect(ChatProfileTap.isTappable(built, threadKind: "direct", loaded: scope, current: scope, actionable: true))
        #expect(ChatProfileTap.accessibilityLabel(built, threadKind: "direct", loaded: scope, current: scope, actionable: true) == "Open profile for Alex Rivera")
        #expect(try decode(#","senderProfile":{"type":"account"}"#).senderProfile == nil)
        #expect(try decode(#","senderProfile":{"type":"account","userId":""}"#).senderProfile == nil)
    }

    @Test func inOneToOneAndPairThreadsOnlyARealSupportedProviderTargetOpensTheProfileAndUnknownKindsStayInert() throws {
        for kind in ["direct", "pair"] {
            #expect(act(message(), kind: kind) == .provider(slug: "alex-rivera"), "\(kind)")
            #expect(ChatProfileTap.isTappable(message(), threadKind: kind, loaded: scope, current: scope, actionable: true))
            #expect(ChatProfileTap.face(message(photo: "/api/photos/a"), threadKind: kind, loaded: scope, current: scope) == .photo(name: "Alex Rivera", url: "/api/photos/a"))
            #expect(ChatProfileTap.face(message(photo: nil), threadKind: kind, loaded: scope, current: scope) == .generated(name: "Alex Rivera"))
            #expect(act(message(name: "Maya Chen", profile: .person(playerId: "ply_1")), kind: kind) == .inert)
            #expect(act(message(profile: nil), kind: kind) == .inert)
            #expect(act(message(shownAs: nil, profile: .provider(slug: "alex-rivera")), kind: kind) == .inert)
            #expect(act(message(profile: .provider(slug: "../crew")), kind: kind) == .inert)
            #expect(act(message(profile: .provider(slug: "Alex-Rivera")), kind: kind) == .inert)
            #expect(act(message(mine: true), kind: kind) == .inert)
            for rowKind in ["system", "update", nil, "future"] as [String?] {
                #expect(act(message(kind: rowKind), kind: kind) == .inert)
                #expect(ChatProfileTap.face(message(kind: rowKind, photo: "/p"), threadKind: kind, loaded: scope, current: scope) == .none)
            }
        }
        for kind in ["mystery", ""] {
            #expect(act(message(), kind: kind) == .inert, "\(kind)")
            #expect(act(message(shownAs: .alias, profile: nil), kind: kind) == .inert, "\(kind)")
            #expect(ChatProfileTap.face(message(photo: "/p"), threadKind: kind, loaded: scope, current: scope) == .none)
        }
    }

    @Test func noAliasCardOrAliasPhotoExistsInOneToOneEvenIfTheServerWereToSendAnAlias() {
        for kind in ["direct", "pair"] {
            let alias = message(name: "Breezy Jackrabbit", photo: "/api/photos/x", shownAs: .alias, profile: nil)
            let aliasWithTarget = message(name: "Breezy Jackrabbit", photo: "/api/photos/x", shownAs: .alias, profile: .provider(slug: "alex-rivera"))
            #expect(act(alias, kind: kind) == .inert && act(aliasWithTarget, kind: kind) == .inert)
            #expect(ChatProfileTap.face(alias, threadKind: kind, loaded: scope, current: scope) == .generated(name: "Breezy Jackrabbit"))
            #expect(ChatProfileTap.face(aliasWithTarget, threadKind: kind, loaded: scope, current: scope) == .generated(name: "Breezy Jackrabbit"))
        }
        #expect(act(message(shownAs: .alias, profile: nil), kind: "offering") == .aliasCard(name: "Alex Rivera"))
    }

    @Test func theRecordedOneToOneFixturesGetTheProfileTapOnlyOnTheRealProviderMessageAndNothingElse() throws {
        let player = try messages("messages.read.player.profile-direct.json")
        let incoming = try #require(player.first { !$0.mine && $0.kind == "text" })
        #expect(act(incoming, kind: "direct") == .provider(slug: "alex-rivera"))
        #expect(ChatProfileTap.face(incoming, threadKind: "direct", loaded: scope, current: scope) == .generated(name: "Alex Rivera"))
        let parent = try messages("messages.read.parent.profile-direct.json")
        let parentIncoming = try #require(parent.first { !$0.mine && $0.kind == "text" })
        #expect(act(parentIncoming, kind: "direct") == .provider(slug: "alex-rivera"))
        for fixture in ["player", "parent", "coach"] {
            let rows = try messages("messages.read.\(fixture).profile-direct.json")
            for row in rows where row.mine || row.kind != "text" {
                #expect(act(row, kind: "direct") == .inert, "\(fixture)")
                #expect(ChatProfileTap.face(row, threadKind: "direct", loaded: scope, current: scope) == .none)
            }
            let actionable = rows.filter { act($0, kind: "direct") != .inert }
            #expect(actionable.allSatisfy { !$0.mine && $0.kind == "text" && $0.senderShownAs == .real && $0.senderProfile == .provider(slug: "alex-rivera") }, "\(fixture)")
        }
        let coachView = try messages("messages.read.coach.profile-direct.json")
        #expect(coachView.allSatisfy { act($0, kind: "direct") == .inert })
    }

    @Test func aCoachViewingAClientSeesARealPersonTargetThatStaysInertAndTheClientsPhotoStillRenders() {
        let client = message(name: "Maya Chen", photo: "/api/photos/m", shownAs: .real, profile: .person(playerId: "ply_1"))
        for kind in ["direct", "pair"] {
            #expect(act(client, kind: kind) == .inert)
            #expect(ChatProfileTap.face(client, threadKind: kind, loaded: scope, current: scope) == .photo(name: "Maya Chen", url: "/api/photos/m"))
        }
    }

    @Test func oneToOneAvatarsFollowTheConfirmedScopeAndTheLastReadStateLikeGroupOnes() {
        let later = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 5)
        let unconfirmed = GroupContext.live(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 5, confirmedGeneration: 4)
        for kind in ["direct", "pair"] {
            for current in [later, unconfirmed, GroupContext(userId: "usr_other", threadId: "cnv_1", signInGeneration: 4), GroupContext(userId: "usr_maya", threadId: "cnv_2", signInGeneration: 4)] {
                #expect(act(message(), kind: kind, current: current) == .inert)
                #expect(ChatProfileTap.face(message(photo: "/p"), threadKind: kind, loaded: scope, current: current) == .none)
            }
            #expect(act(message(), kind: kind, actionable: false) == .inert)
            #expect(act(message(), kind: kind, loaded: .some(nil)) == .inert)
        }
    }

    @Test func realPersonTargetsMissingTargetsAndUnsupportedTypesStayInert() {
        let person = message(name: "Maya Chen", profile: .person(playerId: "ply_1"))
        let noTarget = message(profile: nil)
        #expect(act(person) == .inert && act(noTarget) == .inert)
        #expect(!ChatProfileTap.isTappable(person, threadKind: group, loaded: scope, current: scope, actionable: true) && !ChatProfileTap.isTappable(noTarget, threadKind: group, loaded: scope, current: scope, actionable: true))
    }

    @Test func anExplicitlyAuthorizedAliasOpensTheAliasOnlyCardWithItsOwnNameAndNoProfileOrPhoto() {
        let alias = message(name: "  Breezy Jackrabbit ", shownAs: .alias, profile: nil)
        #expect(act(alias) == .aliasCard(name: "Breezy Jackrabbit"))
        let sneaky = message(name: "Breezy Jackrabbit", photo: "/api/photos/x", shownAs: .alias, profile: .provider(slug: "alex-rivera"))
        #expect(act(sneaky) == .aliasCard(name: "Breezy Jackrabbit"))
        #expect(ChatProfileTap.face(sneaky, threadKind: group, loaded: scope, current: scope) == .generated(name: "Breezy Jackrabbit"))
        #expect(act(message(name: "   ", shownAs: .alias, profile: nil)) == .inert)
    }

    @Test func aMissingPhotoOrMissingFieldsAreNeverTakenAsAliasEvidence() throws {
        let noPhotoNoFlag = message(name: "Breezy Jackrabbit", photo: nil, shownAs: nil, profile: nil)
        let realNoPhoto = message(name: "Dave Kim", photo: nil, shownAs: .real, profile: nil)
        #expect(act(noPhotoNoFlag) == .inert && act(realNoPhoto) == .inert)
        let unknownFlag = try decode(#","senderShownAs":"future","senderPhotoUrl":null"#)
        #expect(act(unknownFlag) == .inert)
        #expect(ChatProfileTap.face(noPhotoNoFlag, threadKind: group, loaded: scope, current: scope) == .generated(name: "Breezy Jackrabbit"))
        let supplied = message(name: "Breezy Jackrabbit", photo: "/api/photos/z", shownAs: nil, profile: nil)
        #expect(ChatProfileTap.face(supplied, threadKind: group, loaded: scope, current: scope) == .generated(name: "Breezy Jackrabbit"))
    }

    @Test func systemAndUpdateRowsAndTheViewersOwnMessagesStayInert() {
        for kind in ["system", "update", nil, "future"] as [String?] {
            #expect(act(message(kind: kind)) == .inert, "\(String(describing: kind))")
            #expect(act(message(kind: kind, shownAs: .alias, profile: nil)) == .inert)
            #expect(ChatProfileTap.face(message(kind: kind, photo: "/p"), threadKind: group, loaded: scope, current: scope) == .none)
        }
        #expect(act(message(mine: true)) == .inert && act(message(mine: true, shownAs: .alias, profile: nil)) == .inert)
        #expect(ChatProfileTap.face(message(mine: true, photo: "/p"), threadKind: group, loaded: scope, current: scope) == .none)
    }

    @Test func aRealPhotoIsOnlyEverRenderedForARealGroupTextSenderUnderTheCurrentScope() {
        #expect(ChatProfileTap.face(message(photo: "/api/photos/a"), threadKind: group, loaded: scope, current: scope) == .photo(name: "Alex Rivera", url: "/api/photos/a"))
        #expect(ChatProfileTap.face(message(photo: "/api/photos/a", shownAs: .alias, profile: nil), threadKind: group, loaded: scope, current: scope) == .generated(name: "Alex Rivera"))
        #expect(ChatProfileTap.face(message(photo: "/api/photos/a", shownAs: nil, profile: nil), threadKind: group, loaded: scope, current: scope) == .generated(name: "Alex Rivera"))
        #expect(ChatProfileTap.face(message(photo: "  "), threadKind: group, loaded: scope, current: scope) == .generated(name: "Alex Rivera"))
        #expect(ChatProfileTap.face(message(photo: nil), threadKind: group, loaded: scope, current: scope) == .generated(name: "Alex Rivera"))
        let later = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 5)
        let other = GroupContext(userId: "usr_other", threadId: "cnv_1", signInGeneration: 4)
        let elsewhere = GroupContext(userId: "usr_maya", threadId: "cnv_2", signInGeneration: 4)
        for current in [later, other, elsewhere, GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 4)] {
            #expect(ChatProfileTap.face(message(photo: "/api/photos/a"), threadKind: group, loaded: scope, current: current) == .none)
        }
        #expect(ChatProfileTap.face(message(photo: "/api/photos/a"), threadKind: group, loaded: nil, current: scope) == .none)
    }

    @Test func aTapIsHonouredOnlyForTheViewerThreadAndSignInTheConversationWasLoadedFor() {
        let real = message()
        #expect(act(real, current: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 5)) == .inert)
        #expect(act(real, current: GroupContext(userId: "usr_other", threadId: "cnv_1", signInGeneration: 4)) == .inert)
        #expect(act(real, current: GroupContext(userId: "usr_maya", threadId: "cnv_2", signInGeneration: 4)) == .inert)
        #expect(act(real, current: GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 4)) == .inert)
        #expect(act(real, loaded: .some(nil)) == .inert)
        let signedOut = GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 4)
        #expect(act(real, loaded: .some(signedOut), current: signedOut) == .inert)
        let alias = message(shownAs: .alias, profile: nil)
        #expect(act(alias, current: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 5)) == .inert)
    }

    @Test func slugsAreOnlyAcceptedInTheServersExactShape() {
        for good in ["alex-rivera", "abc", "9lives", "a-b", String(repeating: "a", count: 40), "alex-rivera-2"] { #expect(ChatProfileTap.isSafeSlug(good), "\(good)") }
        for bad in ["", "a", "ab", "-abc", "Alex-Rivera", "alex_rivera", "alex rivera", "a/b", "../crew", "a?b", "a#b", "é-é", "alex\n", "a.b", String(repeating: "a", count: 41)] { #expect(!ChatProfileTap.isSafeSlug(bad), "\(bad)") }
        #expect(act(message(profile: .provider(slug: "../crew"))) == .inert)
        #expect(act(message(profile: .provider(slug: "Alex-Rivera"))) == .inert)
    }

    @Test func groupFixturesGetTheRightActionsAndNeverACrewRouteOrAChildTarget() throws {
        let playerView = try messages("messages.read.player.profile-group.json")
        let others = playerView.filter { !$0.mine && $0.kind == "text" }
        #expect(!others.isEmpty && others.allSatisfy { act($0) == .aliasCard(name: $0.senderName) })
        let firstOther = try #require(others.first)
        #expect(ChatProfileTap.face(firstOther, threadKind: group, loaded: scope, current: scope) == .generated(name: firstOther.senderName))
        let host = try messages("messages.read.coach.profile-group.json")
        #expect(host.allSatisfy { act($0) == .inert })
        let parent = try messages("messages.read.parent.profile-group.json")
        let aliasForParent = try #require(parent.first { $0.senderShownAs == .alias })
        #expect(act(aliasForParent) == .aliasCard(name: aliasForParent.senderName))
        let all = [playerView, host, parent].joined().map { act($0) }
        for case let .provider(slug) in all { #expect(!slug.contains("crew")) }
    }

    @Test func theAliasCardCarriesNoRealIdentityFromThePayload() throws {
        let group = try messages("messages.read.player.profile-group.json")
        let alias = try #require(group.first { $0.senderShownAs == .alias })
        let action = act(alias)
        #expect(action == .aliasCard(name: alias.senderName))
        let described = String(describing: action)
        #expect(!described.contains("usr_") && !described.contains("ply_") && !described.contains("@"))
    }

    @Test func anAvatarIsShownOnlyForIncomingTextMessagesOfKnownThreadKindsIncludingConsecutiveOnes() {
        let incoming = message()
        for kind in ["offering", "event", "group", "direct", "pair"] { #expect(ChatProfileTap.showsAvatar(incoming, threadKind: kind), "\(kind)") }
        for kind in ["mystery", ""] { #expect(!ChatProfileTap.showsAvatar(incoming, threadKind: kind), "\(kind)") }
        for kind in ["offering", "direct"] {
            #expect(!ChatProfileTap.showsAvatar(message(mine: true), threadKind: kind))
            for rowKind in ["system", "update", nil, "future"] as [String?] { #expect(!ChatProfileTap.showsAvatar(message(kind: rowKind), threadKind: kind)) }
        }
        let consecutive = [message(), message(name: "Alex Rivera"), message(name: "Breezy Jackrabbit", shownAs: .alias, profile: nil)]
        #expect(consecutive.allSatisfy { ChatProfileTap.showsAvatar($0, threadKind: group) && ChatProfileTap.showsAvatar($0, threadKind: "direct") })
    }
}
