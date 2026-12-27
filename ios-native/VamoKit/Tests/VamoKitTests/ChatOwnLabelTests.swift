import Foundation
import Testing
@testable import VamoKit

struct ChatOwnLabelTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private static func message(mine: Bool, name: String, kind: String = "text") -> ChatMessage {
        ChatMessage(id: "m", senderName: name, body: "b", createdAt: Date(), mine: mine, kind: kind)
    }

    @Test func ownMessagesHaveNoAuthorLabelAndIncomingKeepTheTrimmedSenderName() {
        for name in ["Maya Chen", "", "  "] { #expect(ChatRowCopy.author(Self.message(mine: true, name: name)) == nil) }
        #expect(ChatRowCopy.author(Self.message(mine: true, name: "Maya Chen", kind: "system")) == nil)
        #expect(ChatRowCopy.author(Self.message(mine: false, name: "  Alex Rivera ")) == "Alex Rivera")
        #expect(ChatRowCopy.author(Self.message(mine: false, name: "")) == "")
    }

    @Test func theListPreviewPrefixAndTheAvatarNameFallbackKeepTheirMe() {
        #expect(ChatList.mePrefix == "You: " && ChatRowCopy.me == "Me")
        #expect(ChatProfileTap.ownFace(Self.message(mine: true, name: " "), threadKind: "direct") == .generated(name: "Me"))
    }

    @Test(.enabled(if: ChatOwnLabelTests.appSources != nil)) func theOwnDirectBubbleRendersNoLabelAndKeepsAlignmentTimestampAndFace() {
        let inbox = Self.source("InboxScreens.swift")
        let direct = Self.section(of: inbox, from: "    private func directBubble(", to: "    @ViewBuilder\n    private func bubbleContent(")
        #expect(!direct.isEmpty)
        #expect(direct.contains("if let author = ChatRowCopy.author(message) { Text(author).chatAuthorLook(mine: message.mine) }"))
        #expect(!direct.contains("ChatRowCopy.me") && !direct.contains("Text(ChatRowCopy"))
        #expect(direct.contains("VStack(alignment: message.mine ? .trailing : .leading, spacing: 2) {"))
        #expect(direct.contains("Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(EP.ink)"))
        #expect(!direct.contains("ownFace(message, threadKind: threadKind)") && direct.contains("if !message.mine { avatar(message, threadKind: threadKind) }"), "direct threads show no own avatar")
        #expect(direct.contains("ChatBubbleOrEditingLook(mine: message.mine, announcement: false") && direct.contains("bubbleContent(message)"))
        let looks = Self.source("MessageActionMenu.swift")
        #expect(looks.contains("content.modifier(ChatBubbleOrAnnouncementLook(mine: mine, announcement: true))"))
    }

    @Test(.enabled(if: ChatOwnLabelTests.appSources != nil)) func theOwnGroupBubbleRendersNoLabelAndTheIncomingAuthorLineIsInk() {
        let inbox = Self.source("InboxScreens.swift")
        let body = Self.section(of: inbox, from: "    private func groupBubbleBody(", to: "    private func directRows(")
        #expect(body.contains("bubbleContent(message)") && !body.contains("Text(") && !body.contains("ChatRowCopy") && !body.contains("message.mine"))
        let bubble = Self.section(of: inbox, from: "    private func bubble(_ message: ChatMessage, threadKind: String) -> some View {", to: "    @ViewBuilder\n    private func groupRow(")
        #expect(bubble.contains("if !message.mine { Text(ClassChats.authorWithParents(name: message.senderName, parents: message.parentOf)).font(.caption).foregroundStyle(EP.ink) }") && !bubble.contains("Text(message.senderName)"))
        #expect(ClassChats.authorWithParents(name: "Sam Okafor", parents: nil) == "Sam Okafor")
        #expect(bubble.contains("groupBubbleBody(message)") && bubble.contains("ChatBubbleOrEditingLook(mine: message.mine, announcement: message.isAnnouncement"))
        #expect(bubble.contains("ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())") && bubble.contains("BroadcastLine.suffix(message: message, hitter: viewerHitter)"))
        #expect(!bubble.contains("groupOwnFace") && bubble.contains("VStack(alignment: message.mine ? .trailing : .leading, spacing: 2) {"))
    }

    @Test(.enabled(if: ChatOwnLabelTests.appSources != nil)) func noScreenFileStillRendersMeAndTheAnnouncementLabelIsUntouched() throws {
        #expect(!Self.source("InboxScreens.swift").contains("ChatRowCopy.me"))
        var kit = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { kit.deleteLastPathComponent() }
        let rows = try String(contentsOf: kit.appendingPathComponent("Sources/VamoKit/ChatRows.swift"), encoding: .utf8)
        #expect(rows.components(separatedBy: "ChatRowCopy.me").count - 1 == 1, "only the avatar-name fallback keeps the word")
        #expect(Self.source("InboxScreens.swift").contains("AnnouncementLabel()"))
    }
}
