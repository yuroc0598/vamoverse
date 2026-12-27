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
        #expect(look.contains("ChatAvatar(thread: thread, size: scheme == .light ? ChatLook.rowAvatarSize : 44, corner: nil)"))
        #expect(look.contains("AvatarClipShape(corner: scheme == .light ? ChatLook.requestCorner : nil).fill(ep ? EP.tintMint : (scheme == .light ? CalendarPalette.tint : Color.accentColor.opacity(0.15)))"))
        #expect(look.contains("Image(systemName: \"person.2.fill\").foregroundStyle(ep ? EP.green : (scheme == .light ? CalendarPalette.accent : Color.accentColor))"))
        #expect(look.contains(".background(ep ? EP.red : (scheme == .light ? ChatLook.unread : Color.accentColor), in: Capsule())"))
        #expect(look.contains("content.fontWeight(unread > 0 ? .bold : (scheme == .light ? .semibold : .medium))"))
        #expect(look.contains("content.listRowSeparatorTint(scheme == .light ? CalendarPalette.line : nil)"))
        #expect(look.contains("content.background(scheme == .light && !ep ? CalendarPalette.quiet : Color.clear)"))
        #expect(look.contains(".foregroundStyle(mine ? (ep ? EP.white : Color.white) : (ep ? EP.ink : (scheme == .light ? CalendarPalette.ink : Color.primary)))"))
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
        for token in ["static let requestThumbSize: CGFloat = 39", "static let requestTextGap: CGFloat = 9", "static let rowSpacing: CGFloat = 11", "static let rowInsetVertical: CGFloat = 10", "static let rowInsetHorizontal: CGFloat = 14", "static let separatorLeading: CGFloat = 17", "static let titleSize: CGFloat = 15", "static let previewSize: CGFloat = 13", "static let timeSize: CGFloat = 11"] {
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
        for token in ["HStack(alignment: .center, spacing: scheme == .light ? ChatLook.rowSpacing : 12) {", "Text(seriesChild ? ChatList.childRowTitle(title: thread.title, startsAt: thread.sessionStartsAt, endsAt: thread.sessionEndsAt, timeZone: thread.sessionTimezone) : thread.title).chatRowTitleFont().chatNameWeight(unread: thread.unread)", "Text(ChatList.preview(thread)).chatRowPreviewFont().foregroundStyle(ChatMutedStyle()).lineLimit(2)", "if let at = thread.lastMessageAt { ChatRowTime(at: at) }", ".accessibilityIdentifier(\"chat.row.\\(thread.id)\")\n        .chatRowIndicator()\n        .chatRowMetrics()"] {
            #expect(inbox.contains(token), "\(token)")
        }
        #expect(!inbox.contains("requestsRow(data.requests)") && !inbox.contains("\"chat.requests\""), "the Requests card is gone from the chat list: invitations live behind the + menu")
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func theHeaderSearchFieldKeepsTheSameSearchAndAnswerLogicClearAndIdentifiersAndTheChatListHasNoBandOrSearchable() {
        let band = Self.source("ChatSearchBand.swift")
        for token in ["@ScaledMetric(relativeTo: .body) private var fontSize: CGFloat = 16", "TextField(\"Search\", text: $text, prompt: Text(\"Search\").foregroundStyle(SagePaint.secondaryText))", ".submitLabel(.search)", ".textInputAutocapitalization(.never)", ".autocorrectionDisabled()", ".onSubmit { focused = false }", ".accessibilityAddTraits(.isSearchField)", ".accessibilityIdentifier(\"chat.search\")", "Button { text = \"\" } label: {", ".accessibilityLabel(\"Clear\")", ".accessibilityIdentifier(\"chat.search.clear\")", ".frame(minHeight: 44)", ".strokeBorder(EP.green, lineWidth: 1)", "EP.headerMint", "EP.readable", ".padding(.horizontal, 14)", ".padding(.vertical, 5)"] {
            #expect(band.contains(token), "\(token)")
        }
        #expect(band.contains("if scheme == .light {\n            content\n        } else {\n            content.searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: \"Search\")\n        }"))
        #expect(!band.contains("session.") && !band.contains("URL(") && !band.contains("photoUrl"))
        let inbox = Self.source("InboxScreens.swift")
        for token in [".task(id: trimmed) { await runSearch() }", "Avatar(name: request.person.name, photoUrl: request.person.photoUrl, size: 31, corner: nil)", "Avatar(name: row.name, photoUrl: row.photoUrl, size: 44, corner: scheme == .light ? ChatLook.requestCorner : nil)", ".buttonStyle(ChatRequestActionStyle(primary: true)).frame(minHeight: 44).disabled(busy).accessibilityIdentifier(\"requests.accept.\\(id)\")", ".buttonStyle(ChatRequestActionStyle(primary: false)).frame(minHeight: 44).disabled(busy).accessibilityIdentifier(\"requests.decline.\\(id)\")", ".chatRequestButton(primary: true).disabled(busy).accessibilityIdentifier(\"request.accept\")", ".chatRequestButton(primary: false).disabled(busy).accessibilityIdentifier(\"request.decline\")", "model.answer(.accept, id, session: session, toasts: toasts)", "model.answer(.decline, id, session: session, toasts: toasts)"] {
            #expect(inbox.contains(token), "\(token)")
        }
        #expect(!inbox.contains(".searchable(") && !inbox.contains(".buttonStyle(.borderedProminent).frame(minHeight: 44)") && !inbox.contains("ChatSearchBand") && !inbox.contains(".chatSearch("))
        #expect(inbox.contains("EPTabRootScreen(title: \"Chat\", titleSize: 24, bottomPadding: 8, controlsTopPadding: 10, trailing: { plusMenu }, controls: { searchField }) { threadList }"))
        #expect(inbox.contains("EPSearchField(title: \"Search\", text: $query, identifier: \"chat.search\", focus: $searchFocused, onSubmit: { searchFocused = false }, clearIdentifier: \"chat.search.clear\", clearLabel: \"Clear\", border: EP.hairline, height: 43)"), "the header field keeps the inner identifier, focus, submit, the shared Clear and the no-capitalization traits")
        #expect(!inbox.contains("Button { query = \"\" }") && inbox.contains("@FocusState private var searchFocused: Bool"), "no local Clear: the foundation field owns it")
        #expect(inbox.contains("if let pinned = data.pinned { pinnedTodoRow(pinned) }\n                if let cast = data.cast { AllStudentsPinRow(pin: cast, onOpen: { showAllStudents = true }) }\n                if !trimmed.isEmpty {"), "the pinned To do row sits above the ordinary chats with no Requests card between")
        #expect(inbox.contains("let pinned = (try? await session.api.run(.getTodoThread, TodoThreadInput()))?.pinned") && inbox.contains("ChatPinnedTodoRow(pinned: pinned) { navigator.open(AppLink.todo, isProvider: isProvider) }"))
        #expect(!inbox.contains("Section(\"Past\")") && !inbox.contains("sections.past"))
        let look = Self.source("ChatLook.swift")
        #expect(look.contains("if scheme == .light {\n            content.buttonStyle(TodoActionStyle(primary: primary))\n        } else if primary {\n            content.buttonStyle(EPProminent())\n        } else {\n            content.buttonStyle(.bordered)\n        }"))
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func theNewStylingTouchesOnlyTheChatListThreadAndSharedAvatarAndNeverCalendarGridSheetOrOtherScreens() {
        let tokens = ["chatBadgeLook", "chatNameWeight", "chatListStyle", "chatThumb", "chatThreadBackground", "chatBubbleLook", "chatFieldLook", "chatComposerBarLook", "chatSendTint", "ChatRowAvatar", "ChatRequestThumb", "ChatUnreadDot", "ChatMutedStyle", "AvatarClipShape"]
        for (name, text) in Self.allSources() where !["ChatLook.swift", "ChatThumb.swift", "InboxScreens.swift", "MeScreen.swift", "AllStudentsScreens.swift", "FollowBanner.swift"].contains(name) {
            for token in tokens where !(name == "MeLook.swift" && token == "AvatarClipShape") { #expect(!text.contains(token), "\(name) \(token)") }
        }
        let cast = Self.source("AllStudentsScreens.swift")
        #expect(cast.contains(".chatFieldLook()") && cast.contains(".chatComposerBarLook()") && cast.contains("foregroundStyle(ChatMutedStyle())"))
        #expect(Self.source("FollowBanner.swift").contains(".chatComposerBarLook()"))
        #expect(Self.source("MeLook.swift").components(separatedBy: "AvatarClipShape").count - 1 == 1 && Self.source("MeLook.swift").contains("AvatarClipShape(corner: MeLook.portraitCorner).stroke(CalendarPalette.line, lineWidth: 1)"))
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("var size: CGFloat = 40\n    var corner: CGFloat? = nil") && me.contains(".clipShape(AvatarClipShape(corner: corner))") && me.contains("AvatarClipShape(corner: corner).fill(fill ?? (light ? Color.white : (selected ? Color.white.opacity(0.3) : Color.accentColor.opacity(0.15))))"))
        #expect(me.components(separatedBy: "corner:").count - 1 == 7)
        for (name, text) in Self.allSources() where !["ChatLook.swift", "ChatThumb.swift", "InboxScreens.swift", "MeScreen.swift", "MeLook.swift", "FindScreen.swift", "PlayerProfileScreen.swift"].contains(name) {
            #expect(!text.contains("corner:"), "\(name)")
        }
        #expect(Self.source("FindScreen.swift").components(separatedBy: "corner:").count - 1 == 4)
        #expect(Self.source("FindScreen.swift").contains("size: 20, corner: 10, selected: on") && Self.source("FindScreen.swift").contains("corner: FindLook.photoCorner"))
        #expect(Self.source("PlayerProfileScreen.swift").components(separatedBy: "corner:").count - 1 == 0, "the profile avatar is a circle with no corner override")
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("var size: CGFloat = 44\n    var corner: CGFloat? = nil"))
        #expect(inbox.components(separatedBy: "corner: corner").count - 1 == 1, "generated 1:1 fallbacks are hard-circled tint; only the photo branch keeps the corner override")
        #expect(inbox.components(separatedBy: "ChatThreadThumb(thread: thread)").count - 1 == 1 && !inbox.contains("ChatRowAvatar(thread: thread)"))
        for other in ["CalendarDayGrid.swift", "CalendarAvailabilitySheet.swift", "FindScreen.swift", "CoachCalendar.swift", "TodoSection.swift", "HomeScreen.swift"] {
            for token in ["ChatLook", "ChatMutedStyle", "AvatarClipShape"] { #expect(!Self.source(other).contains(token), "\(other) \(token)") }
        }
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func unreadSwipeMuteAndSendBehaviorStringsIdentifiersAndAccessibilityAreUntouchedAndNoMosaicOrNewPhotoDataExists() {
        let inbox = Self.source("InboxScreens.swift")
        for token in [".swipeActions(edge: .leading, allowsFullSwipe: true) {", ".swipeActions(edge: .trailing, allowsFullSwipe: false) {", "ChatList.rightSwipe(thread)", "ChatList.muteRow(thread)", "ChatList.menuRows(thread)", "Button(right.label) { Task { await apply(right, to: thread) } }.tint(SagePaint.link)", ".tint(SagePaint.neutralAction)", "if let badge = ChatList.unreadBadge(thread) {", ".accessibilityLabel(\"\\(thread.unread) unread\")", ".accessibilityLabel(\"Muted\")", ".accessibilityLabel(\"Send\")", "session.api.run(.sendMessage, SendMessageInput(threadId: threadId, body: body, quoteOf: quote?.id))", "session.api.run(.markThreadUnread", ".listStyle(.plain)", "Avatar(name: thread.title, photoUrl: thread.photoUrl, size: size, corner: corner)", "if ChatList.usesGeneratedAvatar(thread) {"] {
            #expect(inbox.contains(token), "\(token)")
        }
        for removed in ["showsUnreadDot", "ChatUnreadDot", ".accessibilityLabel(\"Unread\")"] {
            #expect(!inbox.contains(removed), "\(removed)")
        }
        #expect(!Self.source("ChatLook.swift").contains("ChatUnreadDot"))
        for identifier in ["chat.plus", "chat.empty", "chat.row.\\(thread.id)", "chat.swipe.", "conversation.composer", "chat.requested.\\(row.id)"] {
            #expect(inbox.contains("\"\(identifier)"), "\(identifier)")
        }
        #expect(inbox.contains("chat.plus.\\(item"), "every + item, Invitations included, carries its label identifier")
        #expect(inbox.contains("let textBinding = Binding<String>(get: { draft.text }"))
        #expect(inbox.contains("MultilineField(label: \"Message\", placeholder: placeholder, text: textBinding,"))
        #expect(inbox.contains("lines: 1...5, doneBar: true, identifier: \"conversation.composer\", focusRequest: focusRequest"))
        #expect(inbox.contains("onTextEdit: editHandler") && inbox.contains("onSelection: selectionHandler"))
        #expect(inbox.contains(".disabled(sending || draft.unverified)"), "the Send pill stays filled with an empty composer; send() itself guards empty bodies")
        let look = Self.source("ChatLook.swift")
        #expect(!look.lowercased().contains("mosaic") && !look.contains("photoUrl") && !look.contains("URL(") && !look.contains("session."))
        #expect(!inbox.lowercased().contains("mosaic"))
        let thread = Self.section(of: inbox, from: "private func bubble(_ message: ChatMessage, threadKind: String) -> some View {", to: "@ViewBuilder\n    private func avatar(")
        #expect(thread.contains("ChatBubbleOrEditingLook(mine: message.mine, announcement: message.isAnnouncement") && thread.contains("Text(message.displayText)") && thread.contains("if !message.mine { Text(ClassChats.authorWithParents(name: message.senderName, parents: message.parentOf)).font(.caption).foregroundStyle(EP.ink) }"))
        #expect(thread.contains("alignment: message.mine ? .trailing : .leading"))
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func theRequestRowHasACircleAvatarAndNoHairlineAndGroupFallbackIsATintCircle() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains(".listRowSeparator(.hidden)"), "no hairline under the 23 request row")
        #expect(inbox.contains(".padding(.vertical, 3)"), "the 119 row pitch is 74")
        let thumb = Self.source("ChatThumb.swift")
        #expect(thumb.contains("Circle().fill(EP.tintMint)") && thumb.contains("Image(systemName: \"person.2.fill\")") && !thumb.contains("ChatTileGrid"), "every group row is a tint circle with a glyph, never the photo mosaic")
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func theThreadHeaderLeadsWithBackAvatarAndTitleAndBookRendersTheFullPill() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("leadingCluster(thread: conversation.thread)") && inbox.contains("if let identity = DirectChat.identity(thread) {"), "the 15/113 title leads instead of centering")
        #expect(inbox.contains("Text(ProviderBookEntry.label)\n                        .font(.subheadline.weight(.semibold))\n                        .foregroundStyle(EP.green)\n                        .padding(.horizontal, 7)"), "Book renders the full 61 pill")
        #expect(inbox.contains("VStack(alignment: .leading, spacing: 2) {\n                    if !message.mine { Text(ClassChats.authorWithParents(name: message.senderName, parents: message.parentOf)).font(.caption).foregroundStyle(EP.ink) }\n                    groupBubbleBody(message)"), "the group sender name sits inside the bubble")
        #expect(!inbox.contains("conversation.updatesToggle") && !inbox.contains("ThreadEventsSummary"), "the duplicate bottom updates bar is gone; only the in-thread run remains")
        #expect(inbox.contains(".padding(.horizontal, 10)") && inbox.contains("struct ChatRequestActionStyle: ButtonStyle"), "Accept and Decline render 69 and 76 wide")
        #expect(inbox.contains(".listRowSeparator(index == 0 ? .hidden : .automatic, edges: .top)"), "no separator between the To do and Requests rows")
    }

    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func invitationsSearchAndNewMessageWearTheLockedChrome() {
        let invitations = Self.source("InvitationsScreen.swift")
        #expect(invitations.contains("EPPageHeader(title: InvitationsCopy.title, back: { if let onBack { onBack() } else { navigator.pop() } })") && invitations.contains(".toolbar(.hidden, for: .navigationBar)"), "169 wears the F15 bar")
        #expect(invitations.contains("Image(systemName: \"envelope\")") && invitations.contains("Text(InvitationsCopy.empty)") && invitations.contains("Text(InvitationsCopy.emptyHint)"), "171 draws its own empty state")
        let search = Self.source("ChatSearchScreen.swift")
        #expect(search.contains("EPPageHeader(title: ChatSearchCopy.title, back: { backToChat() })") && search.contains(".toolbar(.hidden, for: .navigationBar)"), "17 shows its Search in chat title")
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("TextField(PlayerPickerModel.searchPlaceholder, text: $query)") && inbox.contains("Text(PlayerPickerModel.studentTag)"), "173 searches with students tagged first")
        #expect(PlayerPickerModel.personSubtitle(area: "Fremont", ntrp: 3.5, roleLabel: "Student") == "Fremont · NTRP 3.5 · Student", "173 rows show area · NTRP · role")
        #expect(inbox.contains("FollowGate.subtitle(label: contact.label, area: contact.area, ntrp: contact.ntrp, utr: contact.utr, roleLabel: contact.roleLabel"))
        #expect(inbox.contains(".frame(height: 44)") && inbox.contains(".listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))") && inbox.contains(".listRowSeparatorTint(EP.line)"), "173 search is 44 tall at inset 16 with #e4e8e6 separators")
        #expect(inbox.contains("InvitationsScreen(model: invitations, onBack: { showInvitations = false })") && inbox.contains("NewMessageScreen(onBack: { showNewMessage = false })"), "the Invitations and New message chevrons dismiss their isPresented screens")
        let picker = Self.source("PlayerPicker.swift")
        #expect(picker.contains("if multi && !chips.isEmpty {") && picker.contains("Text(PlayerPickerModel.searchPlaceholder)"))
        #expect(!Self.section(of: picker, from: "FindFlow(spacing: 6)", to: "PlayerPickerModel.searchPlaceholder").isEmpty, "164 renders chips above the search field")
    }
}

