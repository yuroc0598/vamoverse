import Foundation
import Testing
@testable import VamoKit

struct GroupUpdateRowTests {
    private static let la = TimeZone(identifier: "America/Los_Angeles")!

    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate : nil
    }()

    private static func inbox() -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("InboxScreens.swift"), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private func date(_ iso: String) -> Date { ISO8601DateFormatter().date(from: iso)! }

    private func groupUpdate(_ kind: String) -> ChatMessage {
        ChatMessage(id: "msg_update", senderName: "", body: "Alex moved Saturday’s 3.5 Doubles Clinic from 6 PM to 7 PM.", createdAt: date("2026-12-06T22:00:00Z"), mine: false,
                    kind: "system", updateKind: kind, updateTitle: "Lesson moved")
    }

    @Test func everyProjectedSystemRowIsTheNeutralLineAndNothingElseChanges() {
        #expect(GroupRowStyle.of(kind: "system") == .neutralLine)
        for kind in ["text", nil, "update", "announcement", "", "System"] as [String?] { #expect(GroupRowStyle.of(kind: kind) == .bubble, "\(kind ?? "nil")") }
    }

    @Test func typedGroupUpdatesAreNeutralAndTextAnnouncementAliasAndOwnRowsStayBubbles() {
        for kind in ["lesson_moved", "court_changed", "lesson_cancelled", "camp_day_cancelled", "camp_day_plan"] {
            let row = groupUpdate(kind)
            #expect(GroupRowStyle.of(kind: row.kind) == .neutralLine, "\(kind)")
            #expect(row.senderName.isEmpty && row.senderPhotoUrl == nil && row.senderShownAs == nil && row.senderProfile == nil && !row.mine && !row.isAnnouncement && row.updateAction == nil, "\(kind)")
        }
        let member = ChatMessage(id: "m1", senderName: "Maya Chen", body: "See you there", createdAt: date("2026-12-06T22:05:00Z"), mine: false, kind: "text", senderShownAs: .real)
        let alias = ChatMessage(id: "m2", senderName: "Member", body: "Same", createdAt: date("2026-12-06T22:06:00Z"), mine: false, kind: "text", senderShownAs: .alias)
        let own = ChatMessage(id: "m3", senderName: "Alex Rivera", body: "Bring water", createdAt: date("2026-12-06T22:07:00Z"), mine: true, kind: "text", senderShownAs: .real)
        let announcement = ChatMessage(id: "m4", senderName: "Alex Rivera", body: "Court change", createdAt: date("2026-12-06T22:08:00Z"), mine: true, kind: "text", isAnnouncement: true)
        for row in [member, alias, own, announcement] { #expect(GroupRowStyle.of(kind: row.kind) == .bubble, "\(row.id)") }
    }

    @Test func theNeutralLineShowsTheRowsOwnStoredTimeInTheViewersZone() {
        let calendar = ChatMessageTime.calendar(Self.la)
        let row = groupUpdate("lesson_moved")
        #expect(ChatMessageTime.text(row.createdAt, now: row.createdAt, calendar: calendar) == "2:00 PM")
        #expect(String(row.displayText.characters) == row.body)
    }

    @Test(.enabled(if: GroupUpdateRowTests.appSources != nil)) func onlyTheGroupBranchDispatchesAndTheNeutralLineIsInertTextPlusTime() {
        let inbox = Self.inbox()
        #expect(inbox.contains("if DirectChat.isOneToOne(conversation.thread) {\n                                    ForEach(directRows(conversation)) { directRow($0, threadKind: conversation.thread.kind) }\n                                } else {\n                                    ForEach(conversation.messages) { groupRow($0, threadKind: conversation.thread.kind) }"))
        let dispatch = Self.section(of: inbox, from: "    private func groupRow(", to: "    private func groupNeutralLine(")
        #expect(dispatch.contains("switch GroupRowStyle.of(kind: message.kind) {\n        case .neutralLine: groupNeutralLine(message)\n        case .bubble: bubble(message, threadKind: threadKind)\n        }"))
        let line = Self.section(of: inbox, from: "    private func groupNeutralLine(", to: "    @ViewBuilder\n    private func groupBubbleBody(")
        #expect(line.contains("Text(message.displayText).font(.footnote).multilineTextAlignment(.center).foregroundStyle(ChatMutedStyle())"))
        #expect(line.contains("Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(ChatMutedStyle())"))
        #expect(line.contains(".frame(maxWidth: .infinity)\n        .accessibilityElement(children: .combine)"))
        for token in ["Button", "Avatar", "contextMenu", "pinMenu", "AnnouncementLabel", "chatBubble", "senderName", "ChatRowCopy", "Image(", "navigationDestination", "updateAction", "directSystemLine", "background(", "overlay("] {
            #expect(!line.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: GroupUpdateRowTests.appSources != nil)) func theBubblePathTheDirectRowsAndTheirSystemLineAreUnchanged() {
        let inbox = Self.inbox()
        let bubble = Self.section(of: inbox, from: "    private func bubble(_ message: ChatMessage, threadKind: String) -> some View {", to: "    @ViewBuilder\n    private func groupRow(")
        for token in ["if ChatProfileTap.showsAvatar(message, threadKind: threadKind) { avatar(message, threadKind: threadKind) }", "if !message.mine { Text(message.senderName).font(.caption).foregroundStyle(ChatMutedStyle()) }",
                      "groupBubbleBody(message)", ".chatBubbleOrAnnouncementLook(mine: message.mine, announcement: message.isAnnouncement)", ".contextMenu { pinMenu(message) }",
                      "if message.mine { groupOwnFace(message, threadKind: threadKind) }"] {
            #expect(bubble.contains(token), "\(token)")
        }
        #expect(inbox.contains("if message.kind == \"text\" { directBubble(message, threadKind: threadKind) } else { directSystemLine(message) }"))
        #expect(inbox.contains("if open { ForEach(run.messages) { directSystemLine($0) } }"))
        #expect(inbox.contains("if let action = message.updateAction, let link = ChatRowCopy.actionLink(message) {"))
    }
}
