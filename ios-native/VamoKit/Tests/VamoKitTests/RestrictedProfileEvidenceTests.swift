import Foundation
import Testing
@testable import VamoKit

struct RestrictedProfileEvidenceTests {
    private let scope = GroupContext(userId: "usr_viewer", threadId: "cnv_1", signInGeneration: 1)

    private struct Case {
        let file: String
        let kind: String
        let footer: String?
        let incomingProfile: ChatProfileTarget
        let incomingName: String
    }

    private let alex = ChatProfileTarget.provider(slug: "alex-rivera")
    private let sam = ChatProfileTarget.provider(slug: "sam-okafor")

    private var cases: [Case] {
        [
            Case(file: "messages.read.player.contract-direct-open.json", kind: "direct", footer: nil, incomingProfile: alex, incomingName: "Alex Rivera"),
            Case(file: "messages.read.player.contract-you-blocked.json", kind: "direct", footer: "You blocked Alex Rivera. You can’t message, book or invite each other.", incomingProfile: alex, incomingName: "Alex Rivera"),
            Case(file: "messages.read.player.contract-coach-blocked-you.json", kind: "direct", footer: "You can’t message Alex Rivera.", incomingProfile: alex, incomingName: "Alex Rivera"),
            Case(file: "messages.read.coach.contract-pair-open.json", kind: "pair", footer: nil, incomingProfile: sam, incomingName: "Sam Okafor"),
            Case(file: "messages.read.hitter.contract-pair-open.json", kind: "pair", footer: nil, incomingProfile: alex, incomingName: "Alex Rivera"),
            Case(file: "messages.read.coach.contract-pair-you-blocked.json", kind: "pair", footer: "You blocked Sam Okafor. You can’t message, book or invite each other.", incomingProfile: sam, incomingName: "Sam Okafor"),
            Case(file: "messages.read.hitter.contract-pair-cant-message.json", kind: "pair", footer: "You can’t message Alex Rivera.", incomingProfile: alex, incomingName: "Alex Rivera"),
            Case(file: "messages.read.coach.contract-pair-cross-block.json", kind: "pair", footer: "You can’t message Sam Okafor.", incomingProfile: sam, incomingName: "Sam Okafor"),
            Case(file: "messages.read.hitter.contract-pair-cross-block.json", kind: "pair", footer: "You can’t message Alex Rivera.", incomingProfile: alex, incomingName: "Alex Rivera"),
            Case(file: "messages.read.coach.contract-pair-reopened.json", kind: "pair", footer: nil, incomingProfile: sam, incomingName: "Sam Okafor"),
        ]
    }

