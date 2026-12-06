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
        #expect(ChatList.mePrefix == "Me: " && ChatRowCopy.me == "Me")
        #expect(ChatProfileTap.ownFace(Self.message(mine: true, name: " "), threadKind: "direct") == .generated(name: "Me"))
    }

    @Test(.enabled(if: ChatOwnLabelTests.appSources != nil)) func theOwnDirectBubbleRendersNoLabelAndKeepsAlignmentTimestampAndFace() {
        let inbox = Self.source("InboxScreens.swift")
        let direct = Self.section(of: inbox, from: "    private func directBubble(", to: "    @ViewBuilder\n    private func ownFace(")
        #expect(!direct.isEmpty)
        #expect(direct.contains("if let author = ChatRowCopy.author(message) { Text(author).chatAuthorLook(mine: message.mine) }"))
        #expect(!direct.contains("ChatRowCopy.me") && !direct.contains("Text(ChatRowCopy"))
        #expect(direct.contains("VStack(alignment: message.mine ? .trailing : .leading, spacing: 2) {"))
        #expect(direct.contains("Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(ChatMutedStyle())"))
        #expect(direct.contains("if message.mine { ownFace(message, threadKind: threadKind) }") && direct.contains("if !message.mine { avatar(message, threadKind: threadKind) }"))
        #expect(direct.contains(".chatBubbleLook(mine: message.mine)") && direct.contains("bubbleContent(message)"))
    }

    @Test(.enabled(if: ChatOwnLabelTests.appSources != nil)) func theOwnGroupBubbleRendersNoLabelAndTheIncomingAuthorLineIsUnchanged() {
        let inbox = Self.source("InboxScreens.swift")
        let body = Self.section(of: inbox, from: "    private func groupBubbleBody(", to: "    @ViewBuilder\n    private func groupOwnFace(")
        #expect(body.contains("bubbleContent(message)") && !body.contains("Text(") && !body.contains("ChatRowCopy") && !body.contains("message.mine"))
        let bubble = Self.section(of: inbox, from: "    private func bubble(_ message: ChatMessage, threadKind: String) -> some View {", to: "    @ViewBuilder\n    private func groupRow(")
        #expect(bubble.contains("if !message.mine { Text(message.senderName).font(.caption).foregroundStyle(ChatMutedStyle()) }") && bubble.components(separatedBy: "Text(message.senderName)").count - 1 == 1)
        #expect(bubble.contains("groupBubbleBody(message)") && bubble.contains(".chatBubbleOrAnnouncementLook(mine: message.mine, announcement: message.isAnnouncement)"))
        #expect(bubble.contains("Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(ChatMutedStyle())"))
        #expect(bubble.contains("if message.mine { groupOwnFace(message, threadKind: threadKind) }") && bubble.contains("VStack(alignment: message.mine ? .trailing : .leading, spacing: 2) {"))
    }

    @Test(.enabled(if: ChatOwnLabelTests.appSources != nil)) func noScreenFileStillRendersMeAndTheAnnouncementLabelIsUntouched() throws {
        #expect(!Self.source("InboxScreens.swift").contains("ChatRowCopy.me"))
        var kit = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { kit.deleteLastPathComponent() }
        let rows = try String(contentsOf: kit.appendingPathComponent("Sources/VamoKit/ChatRows.swift"), encoding: .utf8)
        #expect(rows.components(separatedBy: "ChatRowCopy.me").count - 1 == 2, "only the two avatar-name fallbacks keep the word")
        #expect(Self.source("InboxScreens.swift").contains("AnnouncementLabel()"))
    }
}
