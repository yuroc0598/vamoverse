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
        for token in ["static let rowAvatarSize: CGFloat = 48", "static let rowAvatarCorner: CGFloat = 7", "static let requestCorner: CGFloat = 7", "Color(hex: CalendarPaletteSpec.unread)", "Color(hex: CalendarPaletteSpec.composerIdleBorder)", "static let composerFieldIdentifier = \"conversation.composer\""] {
            #expect(look.contains(token), "\(token)")
        }
        #expect(look.contains("ChatAvatar(thread: thread, size: scheme == .light ? ChatLook.rowAvatarSize : 44, corner: scheme == .light ? ChatLook.rowAvatarCorner : nil)"))
        #expect(look.contains("AvatarClipShape(corner: scheme == .light ? ChatLook.requestCorner : nil).fill(ep ? EP.tintMint : (scheme == .light ? CalendarPalette.tint : Color.accentColor.opacity(0.15)))"))
        #expect(look.contains("Image(systemName: \"person.2.fill\").foregroundStyle(ep ? EP.green : (scheme == .light ? CalendarPalette.accent : Color.accentColor))"))
        #expect(look.contains(".background(ep ? EP.red : (scheme == .light ? ChatLook.unread : Color.accentColor), in: Capsule())"))
        #expect(look.contains("content.fontWeight(unread > 0 ? .bold : (scheme == .light ? .semibold : .medium))"))
        #expect(look.contains("content.listRowSeparatorTint(scheme == .light ? CalendarPalette.line : nil)"))
        #expect(look.contains("content.background(scheme == .light && !ep ? CalendarPalette.quiet : Color.clear)"))
        #expect(look.contains(".foregroundStyle(mine ? Color.white : (ep ? EP.ink : (scheme == .light ? CalendarPalette.ink : Color.primary)))"))
        #expect(look.contains("if mine { return scheme == .light ? CalendarPalette.accent : Color.accentColor }") && look.contains("return scheme == .light ? CalendarPalette.surface : Color(.secondarySystemBackground)"))
        #expect(look.contains("RoundedRectangle(cornerRadius: 16)") && !look.contains("cornerRadius: 18)\n            .overlay"))
        let field = Self.section(of: look, from: "struct ChatFieldLook: ViewModifier {", to: "struct ChatComposerBarLook")
        #expect(field.contains("let radius: CGFloat = light ? 9 : 18") && field.contains("AnyShapeStyle(HierarchicalShapeStyle.quaternary)") && field.contains(".background(light ? (ep ? EP.white : Color(hex: CalendarPaletteSpec.paper)) : Color.clear, in: RoundedRectangle(cornerRadius: radius))"))
        #expect(field.contains("let outline: AnyShapeStyle = light ? AnyShapeStyle(focused ? (ep ? EP.green : CalendarPalette.accent) : idle) : AnyShapeStyle(HierarchicalShapeStyle.quaternary)"))
        #expect(field.contains(".strokeBorder(outline, lineWidth: light && focused ? 2 : 1)"))
        #expect(field.contains("(note.object as? UITextView)?.accessibilityIdentifier == ChatLook.composerFieldIdentifier"))
        #expect(field.contains("UITextView.textDidBeginEditingNotification)) { if Self.isComposer($0) { focused = true } }") && field.contains("UITextView.textDidEndEditingNotification)) { if Self.isComposer($0) { focused = false } }"))
        #expect(!field.contains("fieldBorder") && !look.contains("ChatLook.fieldBorder") && !look.contains("CalendarPaletteSpec.fieldBorder"))
        #expect(!field.contains("text.isEmpty") && !field.contains("draft"))
        #expect(look.contains("scheme == .light ? AnyShapeStyle(ep ? EP.white : CalendarPalette.surface) : AnyShapeStyle(Material.bar)"))
        #expect(look.contains("content.tint(scheme == .light ? (ep ? EP.green : CalendarPalette.accent) : nil)"))
        #expect(look.contains("if let corner { return RoundedRectangle(cornerRadius: corner, style: .continuous).path(in: rect) }\n        return Circle().path(in: rect)"))
        #expect(look.contains("struct ChatMutedStyle: ShapeStyle {") && look.contains("if environment.epActive { return AnyShapeStyle(EP.text(.secondary, on: .white)) }") && look.contains("environment.colorScheme == .light ? AnyShapeStyle(CalendarPalette.muted) : AnyShapeStyle(HierarchicalShapeStyle.secondary)"))
        for (name, text) in Self.allSources() {
            #expect(!text.contains("preferredColorScheme") && !text.contains("overrideUserInterfaceStyle") && !text.contains("UIUserInterfaceStyle"), "\(name)")
        }
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func theR4ListGeometryIsLightOnlyScaledAndLeavesEachDarkBranchTheOriginalValue() {
        let look = Self.source("ChatLook.swift")
        for token in ["static let requestThumbSize: CGFloat = 39", "static let requestTextGap: CGFloat = 9", "static let rowSpacing: CGFloat = 11", "static let rowInsetVertical: CGFloat = 10", "static let rowInsetHorizontal: CGFloat = 14", "static let separatorLeading: CGFloat = 74", "static let titleSize: CGFloat = 15", "static let previewSize: CGFloat = 13", "static let timeSize: CGFloat = 11"] {
            #expect(look.contains(token), "\(token)")
        }
        #expect(look.contains("@ScaledMetric(relativeTo: .body) private var size: CGFloat = ChatLook.titleSize") && look.contains("@ScaledMetric(relativeTo: .subheadline) private var size: CGFloat = ChatLook.previewSize") && look.contains("@ScaledMetric(relativeTo: .caption) private var size: CGFloat = ChatLook.timeSize"))
        #expect(look.contains("if scheme == .light { content.font(.system(size: size)) } else { content }"))
        #expect(look.contains("content.font(scheme == .light ? Font.system(size: size) : Font.subheadline)"))
        #expect(look.contains("if scheme == .light { content.font(.system(size: size, weight: .semibold)) } else { content.fontWeight(.medium) }"))
        #expect(look.contains("Text(VamoFormat.chatTime(at, timeZone: defaultTimeZone)).font(.system(size: size))") && look.contains("Text(VamoFormat.dateTime(at, timeZone: defaultTimeZone)).font(.caption).foregroundStyle(ChatMutedStyle())"))
        #expect(look.contains(".listRowInsets(EdgeInsets(top: ChatLook.rowInsetVertical, leading: ChatLook.rowInsetHorizontal, bottom: ChatLook.rowInsetVertical, trailing: ChatLook.rowInsetHorizontal))"))
        #expect(look.contains(".alignmentGuide(.listRowSeparatorLeading) { _ in ChatLook.separatorLeading }"))
        #expect(look.contains("if scheme == .light, #available(iOS 18.0, *) { content.navigationLinkIndicatorVisibility(.hidden) } else { content }"))
        let inbox = Self.source("InboxScreens.swift")
        for token in ["HStack(spacing: scheme == .light ? ChatLook.rowSpacing : 12) {", ".frame(width: scheme == .light ? ChatLook.requestThumbSize : 44, height: scheme == .light ? ChatLook.requestThumbSize : 44)", ".padding(.trailing, scheme == .light ? ChatLook.requestTextGap : 0)", "if scheme != .light {\n                    Image(systemName: \"chevron.right\")", "HStack(alignment: .center, spacing: scheme == .light ? ChatLook.rowSpacing : 12) {", "Text(thread.title).chatRowTitleFont().chatNameWeight(unread: thread.unread).epText(.primary).lineLimit(2)", "Text(ChatList.preview(thread)).chatRowPreviewFont().foregroundStyle(ChatMutedStyle()).lineLimit(2)", "if let at = thread.lastMessageAt { ChatRowTime(at: at) }", ".accessibilityIdentifier(\"chat.row.\\(thread.id)\")\n        .chatRowIndicator()\n        .chatRowMetrics()", ".accessibilityIdentifier(\"chat.requests\")\n        .chatRowMetrics()"] {
            #expect(inbox.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func theHeaderSearchFieldKeepsTheSameSearchAndAnswerLogicClearAndIdentifiersAndTheChatListHasNoBandOrSearchable() {
        let band = Self.source("ChatSearchBand.swift")
        for token in ["@ScaledMetric(relativeTo: .body) private var fontSize: CGFloat = 16", "TextField(\"Search\", text: $text, prompt: Text(\"Search\").foregroundStyle(SagePaint.secondaryText))", ".submitLabel(.search)", ".textInputAutocapitalization(.never)", ".autocorrectionDisabled()", ".onSubmit { focused = false }", ".accessibilityAddTraits(.isSearchField)", ".accessibilityIdentifier(\"chat.search\")", "Button { text = \"\" } label: {", ".accessibilityLabel(\"Clear\")", ".accessibilityIdentifier(\"chat.search.clear\")", ".frame(minHeight: 44)", ".strokeBorder(EP.green, lineWidth: 1)", "EP.headerMint", "EP.readable", ".padding(.horizontal, 14)", ".padding(.vertical, 5)"] {
            #expect(band.contains(token), "\(token)")
        }
        #expect(band.contains("if scheme == .light {\n            content\n        } else {\n            content.searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: \"Search\")\n        }"))
        #expect(!band.contains("session.") && !band.contains("URL(") && !band.contains("photoUrl"))
        let inbox = Self.source("InboxScreens.swift")
        for token in [".task(id: trimmed) { await runSearch() }", "Avatar(name: request.person.name, photoUrl: request.person.photoUrl, size: 44, corner: scheme == .light ? ChatLook.requestCorner : nil)", "Avatar(name: row.name, photoUrl: row.photoUrl, size: 44, corner: scheme == .light ? ChatLook.requestCorner : nil)", ".chatRequestButton(primary: true).frame(minHeight: 44).disabled(busy).accessibilityIdentifier(\"requests.accept.\\(id)\")", ".chatRequestButton(primary: false).frame(minHeight: 44).disabled(busy).accessibilityIdentifier(\"requests.decline.\\(id)\")", ".chatRequestButton(primary: true).disabled(busy).accessibilityIdentifier(\"request.accept\")", ".chatRequestButton(primary: false).disabled(busy).accessibilityIdentifier(\"request.decline\")", "model.answer(.accept, id, session: session, toasts: toasts)", "model.answer(.decline, id, session: session, toasts: toasts)"] {
            #expect(inbox.contains(token), "\(token)")
        }
        #expect(!inbox.contains(".searchable(") && !inbox.contains(".buttonStyle(.borderedProminent).frame(minHeight: 44)") && !inbox.contains("ChatSearchBand") && !inbox.contains(".chatSearch("))
        #expect(inbox.contains("EPScreen(title: \"Chat\", trailing: { plusMenu }, controls: { searchField }, content: { threadList })"))
        #expect(inbox.contains("EPSearchField(title: \"Search\", text: $query, identifier: \"chat.search\", focus: $searchFocused, onSubmit: { searchFocused = false }, clearIdentifier: \"chat.search.clear\", clearLabel: \"Clear\")\n            .textInputAutocapitalization(.never)\n            .autocorrectionDisabled()"), "the header field keeps the inner identifier, focus, submit, the shared Clear and the no-capitalization traits")
        #expect(!inbox.contains("Button { query = \"\" }") && inbox.contains("@FocusState private var searchFocused: Bool"), "no local Clear: the foundation field owns it")
        #expect(inbox.contains("if let pinned = data.pinned { pinnedTodoRow(pinned) }\n                requestsRow(data.requests)"), "the pinned To do row sits above Requests and the ordinary chats")
        #expect(inbox.contains("let pinned = (try? await session.api.run(.todoThread))?.pinned") && inbox.contains("ChatPinnedTodoRow(pinned: pinned) { navigator.open(AppLink.todo, isProvider: isProvider) }"))
        #expect(!inbox.contains("Section(\"Past\")") && !inbox.contains("sections.past"))
        let look = Self.source("ChatLook.swift")
        #expect(look.contains("if scheme == .light {\n            content.buttonStyle(TodoActionStyle(primary: primary))\n        } else if primary {\n            content.buttonStyle(.borderedProminent)\n        } else {\n            content.buttonStyle(.bordered)\n        }"))
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func theNewStylingTouchesOnlyTheChatListThreadAndSharedAvatarAndNeverCalendarGridSheetOrOtherScreens() {
        let tokens = ["chatBadgeLook", "chatNameWeight", "chatListStyle", "chatThumb", "chatThreadBackground", "chatBubbleLook", "chatFieldLook", "chatComposerBarLook", "chatSendTint", "ChatRowAvatar", "ChatRequestThumb", "ChatUnreadDot", "ChatMutedStyle", "AvatarClipShape"]
        for (name, text) in Self.allSources() where !["ChatLook.swift", "ChatThumb.swift", "InboxScreens.swift", "MeScreen.swift"].contains(name) {
            for token in tokens where !(name == "MeLook.swift" && token == "AvatarClipShape") { #expect(!text.contains(token), "\(name) \(token)") }
        }
        #expect(Self.source("MeLook.swift").components(separatedBy: "AvatarClipShape").count - 1 == 1 && Self.source("MeLook.swift").contains("AvatarClipShape(corner: MeLook.portraitCorner).stroke(CalendarPalette.line, lineWidth: 1)"))
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("var size: CGFloat = 40\n    var corner: CGFloat? = nil") && me.contains(".clipShape(AvatarClipShape(corner: corner))") && me.contains("AvatarClipShape(corner: corner).fill(selected ? Color.white.opacity(0.3) : Color.accentColor.opacity(0.15))"))
        #expect(me.components(separatedBy: "corner:").count - 1 == 7)
        for (name, text) in Self.allSources() where !["ChatLook.swift", "ChatThumb.swift", "InboxScreens.swift", "MeScreen.swift", "MeLook.swift", "FindScreen.swift", "PlayerProfileScreen.swift"].contains(name) {
            #expect(!text.contains("corner:"), "\(name)")
        }
        #expect(Self.source("FindScreen.swift").components(separatedBy: "corner:").count - 1 == 2)
        #expect(Self.source("PlayerProfileScreen.swift").components(separatedBy: "corner:").count - 1 == 1)
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("var size: CGFloat = 44\n    var corner: CGFloat? = nil"))
        #expect(inbox.components(separatedBy: "corner: corner").count - 1 == 2)
        #expect(inbox.components(separatedBy: "ChatThreadThumb(thread: thread)").count - 1 == 1 && !inbox.contains("ChatRowAvatar(thread: thread)"))
        for other in ["CalendarDayGrid.swift", "CalendarAvailabilitySheet.swift", "FindScreen.swift", "CoachCalendar.swift", "TodoSection.swift", "HomeScreen.swift"] {
            for token in ["ChatLook", "ChatMutedStyle", "AvatarClipShape"] { #expect(!Self.source(other).contains(token), "\(other) \(token)") }
        }
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func unreadSwipeMuteAndSendBehaviorStringsIdentifiersAndAccessibilityAreUntouchedAndNoMosaicOrNewPhotoDataExists() {
        let inbox = Self.source("InboxScreens.swift")
        for token in [".swipeActions(edge: .leading, allowsFullSwipe: true) {", ".swipeActions(edge: .trailing, allowsFullSwipe: false) {", "ChatList.rightSwipe(thread)", "ChatList.leftSwipe(thread)", "Button(right.label) { Task { await apply(right, to: thread) } }.tint(SagePaint.link)", ".tint(left == .delete ? SagePaint.destructive : SagePaint.neutralAction)", "if let badge = ChatList.unreadBadge(thread) {", ".accessibilityLabel(\"\\(thread.unread) unread\")", ".accessibilityLabel(\"Muted\")", ".accessibilityLabel(\"Send\")", "session.api.run(.messagesSend, SendMessageInput(threadId: threadId, body: body))", "session.api.run(.messagesMarkUnread", ".listStyle(.plain)", "Avatar(name: thread.title, photoUrl: thread.photoUrl, size: size, corner: corner)", "if ChatList.usesGeneratedAvatar(thread) {"] {
            #expect(inbox.contains(token), "\(token)")
        }
        for removed in ["showsUnreadDot", "ChatUnreadDot", ".accessibilityLabel(\"Unread\")"] {
            #expect(!inbox.contains(removed), "\(removed)")
        }
        #expect(!Self.source("ChatLook.swift").contains("ChatUnreadDot"))
        for identifier in ["chat.plus", "chat.requests", "chat.empty", "chat.row.\\(thread.id)", "chat.swipe.", "conversation.composer", "chat.requested.\\(row.id)"] {
            #expect(inbox.contains("\"\(identifier)"), "\(identifier)")
        }
        #expect(inbox.contains("let textBinding = Binding<String>(get: { draft.text }"))
        #expect(inbox.contains("MultilineField(label: \"Message\", placeholder: \"Message\", text: textBinding,"))
        #expect(inbox.contains("lines: 1...5, doneBar: false, identifier: \"conversation.composer\", focusRequest: focusRequest"))
        #expect(inbox.contains("onTextEdit: editHandler") && inbox.contains("onSelection: selectionHandler"))
        #expect(inbox.contains(".disabled(sending || draft.unverified)"), "the Send pill stays filled with an empty composer; send() itself guards empty bodies")
        let look = Self.source("ChatLook.swift")
        #expect(!look.lowercased().contains("mosaic") && !look.contains("photoUrl") && !look.contains("URL(") && !look.contains("session."))
        #expect(!inbox.lowercased().contains("mosaic"))
        let thread = Self.section(of: inbox, from: "private func bubble(_ message: ChatMessage, threadKind: String) -> some View {", to: "@ViewBuilder\n    private func avatar(")
        #expect(thread.contains(".chatBubbleLook(mine: message.mine)") && thread.contains("Text(message.displayText)") && thread.contains("if !message.mine { Text(message.senderName).font(.caption).foregroundStyle(ChatMutedStyle()) }"))
        #expect(thread.contains("alignment: message.mine ? .trailing : .leading"))
    }
}
