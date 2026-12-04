import Foundation
import Testing
@testable import VamoKit

struct ChatVisualWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("ChatLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("CHAT VISUAL gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func everyChatStyleAppliesInLightOnlyAndEachDarkBranchIsTheOriginalValue() {
        let look = Self.source("ChatLook.swift")
        for token in ["static let rowAvatarSize: CGFloat = 56", "static let rowAvatarCorner: CGFloat = 9", "static let requestCorner: CGFloat = 7", "Color(hex: CalendarPaletteSpec.unread)", "Color(hex: CalendarPaletteSpec.composerIdleBorder)", "static let composerFieldIdentifier = \"conversation.composer\""] {
            #expect(look.contains(token), "\(token)")
        }
        #expect(look.contains("ChatAvatar(thread: thread, size: scheme == .light ? ChatLook.rowAvatarSize : 44, corner: scheme == .light ? ChatLook.rowAvatarCorner : nil)"))
        #expect(look.contains("AvatarClipShape(corner: scheme == .light ? ChatLook.requestCorner : nil).fill(scheme == .light ? CalendarPalette.tint : Color.accentColor.opacity(0.15))"))
        #expect(look.contains("Image(systemName: \"person.2.fill\").foregroundStyle(scheme == .light ? CalendarPalette.accent : Color.accentColor)"))
        #expect(look.contains("Circle().fill(scheme == .light ? ChatLook.unread : Color.accentColor)"))
        #expect(look.contains(".background(scheme == .light ? ChatLook.unread : Color.accentColor, in: Capsule())"))
        #expect(look.contains("content.fontWeight(unread > 0 ? .bold : (scheme == .light ? .semibold : .medium))"))
        #expect(look.contains("content.listRowSeparatorTint(scheme == .light ? CalendarPalette.line : nil)"))
        #expect(look.contains("content.background(scheme == .light ? CalendarPalette.quiet : Color.clear)"))
        #expect(look.contains(".foregroundStyle(mine ? Color.white : (scheme == .light ? CalendarPalette.ink : Color.primary))"))
        #expect(look.contains("if mine { return scheme == .light ? CalendarPalette.accent : Color.accentColor }") && look.contains("return scheme == .light ? CalendarPalette.surface : Color(.secondarySystemBackground)"))
        #expect(look.contains("RoundedRectangle(cornerRadius: 16)") && !look.contains("cornerRadius: 18)\n            .overlay"))
        let field = Self.section(of: look, from: "struct ChatFieldLook: ViewModifier {", to: "struct ChatComposerBarLook")
        #expect(field.contains("let radius: CGFloat = light ? 9 : 18") && field.contains("AnyShapeStyle(HierarchicalShapeStyle.quaternary)") && field.contains(".background(light ? Color(hex: CalendarPaletteSpec.paper) : Color.clear, in: RoundedRectangle(cornerRadius: radius))"))
        #expect(field.contains("let outline: AnyShapeStyle = light ? AnyShapeStyle(focused ? CalendarPalette.accent : ChatLook.composerIdleBorder) : AnyShapeStyle(HierarchicalShapeStyle.quaternary)"))
        #expect(field.contains(".strokeBorder(outline, lineWidth: light && focused ? 2 : 1)"))
        #expect(field.contains("(note.object as? UITextView)?.accessibilityIdentifier == ChatLook.composerFieldIdentifier"))
        #expect(field.contains("UITextView.textDidBeginEditingNotification)) { if Self.isComposer($0) { focused = true } }") && field.contains("UITextView.textDidEndEditingNotification)) { if Self.isComposer($0) { focused = false } }"))
        #expect(!field.contains("fieldBorder") && !look.contains("ChatLook.fieldBorder") && !look.contains("CalendarPaletteSpec.fieldBorder"))
        #expect(!field.contains("text.isEmpty") && !field.contains("draft"))
        #expect(look.contains("scheme == .light ? AnyShapeStyle(CalendarPalette.surface) : AnyShapeStyle(Material.bar)"))
        #expect(look.contains("content.tint(scheme == .light ? CalendarPalette.accent : nil)"))
        #expect(look.contains("if let corner { return RoundedRectangle(cornerRadius: corner, style: .continuous).path(in: rect) }\n        return Circle().path(in: rect)"))
        #expect(look.contains("typealias ChatMutedStyle = CalendarMutedStyle"))
        for (name, text) in Self.allSources() {
            #expect(!text.contains("preferredColorScheme") && !text.contains("overrideUserInterfaceStyle") && !text.contains("UIUserInterfaceStyle"), "\(name)")
        }
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func theNewStylingTouchesOnlyTheChatListThreadAndSharedAvatarAndNeverCalendarGridSheetOrOtherScreens() {
        let tokens = ["chatBadgeLook", "chatNameWeight", "chatListStyle", "chatThumb", "chatThreadBackground", "chatBubbleLook", "chatFieldLook", "chatComposerBarLook", "chatSendTint", "ChatRowAvatar", "ChatRequestThumb", "ChatUnreadDot", "ChatMutedStyle", "AvatarClipShape"]
        for (name, text) in Self.allSources() where !["ChatLook.swift", "InboxScreens.swift", "MeScreen.swift"].contains(name) {
            for token in tokens { #expect(!text.contains(token), "\(name) \(token)") }
        }
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("var size: CGFloat = 40\n    var corner: CGFloat? = nil") && me.contains(".clipShape(AvatarClipShape(corner: corner))") && me.contains("AvatarClipShape(corner: corner).fill(Color.accentColor.opacity(0.15))"))
        #expect(me.components(separatedBy: "corner:").count - 1 == 7)
        for (name, text) in Self.allSources() where !["ChatLook.swift", "InboxScreens.swift", "MeScreen.swift", "MeLook.swift", "FindScreen.swift"].contains(name) {
            #expect(!text.contains("corner:"), "\(name)")
        }
        #expect(Self.source("FindScreen.swift").components(separatedBy: "corner:").count - 1 == 1)
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("var size: CGFloat = 44\n    var corner: CGFloat? = nil"))
        #expect(inbox.components(separatedBy: "corner: corner").count - 1 == 2)
        #expect(inbox.components(separatedBy: "ChatRowAvatar(thread: thread)").count - 1 == 1)
        for other in ["CalendarDayGrid.swift", "CalendarAvailabilitySheet.swift", "FindScreen.swift", "CoachCalendar.swift", "TodoSection.swift", "HomeScreen.swift"] {
            for token in ["ChatLook", "ChatMutedStyle", "AvatarClipShape"] { #expect(!Self.source(other).contains(token), "\(other) \(token)") }
        }
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func unreadSwipeMuteAndSendBehaviorStringsIdentifiersAndAccessibilityAreUntouchedAndNoMosaicOrNewPhotoDataExists() {
        let inbox = Self.source("InboxScreens.swift")
        for token in [".swipeActions(edge: .leading, allowsFullSwipe: true) {", ".swipeActions(edge: .trailing, allowsFullSwipe: false) {", "ChatList.rightSwipe(thread)", "ChatList.leftSwipe(thread)", "Button(right.label) { Task { await apply(right, to: thread) } }.tint(.blue)", ".tint(left == .delete ? .red : .gray)", "if let badge = ChatList.unreadBadge(thread) {", "} else if ChatList.showsUnreadDot(thread) {", ".accessibilityLabel(\"\\(thread.unread) unread\")", ".accessibilityLabel(\"Unread\")", ".accessibilityLabel(\"Muted\")", ".accessibilityLabel(\"Send\")", "session.api.run(.messagesSend, SendMessageInput(threadId: threadId, body: body))", "session.api.run(.messagesMarkUnread", ".searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: \"Search\")", ".navigationTitle(\"Chat\")", ".listStyle(.plain)", "Avatar(name: thread.title, photoUrl: thread.photoUrl, size: size, corner: corner)", "if ChatList.usesGeneratedAvatar(thread) {"] {
            #expect(inbox.contains(token), "\(token)")
        }
        for identifier in ["chat.plus", "chat.requests", "chat.empty", "chat.row.\\(thread.id)", "chat.swipe.", "conversation.composer", "chat.requested.\\(row.id)"] {
            #expect(inbox.contains("\"\(identifier)"), "\(identifier)")
        }
        #expect(inbox.contains("let textBinding = Binding<String>(get: { draft.text }"))
        #expect(inbox.contains("MultilineField(label: \"Message\", placeholder: \"Message\", text: textBinding,"))
        #expect(inbox.contains("lines: 1...5, doneBar: false, identifier: \"conversation.composer\", focusRequest: focusRequest"))
        #expect(inbox.contains("onTextEdit: editHandler") && inbox.contains("onSelection: selectionHandler"))
        #expect(inbox.contains(".disabled(sending || draft.unverified || draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)"))
        let look = Self.source("ChatLook.swift")
        #expect(!look.lowercased().contains("mosaic") && !look.contains("photoUrl") && !look.contains("URL(") && !look.contains("session."))
        #expect(!inbox.lowercased().contains("mosaic"))
        let thread = Self.section(of: inbox, from: "private func bubble(_ message: ChatMessage, threadKind: String) -> some View {", to: "@ViewBuilder\n    private func avatar(")
        #expect(thread.contains(".chatBubbleLook(mine: message.mine)") && thread.contains("Text(message.displayText)") && thread.contains("if !message.mine { Text(message.senderName).font(.caption).foregroundStyle(ChatMutedStyle()) }"))
        #expect(thread.contains("alignment: message.mine ? .trailing : .leading"))
    }
}
