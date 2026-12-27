import Foundation
import Testing
@testable import VamoKit

struct ChatPeerHeaderTests {
    private let scope = GroupContext(userId: "usr_viewer", threadId: "cnv_1", signInGeneration: 3)
    private let alexSlug = "alex-rivera"

    private func conversation(_ file: String) throws -> Conversation {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)").data, as: Conversation.self)
    }

    private func rawThread(_ file: String) throws -> [String: Any] {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)")
        let data = try #require(try JSONSerialization.jsonObject(with: fixture.data) as? [String: Any])
        return try #require(data["thread"] as? [String: Any])
    }

    private func decodeThread(_ thread: [String: Any]) throws -> Conversation.Thread {
        let wrapper: [String: Any] = ["thread": thread, "messages": [Any]()]
        return try VamoJSON.decoder().decode(Conversation.self, from: JSONSerialization.data(withJSONObject: wrapper)).thread
    }

    private func thread(kind: String = "direct", peer: ChatPeer?) -> Conversation.Thread {
        Conversation.Thread(id: "cnv_1", title: "Title", kind: kind, peer: peer)
    }

    private func provider(_ slug: String = "alex-rivera", label: String = "Alex Rivera", photo: String? = nil, shownAs: ChatShownAs? = .real) -> ChatPeer {
        ChatPeer(label: label, photoUrl: photo, shownAs: shownAs, profile: .provider(slug: slug))
    }

    @Test func aPlainAdultPeerOpensThePlayerPage() {
        let dave = ChatPeer(label: "Dave Kim", photoUrl: nil, shownAs: .real, profile: .account(userId: "usr_dave"))
        #expect(action(thread(peer: dave)) == .account(userId: "usr_dave"))
        #expect(ChatPeerHeader.isTappable(thread(peer: dave), loaded: scope, current: scope, actionable: true))
        #expect(ChatPeerHeader.accessibilityLabel(thread(peer: dave), loaded: scope, current: scope, actionable: true) == "Open profile for Dave Kim")
    }

    private func action(_ thread: Conversation.Thread, loaded: GroupContext? = GroupContext(userId: "usr_viewer", threadId: "cnv_1", signInGeneration: 3), current: GroupContext = GroupContext(userId: "usr_viewer", threadId: "cnv_1", signInGeneration: 3), actionable: Bool = true) -> ChatPeerHeader.Action {
        ChatPeerHeader.action(thread, loaded: loaded, current: current, actionable: actionable)
    }

    private func face(_ thread: Conversation.Thread, loaded: GroupContext? = GroupContext(userId: "usr_viewer", threadId: "cnv_1", signInGeneration: 3), current: GroupContext = GroupContext(userId: "usr_viewer", threadId: "cnv_1", signInGeneration: 3)) -> ChatPeerHeader.Face {
        ChatPeerHeader.face(thread, loaded: loaded, current: current)
    }

    @Test func theReviewedServerPeerDecodesFromTheRecordedPayloadsIncludingEmptyThreadsAndIsNullInGroups() throws {
        let player = try conversation("messages.read.player.peer-direct.json").thread
        #expect(player.peer == ChatPeer(label: "Alex Rivera", photoUrl: nil, shownAs: .real, profile: .provider(slug: alexSlug)))
        let parent = try conversation("messages.read.parent.peer-direct.json").thread
        #expect(parent.peer?.profile == .provider(slug: alexSlug) && parent.peer?.shownAs == .real)
        let coach = try conversation("messages.read.coach.peer-direct.json").thread
        guard case .person? = coach.peer?.profile else { Issue.record("a coach reading a client gets a person target"); return }
        #expect(coach.peer?.label == "Maya Chen" && coach.peer?.shownAs == .real)
        for file in ["messages.read.hitter.peer-empty-direct.json", "messages.read.coach.peer-empty-direct-coach.json", "messages.read.coach.peer-empty-pair.json", "messages.read.hitter.peer-empty-pair.json"] {
            let empty = try conversation(file)
            #expect(empty.messages.isEmpty && empty.thread.peer != nil && empty.thread.peer?.shownAs == .real, "\(file)")
        }
        let group = try conversation("messages.read.player.peer-group.json").thread
        #expect(group.kind == "event" && group.peer == nil)
    }

    @Test func aProviderPeerOpensTheExistingProfileEvenOnAnEmptyThreadWithNothingInferredFromMessagesTitleOrHandle() throws {
        let emptyDirect = try conversation("messages.read.hitter.peer-empty-direct.json")
        #expect(emptyDirect.messages.isEmpty)
        #expect(action(emptyDirect.thread) == .provider(slug: alexSlug))
        #expect(ChatPeerHeader.accessibilityLabel(emptyDirect.thread, loaded: scope, current: scope, actionable: true) == "Open profile for Alex Rivera")
        let emptyPair = try conversation("messages.read.coach.peer-empty-pair.json")
        #expect(emptyPair.messages.isEmpty && action(emptyPair.thread) == .provider(slug: "sam-okafor"))
        for file in ["messages.read.player.peer-direct.json", "messages.read.parent.peer-direct.json"] {
            #expect(action(try conversation(file).thread) == .provider(slug: alexSlug), "\(file)")
        }
        let noPeer = Conversation.Thread(id: "cnv_1", title: "Alex Rivera", kind: "direct", peer: nil)
        #expect(action(noPeer) == .inert && face(noPeer) == .none && !ChatPeerHeader.shows(noPeer, loaded: scope, current: scope))
        let withProviderMessageButNoPeer = try conversation("messages.read.player.profile-direct.json").thread
        #expect(withProviderMessageButNoPeer.peer == nil && action(withProviderMessageButNoPeer) == .inert && face(withProviderMessageButNoPeer) == .none)
    }

    @Test func realPersonChildDeletedAndUnsupportedTargetsStayInertWhileTheGeneratedFaceStillShows() throws {
        let coachView = try conversation("messages.read.coach.peer-direct.json").thread
        #expect(action(coachView) == .inert)
        #expect(face(coachView) == .generated(name: "Maya Chen"))
        #expect(ChatPeerHeader.accessibilityLabel(coachView, loaded: scope, current: scope, actionable: true) == nil)
        let deletedClient = try conversation("messages.read.coach.peer-deleted-client-direct.json").thread
        #expect(deletedClient.title == "Deleted user" && deletedClient.peer == ChatPeer(label: "Deleted user", photoUrl: nil, shownAs: .real, profile: nil))
        #expect(action(deletedClient) == .inert && face(deletedClient) == .generated(name: "Deleted user"))
        let deletedProvider = try conversation("messages.read.coach.peer-deleted-provider-pair.json").thread
        #expect(deletedProvider.kind == "pair" && deletedProvider.peer?.profile == nil)
        #expect(action(deletedProvider) == .inert && face(deletedProvider) == .generated(name: "Deleted user"))
        #expect(action(thread(peer: ChatPeer(label: "Dana Cruz", photoUrl: nil, shownAs: .real, profile: nil))) == .inert)
        #expect(action(thread(peer: ChatPeer(label: "Leo Cruz", photoUrl: nil, shownAs: .real, profile: .person(playerId: "ply_child")))) == .inert)
        for badSlug in ["../crew", "Alex-Rivera", "alex_rivera", "ab", "", "-alex", "alex rivera", String(repeating: "a", count: 41)] {
            #expect(action(thread(peer: provider(badSlug))) == .inert, "\(badSlug)")
        }
    }

    @Test func aDeletedPeerHeaderIsGeneratedAndInertInBothThreadsWhileDeletedIncomingTextRowsAreCoveredOnlyByThePairFixture() throws {
        let files = ["messages.read.coach.peer-deleted-client-direct.json", "messages.read.coach.peer-deleted-provider-pair.json"]
        for file in files {
            let read = try conversation(file)
            let deleted = read.thread
            let name = "Deleted user"
            #expect(deleted.title == name && deleted.peer == ChatPeer(label: name, photoUrl: nil, shownAs: .real, profile: nil), "\(file)")
            #expect(face(deleted) == .generated(name: name), "\(file)")
            #expect(ChatPeerHeader.shows(deleted, loaded: scope, current: scope), "\(file)")
            #expect(action(deleted) == .inert && !ChatPeerHeader.isTappable(deleted, loaded: scope, current: scope, actionable: true), "\(file)")
            #expect(ChatPeerHeader.accessibilityLabel(deleted, loaded: scope, current: scope, actionable: true) == nil, "\(file)")
            #expect(ChatPeerHeader.accessibilityLabel(deleted, loaded: scope, current: scope, actionable: false) == nil, "\(file)")
            if case .photo = face(deleted) { Issue.record("\(file) must not render a photo") }
            let withPhotoSupplied = Conversation.Thread(id: deleted.id, title: deleted.title, kind: deleted.kind, peer: ChatPeer(label: name, photoUrl: "/api/photos/stale", shownAs: .real, profile: nil))
            #expect(face(withPhotoSupplied) == .photo(name: name, url: "/api/photos/stale"), "\(file) synthetic: a server-supplied photo renders independently of navigation")
            #expect(action(withPhotoSupplied) == .inert && ChatPeerHeader.accessibilityLabel(withPhotoSupplied, loaded: scope, current: scope, actionable: true) == nil, "\(file) synthetic: a server-supplied photo gives a profile-less peer no action and no label; the real deleted payloads carry no photo")
        }
        let deletedClientThread = try conversation("messages.read.coach.peer-deleted-client-direct.json")
        let directFixtureCoversTheHeaderOnly = deletedClientThread.messages.allSatisfy { $0.kind != "text" }
        #expect(directFixtureCoversTheHeaderOnly, "the direct deleted-client fixture has no incoming text row: it covers the header only, not sender-row eligibility")
        #expect(deletedClientThread.messages.map { $0.kind } == ["system"])
        #expect(deletedClientThread.messages.filter { $0.kind == "text" }.isEmpty)
        for message in deletedClientThread.messages {
            #expect(ChatProfileTap.action(message, threadKind: "direct", loaded: scope, current: scope, actionable: true) == .inert)
            #expect(ChatProfileTap.face(message, threadKind: "direct", loaded: scope, current: scope) == .none)
        }
        let providerPair = try conversation("messages.read.coach.peer-deleted-provider-pair.json")
        let deletedSenderRows = providerPair.messages.filter { $0.kind == "text" && $0.senderName == "Deleted user" }
        #expect(!deletedSenderRows.isEmpty)
        for message in deletedSenderRows {
            #expect(message.senderProfile == nil && message.senderPhotoUrl == nil)
            #expect(ChatProfileTap.action(message, threadKind: "pair", loaded: scope, current: scope, actionable: true) == .inert)
            #expect(ChatProfileTap.accessibilityLabel(message, threadKind: "pair", loaded: scope, current: scope, actionable: true) == nil)
            #expect(ChatProfileTap.face(message, threadKind: "pair", loaded: scope, current: scope) == .generated(name: "Deleted user"))
        }
        let viewerOwned = providerPair.messages.filter { $0.kind == "text" && $0.senderName != "Deleted user" }
        #expect(!viewerOwned.isEmpty)
        for message in viewerOwned {
            #expect(message.mine, "the only non-deleted text row in the pair fixture is the viewer's own message")
            #expect(message.senderShownAs == .real && message.senderProfile == .provider(slug: "alex-rivera"), "viewer-owned payload is preserved as the server sent it")
            #expect(ChatProfileTap.action(message, threadKind: "pair", loaded: scope, current: scope, actionable: true) == .inert)
            #expect(ChatProfileTap.accessibilityLabel(message, threadKind: "pair", loaded: scope, current: scope, actionable: true) == nil)
            #expect(ChatProfileTap.face(message, threadKind: "pair", loaded: scope, current: scope) == .none)
        }
    }

    @Test func aliasUnknownOrMissingShownAsAndABlankLabelNeverMakeAnActionOrARealPhoto() throws {
        for shown in [ChatShownAs.alias, nil] as [ChatShownAs?] {
            let peer = provider(photo: "/api/photos/p", shownAs: shown)
            #expect(action(thread(peer: peer)) == .inert)
            #expect(face(thread(peer: peer)) == .generated(name: "Alex Rivera"))
            #expect(ChatPeerHeader.accessibilityLabel(thread(peer: peer), loaded: scope, current: scope, actionable: true) == nil)
        }
        for blank in ["", "   ", "\n"] {
            let peer = provider(label: blank, photo: "/api/photos/p")
            #expect(action(thread(peer: peer)) == .inert && face(thread(peer: peer)) == .none && !ChatPeerHeader.shows(thread(peer: peer), loaded: scope, current: scope))
        }
    }

    @Test func photoRenderingIsSeparateFromEligibilityAndFallsBackToTheGeneratedAvatar() throws {
        #expect(face(thread(peer: provider(photo: "/api/photos/p"))) == .photo(name: "Alex Rivera", url: "/api/photos/p"))
        #expect(face(thread(peer: provider(photo: nil))) == .generated(name: "Alex Rivera"))
        #expect(face(thread(peer: provider(photo: "  "))) == .generated(name: "Alex Rivera"))
        let personWithPhoto = thread(peer: ChatPeer(label: "Maya Chen", photoUrl: "/api/photos/m", shownAs: .real, profile: .person(playerId: "ply_1")))
        #expect(face(personWithPhoto) == .photo(name: "Maya Chen", url: "/api/photos/m") && action(personWithPhoto) == .inert)
        let padded = thread(peer: provider(label: "  Alex Rivera ", photo: "/api/photos/p"))
        #expect(face(padded) == .photo(name: "Alex Rivera", url: "/api/photos/p") && ChatPeerHeader.accessibilityLabel(padded, loaded: scope, current: scope, actionable: true) == "Open profile for Alex Rivera")
        #expect(action(thread(peer: provider(photo: "/api/photos/p"))) == action(thread(peer: provider(photo: nil))))
    }

    @Test func groupAndUnknownThreadKindsNeverGetAHeaderAvatarEvenIfAPeerWereInjected() throws {
        for kind in ["offering", "event", "group", "mystery", ""] {
            let injected = thread(kind: kind, peer: provider(photo: "/api/photos/p"))
            #expect(face(injected) == .none && action(injected) == .inert && !ChatPeerHeader.shows(injected, loaded: scope, current: scope), "\(kind)")
            #expect(ChatPeerHeader.accessibilityLabel(injected, loaded: scope, current: scope, actionable: true) == nil)
        }
        for kind in ["direct", "pair"] { #expect(action(thread(kind: kind, peer: provider())) == .provider(slug: alexSlug), "\(kind)") }
    }

    @Test func theHeaderFollowsTheConfirmedViewerThreadAndGenerationAndTheLastReadState() throws {
        let item = thread(peer: provider(photo: "/api/photos/p"))
        let later = GroupContext(userId: "usr_viewer", threadId: "cnv_1", signInGeneration: 4)
        let unconfirmed = GroupContext.live(userId: "usr_viewer", threadId: "cnv_1", signInGeneration: 4, confirmedGeneration: 3)
        for current in [later, unconfirmed, GroupContext(userId: "usr_other", threadId: "cnv_1", signInGeneration: 3), GroupContext(userId: "usr_viewer", threadId: "cnv_2", signInGeneration: 3), GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 3)] {
            #expect(face(item, current: current) == .none && action(item, current: current) == .inert)
            #expect(!ChatPeerHeader.shows(item, loaded: scope, current: current))
        }
        #expect(face(item, loaded: nil) == .none && action(item, loaded: nil) == .inert)
        let signedOut = GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 3)
        #expect(face(item, loaded: signedOut, current: signedOut) == .none && action(item, loaded: signedOut, current: signedOut) == .inert)
        #expect(action(item, actionable: false) == .inert)
        #expect(face(item) == .photo(name: "Alex Rivera", url: "/api/photos/p"))
        #expect(ChatPeerHeader.accessibilityLabel(item, loaded: scope, current: scope, actionable: false) == nil)
    }

    @Test func restrictedAndBlockedThreadsKeepTheServerFooterAndTheSameHeaderEligibility() throws {
        let expected: [(String, String, ChatPeerHeader.Action)] = [
            ("messages.read.player.peer-you-blocked.json", "You blocked Alex Rivera. You can’t message, book or invite each other.", .provider(slug: alexSlug)),
            ("messages.read.player.peer-coach-blocked-you.json", "You can’t message Alex Rivera.", .provider(slug: alexSlug)),
            ("messages.read.coach.peer-cant-message.json", "You can’t message Maya Chen.", .inert),
            ("messages.read.hitter.peer-pair-cross-block.json", "You can’t message Alex Rivera.", .provider(slug: alexSlug)),
        ]
        for (file, footer, wanted) in expected {
            let read = try conversation(file)
            guard case .restricted(let text) = DirectChat.footer(read.thread) else { Issue.record("\(file) should keep the restricted footer"); continue }
            #expect(text == footer, "\(file)")
            #expect(action(read.thread) == wanted, "\(file)")
            #expect(ChatPeerHeader.shows(read.thread, loaded: scope, current: scope), "\(file)")
        }
        let open = try conversation("messages.read.player.peer-direct.json").thread
        let blocked = try conversation("messages.read.player.peer-you-blocked.json").thread
        #expect(action(open) == action(blocked))
    }

    @Test func aMalformedPeerNeverBreaksTheThreadAndEveryOtherFieldIsUnchanged() throws {
        let base = try rawThread("messages.read.player.peer-direct.json")
        let baseline = try decodeThread(base)
        #expect(baseline.peer != nil)
        func variant(_ peer: Any?) throws -> Conversation.Thread {
            var copy = base
            if let peer { copy["peer"] = peer } else { copy.removeValue(forKey: "peer") }
            return try decodeThread(copy)
        }
        func sameButPeer(_ other: Conversation.Thread) -> Bool {
            other.id == baseline.id && other.title == baseline.title && other.kind == baseline.kind && other.subtitle == baseline.subtitle && other.muted == baseline.muted && other.coach == baseline.coach && other.cantSend == baseline.cantSend
        }
        let unusable: [Any?] = [nil, NSNull(), "alex", 7, true, [1, 2], [String: Any](), ["shownAs": "real"], ["label": 5], ["label": NSNull()], ["label": ["x": 1]]]
        for peer in unusable {
            let decoded = try variant(peer)
            #expect(decoded.peer == nil && sameButPeer(decoded), "\(String(describing: peer))")
        }
        let tolerant = try variant(["label": "Alex Rivera", "photoUrl": 5, "shownAs": "future", "profile": ["type": "family", "playerId": "p"], "extra": ["x": 1]])
        #expect(tolerant.peer == ChatPeer(label: "Alex Rivera", photoUrl: nil, shownAs: nil, profile: nil) && sameButPeer(tolerant))
        for bad in [["type": "provider"], ["type": "person"], ["type": "provider", "slug": 5], ["type": "crew", "slug": "x"], [String: Any]()] as [[String: Any]] {
            let decoded = try variant(["label": "Alex Rivera", "shownAs": "real", "profile": bad])
            #expect(decoded.peer == ChatPeer(label: "Alex Rivera", photoUrl: nil, shownAs: .real, profile: nil), "\(bad)")
        }
        for badShown in ["Real", "ALIAS", "future", 1, true] as [Any] {
            #expect(try variant(["label": "Alex Rivera", "shownAs": badShown]).peer?.shownAs == nil)
        }
        for key in ["id", "title", "kind"] {
            var copy = base
            copy.removeValue(forKey: key)
            #expect(throws: (any Error).self) { _ = try decodeThread(copy) }
        }
    }

    @Test func aPeerNeverReplacesOrLeaksIntoTheTitleKindOrSendRestriction() throws {
        var base = try rawThread("messages.read.player.peer-direct.json")
        base["peer"] = ["label": "Someone Else", "shownAs": "real", "kind": "pair", "cantSend": "injected", "title": "Peer Title", "id": "cnv_peer", "profile": ["type": "provider", "slug": "other-coach"]] as [String: Any]
        let decoded = try decodeThread(base)
        #expect(decoded.title == "Alex Rivera" && decoded.kind == "direct" && decoded.cantSend == nil && decoded.id != "cnv_peer")
        #expect(decoded.peer?.label == "Someone Else" && decoded.peer?.profile == .provider(slug: "other-coach"))
        #expect(action(decoded) == .provider(slug: "other-coach"))
    }

    private static let appFolder: String? = {
        if let path = ProcessInfo.processInfo.environment["VK_APP_SOURCES"] { return path }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate.path : nil
    }()

    @Test(.enabled(if: ChatPeerHeaderTests.appFolder != nil))
    func theRealScreenAddsOneLeadingHeaderItemForOneToOneOnlyAndKeepsBackMoreAndTheOtherAvatars() throws {
        let root = try #require(Self.appFolder)
        let screen = try String(contentsOfFile: root + "/InboxScreens.swift", encoding: .utf8)
        #expect(screen.components(separatedBy: "placement: .topBarLeading").count - 1 == 6, "one leading cluster per surface across the three SDK branches")
        #expect(screen.components(separatedBy: "leadingCluster(thread: conversation.thread)").count - 1 == 3)
        #expect(screen.components(separatedBy: "ToolbarItem(placement: .topBarLeading) { backButton }").count - 1 == 3, "the group surface leads with back")
        #expect(screen.components(separatedBy: ".sharedBackgroundVisibility(.hidden)").count - 1 == 3, "leading and trailing clusters both hide the iOS 26 glass")
        let item = try #require(screen.range(of: "ToolbarItem(placement: .topBarLeading) { leadingCluster(thread: conversation.thread) }"))
        let shows = try #require(screen.range(of: "if ChatPeerHeader.shows(thread, loaded: loadedContext, current: currentContext()) {"))
        let more = try #require(screen.range(of: "trailingCluster(thread: conversation.thread)"))
        #expect(item.lowerBound < more.lowerBound)
        #expect(screen.contains(".navigationBarBackButtonHidden(true)") && screen.contains(".accessibilityLabel(\"Back\")") && !screen.contains(".topBarLeading) { Button"))
        #expect(screen.contains("Button { menuOpen = true } label: { Image(systemName: \"ellipsis\")") && screen.contains(".accessibilityLabel(\"More\").accessibilityIdentifier(\"direct.menu\")"))
        let start = try #require(screen.range(of: "private func activatePeer() {"))
        let tail = String(screen[start.upperBound...])
        let body = String(tail[..<(try #require(tail.range(of: "\n    }\n")).lowerBound)])
        for needle in ["let tapContext = currentContext()", "ChatPeerHeader.action(conversation.thread, loaded: loadedContext, current: tapContext, actionable: readSucceeded)", "guard tapContext.accepts(currentContext()) else { return }", "navigator.open(.provider(slug: slug), isProvider: session.account?.isProvider ?? false)"] {
            #expect(body.contains(needle), "\(needle)")
        }
        #expect(!body.contains(".person") && !body.contains("family") && !body.contains("crew") && !body.contains("title") && !body.contains("username"))
        let faceStart = try #require(screen.range(of: "private func peerFace(_ picture: Avatar, thread: Conversation.Thread, current: GroupContext) -> some View {"))
        let faceBody = String(screen[faceStart.upperBound...].prefix(900))
        #expect(faceBody.contains("if ChatPeerHeader.isTappable(thread, loaded: loadedContext, current: current, actionable: readSucceeded) {"))
        #expect(faceBody.contains("picture.frame(minWidth: 44, minHeight: 44).accessibilityHidden(true)"))
        #expect(faceBody.contains("ChatPeerHeader.accessibilityLabel(thread, loaded: loadedContext, current: current, actionable: readSucceeded)"))
        let avatarStart = try #require(screen.range(of: "private func peerAvatar(_ thread: Conversation.Thread) -> some View {"))
        let avatarBody = String(screen[avatarStart.upperBound...].prefix(700))
        #expect(avatarBody.contains("Avatar(name: name, photoUrl: nil, size: 36)") && avatarBody.contains("Avatar(name: name, photoUrl: url, size: 36)"), "the header avatar is 36pt")
        #expect(screen.contains("private func face(_ picture: Avatar, message: ChatMessage, threadKind: String, current: GroupContext) -> some View {"))
        #expect(screen.components(separatedBy: "GroupContext.live(").count - 1 == 2 && !screen.contains("GroupContext(userId: session.account"))
        #expect(screen.components(separatedBy: "func liveContext()").count - 1 == 1 && screen.contains("private func liveContext() -> GroupContext {\n        GroupContext.live(userId: session.account?.userId, threadId: threadId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)\n    }"), "the sixth site is the one DirectSettingsScreen.liveContext() helper")
    }
}