extension ChatVisualWiringTests {
    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func plusMenuPopoverPickerMetricsAndTrailingGlass() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("EPHeaderDotButton(systemName: \"plus\", dot: pendingInvitations > 0, dotLabel: InvitationsCopy.pendingDot) { plusOpen = true }") && inbox.contains(".popover(isPresented: $plusOpen, attachmentAnchor: .point(.bottom), arrowEdge: .top)") && inbox.contains(".presentationCompactAdaptation(.popover)"), "the + opens the white popover card pinned below the button")
        #expect(inbox.contains("controlsTopPadding: 10"), "the Chat search sits below the title")
        #expect(inbox.contains("NavigationLink(value: AppLink.conversation(id: thread.id))"), "a tap on a chat row navigates to the thread")
        #expect(inbox.contains("case .newMessage: showNewMessage = true") && inbox.contains("case .newGroup: showNewGroup = true") && inbox.contains("case .invitations: beginInvitations()"), "a tap on a + menu row opens its destination")
        #expect(inbox.contains(".listRowSeparator(.visible, edges: .bottom)"), "the To do row keeps its divider")
        #expect(inbox.contains("@ToolbarContentBuilder") && inbox.contains("private func trailingCluster(thread: Conversation.Thread) -> some ToolbarContent"), "the trailing cluster hides the shared glass as ToolbarContent")
        let picker = Self.source("PlayerPicker.swift")
        #expect(picker.contains("size: 36)") && picker.contains(".frame(minHeight: 40)"), "rows pitch 48 with 36 avatars")
        #expect(picker.contains(".frame(width: 20, height: 20)") && picker.contains(".overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(inSheet ? EP.sage : EP.line, lineWidth: 1))"), "20 check discs and the sage invite card")
        let invitations = Self.source("InvitationsScreen.swift")
        #expect(invitations.contains("InvitationsSectionHeader(title: InvitationsCopy.pending)") && invitations.contains("Text(title.uppercased())"), "169 headers are caps dark")
        #expect(invitations.contains(".font(.system(size: 14, weight: .semibold))") && invitations.contains(".font(.system(size: 17))"), "171 empty title 14 semibold with a 17 subtitle")
        #expect(invitations.contains(".chatRequestButton(primary: false).frame(minWidth: 81).frame(minHeight: 44)") && invitations.contains("HStack(spacing: 24)") && invitations.contains(".background(SagePaint.destructive)"), "Decline 81 wide single-line with a 24 pair gap and the delete action destructive red")
    }
}