    private func read(_ file: String) throws -> Conversation {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)").data, as: Conversation.self)
    }

    private func action(_ message: ChatMessage, _ kind: String, actionable: Bool = true) -> ChatProfileTap.Action {
        ChatProfileTap.action(message, threadKind: kind, loaded: scope, current: scope, actionable: actionable)
    }

    @Test func theCurrentServerStillReturnsRealSenderMetadataAndAProviderTargetInEveryRestrictedOneToOnePayload() throws {
        for item in cases {
            let conversation = try read(item.file)
            #expect(conversation.thread.kind == item.kind, "\(item.file)")
            switch (DirectChat.footer(conversation.thread), item.footer) {
            case (.composer, nil): break
            case (.restricted(let text), let expected?): #expect(text == expected, "\(item.file)")
            default: Issue.record("footer mismatch for \(item.file)")
            }
            let incoming = conversation.messages.filter { $0.kind == "text" && !$0.mine }
            #expect(!incoming.isEmpty, "\(item.file)")
            for message in incoming {
                #expect(message.senderShownAs == .real && message.senderProfile == item.incomingProfile && message.senderName == item.incomingName, "\(item.file)")
                #expect(message.senderPhotoUrl == nil, "\(item.file)")
            }
        }
    }

    @Test func profileTapEligibilityIsTheSameForRestrictedAndOpenThreadsAndNeverDependsOnTheSendRestriction() throws {
        for item in cases {
            let conversation = try read(item.file)
            for message in conversation.messages {
                let incomingText = message.kind == "text" && !message.mine
                if incomingText {
                    #expect(action(message, item.kind) == .provider(slug: item.incomingProfile == alex ? "alex-rivera" : "sam-okafor"), "\(item.file)")
                    #expect(ChatProfileTap.accessibilityLabel(message, threadKind: item.kind, loaded: scope, current: scope, actionable: true) == "Open profile for \(item.incomingName)", "\(item.file)")
                } else {
                    #expect(action(message, item.kind) == .inert, "\(item.file)")
                    #expect(ChatProfileTap.accessibilityLabel(message, threadKind: item.kind, loaded: scope, current: scope, actionable: true) == nil, "\(item.file)")
                }
            }
        }
        let open = try read("messages.read.coach.contract-pair-open.json")
        let crossBlocked = try read("messages.read.coach.contract-pair-cross-block.json")
        let openActions = open.messages.map { action($0, "pair") }
        let blockedActions = crossBlocked.messages.map { action($0, "pair") }
        #expect(openActions == blockedActions)
        #expect(openActions.contains(.provider(slug: "sam-okafor")))
    }

    @Test func aCoachReadingAClientInADirectThreadKeepsAnInertPersonTargetInOpenAndRestrictedThreads() throws {
        for file in ["messages.read.coach.contract-direct-open.json", "messages.read.coach.contract-cant-message.json", "messages.read.coach.contract-you-blocked-direct.json"] {
            let conversation = try read(file)
            let incoming = conversation.messages.filter { $0.kind == "text" && !$0.mine }
            #expect(!incoming.isEmpty, "\(file)")
            for message in incoming {
                guard case .person? = message.senderProfile else { Issue.record("\(file) expected a person target"); continue }
                #expect(message.senderShownAs == .real && action(message, "direct") == .inert, "\(file)")
                #expect(ChatProfileTap.accessibilityLabel(message, threadKind: "direct", loaded: scope, current: scope, actionable: true) == nil, "\(file)")
            }
            let own = conversation.messages.filter { $0.mine && $0.kind == "text" }
            #expect(own.allSatisfy { action($0, "direct") == .inert }, "\(file)")
        }
    }

    @Test func photoRenderingIsDecidedSeparatelyFromProfileEligibilityAndFallsBackToTheGeneratedAvatar() throws {
        for item in cases {
            let conversation = try read(item.file)
            for message in conversation.messages where message.kind == "text" && !message.mine {
                #expect(ChatProfileTap.face(message, threadKind: item.kind, loaded: scope, current: scope) == .generated(name: item.incomingName), "\(item.file)")
                let supplied = ChatMessage(id: message.id, senderName: message.senderName, body: message.body, createdAt: message.createdAt, mine: message.mine, kind: message.kind,
                                           senderPhotoUrl: "/api/photos/synthetic", senderShownAs: message.senderShownAs, senderProfile: message.senderProfile)
                #expect(ChatProfileTap.face(supplied, threadKind: item.kind, loaded: scope, current: scope) == .photo(name: item.incomingName, url: "/api/photos/synthetic"), "\(item.file)")
                #expect(action(supplied, item.kind) == action(message, item.kind), "\(item.file)")
                let unknown = ChatMessage(id: message.id, senderName: message.senderName, body: message.body, createdAt: message.createdAt, mine: message.mine, kind: message.kind,
                                          senderPhotoUrl: "/api/photos/synthetic", senderShownAs: nil, senderProfile: message.senderProfile)
                #expect(ChatProfileTap.face(unknown, threadKind: item.kind, loaded: scope, current: scope) == .generated(name: item.incomingName), "\(item.file)")
                #expect(action(unknown, item.kind) == .inert, "\(item.file)")
                let person = ChatMessage(id: message.id, senderName: message.senderName, body: message.body, createdAt: message.createdAt, mine: message.mine, kind: message.kind,
                                         senderPhotoUrl: "/api/photos/synthetic", senderShownAs: .real, senderProfile: .person(playerId: "ply_1"))
                #expect(ChatProfileTap.face(person, threadKind: item.kind, loaded: scope, current: scope) == .photo(name: item.incomingName, url: "/api/photos/synthetic"))
                #expect(action(person, item.kind) == .inert)
            }
        }
        let wrongScope = GroupContext(userId: "usr_viewer", threadId: "cnv_1", signInGeneration: 2)
        let sample = try #require(try read("messages.read.player.contract-you-blocked.json").messages.first { $0.kind == "text" && !$0.mine })
        let withPhoto = ChatMessage(id: sample.id, senderName: sample.senderName, body: sample.body, createdAt: sample.createdAt, mine: false, kind: sample.kind,
                                    senderPhotoUrl: "/api/photos/synthetic", senderShownAs: .real, senderProfile: sample.senderProfile)
        #expect(ChatProfileTap.face(withPhoto, threadKind: "direct", loaded: scope, current: wrongScope) == .none)
        #expect(ChatProfileTap.face(withPhoto, threadKind: "direct", loaded: nil, current: scope) == .none)
    }

    @Test func theVoiceOverLabelIsOpenProfileForTheShownNameOnlyForActionableOneToOneAvatarsAndGroupLabelsAreUnchanged() throws {
        let provider = ChatMessage(id: "m", senderName: "Alex Rivera", body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: "text", senderPhotoUrl: nil, senderShownAs: .real, senderProfile: alex)
        let alias = ChatMessage(id: "m", senderName: "Breezy Jackrabbit", body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: "text", senderPhotoUrl: nil, senderShownAs: .alias, senderProfile: nil)
        func label(_ message: ChatMessage, _ kind: String, actionable: Bool = true) -> String? {
            ChatProfileTap.accessibilityLabel(message, threadKind: kind, loaded: scope, current: scope, actionable: actionable)
        }
        #expect(label(provider, "direct") == "Open profile for Alex Rivera" && label(provider, "pair") == "Open profile for Alex Rivera")
        #expect(label(provider, "offering") == "Alex Rivera" && label(provider, "event") == "Alex Rivera" && label(provider, "group") == "Alex Rivera")
        #expect(label(alias, "offering") == "Breezy Jackrabbit")
        #expect(label(alias, "direct") == nil && label(alias, "pair") == nil)
        #expect(label(provider, "direct", actionable: false) == nil && label(provider, "mystery") == nil && label(provider, "") == nil)
        let blank = ChatMessage(id: "m", senderName: "  ", body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: "text", senderPhotoUrl: nil, senderShownAs: .real, senderProfile: alex)
        #expect(label(blank, "direct") == nil && label(blank, "pair") == nil)
        let padded = ChatMessage(id: "m", senderName: "  Alex Rivera ", body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: "text", senderPhotoUrl: nil, senderShownAs: .real, senderProfile: alex)
        #expect(label(padded, "direct") == "Open profile for Alex Rivera" && label(padded, "pair") == "Open profile for Alex Rivera")
        for kind in ["offering", "event", "group"] {
            #expect(label(blank, kind) == "  ", "\(kind)")
            #expect(label(padded, kind) == "  Alex Rivera ", "\(kind)")
            #expect(ChatProfileTap.action(blank, threadKind: kind, loaded: scope, current: scope, actionable: true) == .provider(slug: "alex-rivera"), "\(kind)")
            #expect(ChatProfileTap.action(padded, threadKind: kind, loaded: scope, current: scope, actionable: true) == .provider(slug: "alex-rivera"), "\(kind)")
        }
        let paddedAlias = ChatMessage(id: "m", senderName: "  Breezy Jackrabbit ", body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: "text", senderPhotoUrl: nil, senderShownAs: .alias, senderProfile: nil)
        #expect(label(paddedAlias, "offering") == "  Breezy Jackrabbit ")
        #expect(ChatProfileTap.action(paddedAlias, threadKind: "offering", loaded: scope, current: scope, actionable: true) == .aliasCard(name: "Breezy Jackrabbit"))
        let blankAlias = ChatMessage(id: "m", senderName: "  ", body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: "text", senderPhotoUrl: nil, senderShownAs: .alias, senderProfile: nil)
        #expect(label(blankAlias, "offering") == nil)
        for kind in ["direct", "pair", "offering"] {
            #expect(label(ChatMessage(id: "m", senderName: "Alex Rivera", body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: true, kind: "text", senderPhotoUrl: nil, senderShownAs: .real, senderProfile: alex), kind) == nil)
            #expect(label(ChatMessage(id: "m", senderName: "Alex Rivera", body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: "system", senderPhotoUrl: nil, senderShownAs: nil, senderProfile: nil), kind) == nil)
        }
    }

    private static let appFolder: String? = {
        if let path = ProcessInfo.processInfo.environment["VK_APP_SOURCES"] { return path }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate.path : nil
    }()

    @Test(.enabled(if: RestrictedProfileEvidenceTests.appFolder != nil))
    func theRealScreenUsesTheOneToOneLabelOnlyOnTappableAvatarsAndTheAvatarViewFallsBackToItsGeneratedPlaceholder() throws {
        let root = try #require(Self.appFolder)
        let screen = try String(contentsOfFile: root + "/InboxScreens.swift", encoding: .utf8)
        let me = try String(contentsOfFile: root + "/MeScreen.swift", encoding: .utf8)
        let faceStart = try #require(screen.range(of: "private func face(_ picture: Avatar, message: ChatMessage, threadKind: String, current: GroupContext) -> some View {"))
        let faceBody = String(screen[faceStart.upperBound...].prefix(1100))
        let tappable = try #require(faceBody.range(of: "if ChatProfileTap.isTappable(message, threadKind: threadKind, loaded: loadedContext, current: current, actionable: readSucceeded) {"))
        let label = try #require(faceBody.range(of: ".accessibilityLabel(ChatProfileTap.accessibilityLabel(message, threadKind: threadKind, loaded: loadedContext, current: current, actionable: readSucceeded) ?? message.senderName)"))
        let hidden = try #require(faceBody.range(of: "picture.frame(minWidth: 44, minHeight: 44).accessibilityHidden(true)"))
        #expect(tappable.lowerBound < label.lowerBound && label.lowerBound < hidden.lowerBound)
        #expect(!faceBody.contains(".accessibilityLabel(message.senderName)"))
        #expect(me.contains("if let url, let image = shown(for: url) {\n                Image(uiImage: image).resizable().scaledToFill().frame(width: size, height: size).clipped()\n            } else {\n                placeholder.frame(width: size, height: size)\n            }"))
        #expect(me.contains("private var placeholder: some View {") && me.contains("Text(initials)"))
    }
}
