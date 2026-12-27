import Foundation
import Testing
@testable import VamoKit

struct DirectIdentityTests {
    private func thread(_ kind: String = "direct", title: String = "Alex Rivera", subtitle: String? = nil, username: String? = nil) -> Conversation.Thread {
        Conversation.Thread(id: "c", title: title, kind: kind, subtitle: subtitle, username: username)
    }

    @Test func theIdentityIsTheNameOverTheAuthorizedHandleForBothOneToOneKinds() {
        for kind in ["direct", "pair"] {
            #expect(DirectChat.identity(thread(kind, username: "alexrivera")) == DirectChat.Identity(name: "Alex Rivera", handle: "@alexrivera"))
        }
    }

    @Test func aMissingOrBlankHandleLeavesTheNameAloneAndNothingIsInvented() {
        #expect(DirectChat.identity(thread(username: nil)) == DirectChat.Identity(name: "Alex Rivera", handle: nil))
        #expect(DirectChat.identity(thread(username: "   ")) == DirectChat.Identity(name: "Alex Rivera", handle: nil))
        #expect(DirectChat.identity(thread(username: "")) == DirectChat.Identity(name: "Alex Rivera", handle: nil))
    }

    @Test func theServersOwnSubtitleWinsOverTheHandleLikeWebAndNamesAreTrimmed() {
        #expect(DirectChat.identity(thread(title: "  Alex Rivera ", subtitle: " Coach ", username: "alexrivera")) == DirectChat.Identity(name: "Alex Rivera", handle: "Coach"))
        #expect(DirectChat.identity(thread(title: "   ", username: "alexrivera")) == nil)
    }

    @Test func groupsAndUnknownKindsHaveNoOneToOneIdentity() {
        for kind in ["offering", "event", "group", "mystery", ""] { #expect(DirectChat.identity(thread(kind, username: "alexrivera")) == nil) }
    }

    @Test func theThreadWireDecodesOnlyAStringUsername() throws {
        func decode(_ extra: String) throws -> Conversation.Thread {
            try VamoJSON.decoder().decode(Conversation.self, from: Data(#"{"thread":{"id":"c","title":"T","kind":"direct"\#(extra)},"messages":[]}"#.utf8)).thread
        }
        #expect(try decode(#","username":"alexrivera""#).username == "alexrivera")
        #expect(try decode(#","username":null"#).username == nil && (try decode("").username == nil))
        #expect(try decode(#","username":5"#).username == nil && (try decode(#","username":true"#).username == nil))
    }

    private static let inbox: String = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent("InboxScreens.swift")
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }()

    @Test(.enabled(if: !DirectIdentityTests.inbox.isEmpty)) func theMainThreadToolbarShowsTheIdentityAndKeepsTheProviderOnlyPortraitAndTheExistingMenu() {
        let inbox = Self.inbox
        for token in ["ToolbarItem(placement: .topBarLeading) { leadingCluster(thread: conversation.thread) }", "private func leadingCluster(thread: Conversation.Thread) -> some View {", "if ChatPeerHeader.shows(thread, loaded: loadedContext, current: currentContext()) {", "if let identity = DirectChat.identity(thread) {",
                      "Text(handle).font(.caption).foregroundStyle(EP.text(.secondary, on: .green)).lineLimit(1).truncationMode(.tail).accessibilityIdentifier(\"conversation.handle\")",
                      ".accessibilityIdentifier(\"conversation.identity\")", "ToolbarItem(placement: .principal) { GroupTitleView(header: header) }",
                      ".navigationTitle(DirectChat.isOneToOne(conversation.thread) ? \"\" : (GroupChat.header(conversation.thread)?.title ?? conversation.thread.displayTitle))"] {
            #expect(inbox.contains(token), "\(token)")
        }
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 2, "the conversation and Direct Settings each read who is signed in, once")
        let title = inbox.components(separatedBy: "private struct DirectTitleView: View {")[1].components(separatedBy: "private struct GroupTitleView: View {")[0]
        #expect(!title.contains("Button") && !title.contains("NavigationLink") && !title.contains("onTapGesture") && !title.contains("session"))
    }
}