extension ChatVisualWiringTests {
    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func remindGreenGroupGrayAndDetailHeaders() {
        let thread = Self.source("TodoThreadScreen.swift")
        #expect(thread.contains("TodoLinePaint.iPaidInk : (role == .destructive ? EP.red : EP.green)"), "Remind is green, Decline stays red")
        let detail = Self.source("TodoDetailScreen.swift")
        #expect(detail.contains(".toolbar(.hidden, for: .navigationBar)"), "14 draws one header from the page bar")
        let group = Self.source("GroupDetailsScreen.swift")
        #expect(group.contains(".listStyle(.plain)"), "19 info rows stay compact without grouped padding")
        #expect(group.contains(".sharedBackgroundVisibility(.hidden)"), "the Edit pill hides the shared glass")
    }
}

extension ChatVisualWiringTests {
    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func newMessagePickerWearsPageChromeAnd57Rows() {
        let screen = Self.section(of: Self.source("InboxScreens.swift"), from: "struct NewMessageScreen: View {", to: "struct ChatAvatar: View {")
        #expect(screen.contains("EPPageHeader(title: \"New message\", back: { if let onBack { onBack() } else { navigator.pop() } })"), "173 title leads after the back circle")
        #expect(screen.contains(".toolbar(.hidden, for: .navigationBar)"), "173 draws one header")
        #expect(screen.contains(".frame(width: 36, height: 36)"), "173 avatars are 36")
        #expect(screen.contains(".frame(minHeight: 56).contentShape(Rectangle())"), "173 rows pitch 57")
        #expect(screen.contains(".listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 16))"), "173 separators inset 17")
    }
}

extension ChatVisualWiringTests {
    @Test(.enabled(if: ChatVisualWiringTests.appSources != nil)) func sharedSearchIs50WithMagnifierAndSage() {
        let pearl = Self.source("EmeraldPearl.swift")
        #expect(pearl.contains(".frame(minHeight: height ?? 50)"), "the shared search stands 50 tall")
        #expect(pearl.contains("Image(systemName: \"magnifyingglass\")"), "the shared search opens with a magnifier")
        #expect(pearl.contains(".overlay(shape.strokeBorder(border ?? EP.sage, lineWidth: EmeraldPearl.Geometry.hairline))"), "the shared search rims sage")
    }
}
