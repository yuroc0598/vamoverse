import Foundation
import Testing
@testable import VamoKit

struct AnnouncePinWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("GroupDetailsScreen.swift").path) ? candidate : nil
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

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    private static func flat(_ text: String) -> String { text.split(whereSeparator: \.isWhitespace).joined(separator: " ") }

    private static func everyAnswerIsChecked(_ body: String, against check: String) -> Bool {
        let answers = body.components(separatedBy: "session.api.run(").dropFirst()
        return !answers.isEmpty && answers.allSatisfy { answer in answer.components(separatedBy: "} catch {").allSatisfy { $0.contains(check) } }
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("ANNOUNCE PIN gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func theNewCommandsAreUsedOnlyByTheDetailsAndThreadSurfacesAndEveryResponseIsAppliedOnlyForTheContextThatAskedForIt() {
        var users: [String: [String]] = [:]
        for token in ["announce", "pinMessage", "unpinMessage", "getThreadDetails", "listThreadRecords", "listMessagesAround"] {
            for (name, text) in Self.allSources() where text.contains("(.\(token)") { users[token, default: []].append(name) }
        }
        #expect(Set(users["announce"] ?? []) == ["EventCampActions.swift", "GroupDetailsScreen.swift"])
        #expect(users["pinMessage"] == ["InboxScreens.swift"] && users["unpinMessage"] == ["InboxScreens.swift"])
        #expect(users["listMessagesAround"] == ["InboxScreens.swift"])
        #expect(users["listThreadRecords"] == ["GroupDetailsScreen.swift"])
        #expect(Set(users["getThreadDetails"] ?? []) == ["EventDetailsScreen.swift", "GroupDetailsScreen.swift", "GroupDetailsEditScreen.swift", "InboxScreens.swift"])
        let details = Self.source("GroupDetailsScreen.swift")
        let inbox = Self.source("InboxScreens.swift")
        #expect(Self.count(of: "session.api.run(.announce,", in: details) == 1)
        var asked = 0
        for load in ["private func load() async {", "private func more() async {", "private func send() async {"] {
            let body = Self.section(of: details, from: load, to: "\n    }\n")
            asked += Self.count(of: "session.api.run(", in: body)
            #expect(body.contains("let started = context()") && Self.everyAnswerIsChecked(body, against: "started.accepts(context())"), "\(load)")
        }
        #expect(asked == 4 && Self.count(of: "session.api.run(", in: details) == asked, "no call of the details pages outside these three")
        for action in ["private func loadPins() async {", "private func pin(_ messageId: String) async {", "private func unpin(_ pinId: String) async {"] {
            let body = Self.section(of: inbox, from: action, to: "\n    }\n")
            #expect(body.contains("started.accepts(currentContext())"), "\(action)")
        }
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func announceShowsOnlyForTheServerFlagSendsExactlyOncePerTapKeepsTheDraftOnFailureAndNeverRetries() {
        let details = Self.source("GroupDetailsScreen.swift")
        #expect(details.contains("if GroupRecords.canAnnounce(details) {") && Self.count(of: "AnnounceScreen(", in: details) == 1)
        let send = Self.section(of: details, from: "    private func send() async {", to: "\n    }\n")
        #expect(send.contains("guard let body = GroupRecords.announceBody(draft) else {") && send.contains("guard !busy else { return }") && send.contains("busy = true\n        defer { busy = false }"))
        let success = Self.section(of: send, from: "let change = try await", to: "} catch {")
        #expect(success.contains("draft = \"\"") && success.contains("toasts.success(GroupAnnounceCopy.success)") && success.contains("await posted(change)") && success.contains("dismiss()"))
        let failure = String(send[(send.range(of: "} catch {")?.lowerBound ?? send.startIndex)...])
        #expect(!failure.contains("draft = \"\"") && !failure.contains(".announce") && !failure.contains("dismiss()"))
        #expect(failure.contains("GroupRecords.outcomeUnknown(error)") && failure.contains(".listThreadRecords"))
        #expect(!details.contains("while ") && !details.contains("retry") && !details.contains("Task.sleep") && !details.contains("Timer"))
        #expect(details.contains("Text(GroupAnnounceCopy.helper)") && !details.contains("Everyone is notified"))
        #expect(details.contains("MultilineField(label: GroupDetailsCopy.messageLabel, placeholder: GroupDetailsCopy.announcementPlaceholder"))
        #expect(details.contains("Button(GroupDetailsCopy.announce) { endEditingThen { Task { await send() } } }") && details.contains(".disabled(busy)"))
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func theJumpOpensTheGroupChatAnchoredOnTheMessage() {
        let details = Self.source("GroupDetailsScreen.swift")
        #expect(details.contains("if let target = GroupRecords.jumpTarget(record.jump) {"))
        #expect(details.contains("navigator.open(.conversation(id: threadId, anchor: target), isProvider: session.account?.isProvider ?? false)"))
        #expect(!details.contains("AnchoredMessagesScreen"))
        #expect(!details.contains("push = .anchor("))
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("var anchorMessageId: String? = nil"))
        #expect(inbox.contains("proxy.scrollTo(anchor, anchor: .center)"))
        #expect(inbox.contains(".listMessagesAround, ReadAroundInput(threadId: threadId, messageId: anchor)"))
        #expect(!inbox.contains("AnchoredMessagesScreen"))
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func theThreadShowsThePinBarOnlyForAGroupInTheLiveContextAndOffersPinAndUnpinOnlyToAServerCoachOnPinnableMessages() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("if GroupChat.isGroup(conversation.thread), let pins, pinsFor?.accepts(currentContext()) == true {\n                        PinBarView(pins: pins, index: $pinIndex, pinsContext: pinsFor, current: { currentContext() }, stillShown: { pinsFor?.accepts(currentContext()) == true })"))
        let guarded = "if GroupChat.isGroup(conversation.thread), let pins, pinsFor?.accepts(currentContext()) == true { PinBarView(pins: pins, index: $pinIndex, pinsContext: pinsFor, current: { currentContext() }, stillShown: { pinsFor?.accepts(currentContext()) == true })"
        #expect(Self.count(of: "PinBarView(", in: inbox) == 2 && Self.count(of: guarded, in: Self.flat(inbox)) == 2, "both layouts of a chat show the bar only for a group in the live context")
        let loadPins = Self.section(of: inbox, from: "private func loadPins() async {", to: "    private func pin(_ messageId: String) async {")
        #expect(loadPins.contains("guard let conversation, GroupChat.hasRecords(conversation.thread) else { return }") && loadPins.contains("let started = currentContext()\n        guard started.userId != nil else { return }"))
        #expect(loadPins.contains("guard !Task.isCancelled, started.accepts(currentContext()) else { return }\n            pins = details.pins\n            pinsFor = started\n            canPin = GroupRecords.canPin(details)"))
        #expect(loadPins.contains("guard !Task.isCancelled, started.accepts(currentContext()) else { return }\n            session.handle(error)\n            if error.status == 403 || error.status == 404 {\n                pins = nil\n                pinsFor = nil\n                canPin = false\n            }"))
        #expect(Self.count(of: "error.status == 403 || error.status == 404", in: loadPins) == 1 && !loadPins.contains("pinIndex"))
        #expect(inbox.contains("if message.can == nil, canPin, let pins, pinsFor?.accepts(currentContext()) == true, GroupRecords.pinnable(kind: message.kind, body: message.body) {"), "the older menu only while the server sends no permissions for the message")
        #expect(inbox.contains("guard !message.deleted, message.can != nil else { return }") && inbox.contains("MessageActionMenu(message: message, pinned: menuPinned(message)"), "the menu of today takes its cards from the message's permissions")
        #expect(inbox.contains("if let pinId = GroupRecords.pinId(for: message.id, in: pins) {") && inbox.contains("Button(GroupDetailsCopy.unpin) { Task { await unpin(pinId) } }") && inbox.contains("Button(GroupDetailsCopy.pin) { Task { await pin(message.id) } }"))
        let bubble = Self.section(of: inbox, from: "    private func bubble(_ message: ChatMessage, threadKind: String) -> some View {", to: "\n    }\n")
        let lookAt = bubble.range(of: ".modifier(ChatBubbleOrEditingLook(mine: message.mine, announcement: message.isAnnouncement, editing: editingId == message.id))")?.lowerBound
        let menuAt = bubble.range(of: ".contextMenu { pinMenu(message) }")?.lowerBound
        #expect(inbox.contains("canPin = GroupRecords.canPin(details)") && lookAt != nil && menuAt != nil && lookAt! < menuAt!)
        #expect(inbox.components(separatedBy: ".contextMenu { pinMenu(message) }").count - 1 == 1 && !inbox.contains(".chatBubbleLook(mine: message.mine)\n                    .contextMenu { pinMenu(message) }"), "the one pin context menu follows the bubble-or-announcement look, never the plain look")
        #expect(inbox.contains(".task(id: loadedContext) { await loadPins() }") && inbox.contains(".onChange(of: session.dataVersion) { _, _ in Task { await loadPins() } }"))
        #expect(inbox.contains("toasts.success(GroupDetailsCopy.pinned)") && inbox.contains("toasts.success(GroupDetailsCopy.unpinned)"))
        let clear = Self.section(of: inbox, from: "private func clearConversation() {", to: "    private func dismissStaleAlias()")
        for line in ["showDetails = false", "pins = nil", "pinsFor = nil", "canPin = false", "pinIndex = 0", "conversation = nil", "showSettings = false"] { #expect(clear.contains(line), "\(line)") }
        let bar = Self.source("GroupDetailsScreen.swift")
        let pinbar = Self.section(of: bar, from: "struct PinBarView: View {", to: "\n}\n")
        #expect(pinbar.contains("let pinsContext: GroupContext?") && pinbar.contains("let current: @MainActor () -> GroupContext") && pinbar.contains("let stillShown: @MainActor () -> Bool"))
        #expect(pinbar.contains("@State private var openedPin: OpenedPin?") && bar.contains("private struct OpenedPin: Hashable {\n    let id: String\n    let context: GroupContext\n}"))
        #expect(pinbar.contains("Button {\n                    if let context = pinsContext { openedPin = OpenedPin(id: pin.id, context: context) }\n                }"), "the opening context and the pin id are captured when the bar is tapped")
        #expect(Self.flat(pinbar).contains(".navigationDestination(item: $openedPin) { pin in PinnedMessageScreen(record: GroupRecords.pin(withId: pin.id, in: pins), accepts: { pin.context.accepts(current()) && stillShown() }) }"), "the destination re-looks the pin up by id in the latest page and only under the captured context")
        #expect(!pinbar.contains("PinnedMessageScreen(record: pin)") && !pinbar.contains(".sheet(") && !pinbar.contains(".fullScreenCover") && Self.count(of: "PinnedMessageScreen(", in: pinbar) == 1)
        #expect(pinbar.contains("GroupDetailsCopy.pinCounter(index: shown, count: count)") && pinbar.contains("chevron.right") && !pinbar.contains("jump"))
        let pinned = Self.section(of: bar, from: "struct PinnedMessageScreen: View {", to: "    private func content(_ record: PinRecord)")
        #expect(pinned.contains("let record: PinRecord?") && pinned.contains("let accepts: @MainActor () -> Bool") && pinned.contains("if let record, accepts() { content(record) } else { Color.clear.onAppear { dismiss() } }"), "an absent pin or a context the thread no longer accepts dismisses the destination")
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func theGroupMenuKeepsSettingsAndAddsDetailsAndNoNotificationTierSurfaceOrMentionCodeIsPresent() {
        let inbox = Self.source("InboxScreens.swift")
        let menus = inbox.components(separatedBy: ".popover(isPresented: $menuOpen) {").dropFirst().map { String($0[..<($0.range(of: ".presentationCompactAdaptation(.popover)")?.lowerBound ?? $0.startIndex)]) }
        #expect(menus.count == 2, "both layouts of a chat have the menu")
        for menu in menus {
            #expect(menu.contains("ChatMenuRowLabel(title: GroupDetailsCopy.detailsTitle(kind: conversation.thread.kind)") && menu.contains(".accessibilityIdentifier(\"group.menu.details\")"))
            #expect(menu.contains("Button { menuOpen = false; showSettings = true } label: {") && menu.contains("ChatMenuRowLabel(title: GroupChatCopy.settings") && menu.contains(".accessibilityIdentifier(\"group.menu.settings\")"))
        }
        #expect(Self.flat(inbox).contains("GroupDetailsScreen(threadId: threadId, subtitle: GroupChat.header(conversation.thread)?.subtitle, kind: conversation.thread.kind, context: { currentContext() }) { page in pins = page pinsFor = currentContext() }"))
        #expect(!Self.source("GroupDetailsScreen.swift").contains("GroupContext.live(") && !Self.source("GroupDetailsScreen.swift").contains("GroupContext("))
        let ownScreen = Self.source("GroupDetailsScreen.swift")
        let notifications = Self.section(of: ownScreen, from: "private struct DetailsNotificationsRow: View {", to: "\n}\n")
        let pages = ownScreen.replacingOccurrences(of: notifications, with: "")
        #expect(!notifications.isEmpty && Self.count(of: "DetailsNotificationsRow(", in: pages) == 1 && !notifications.contains("session.api.run("), "one row, and it only reads")
        #expect(notifications.contains("NotificationsScreen(threadId: threadId, notify: $notify, mute: $mute, context: context"), "the row opens the shared Notifications page")
        #expect(!pages.contains("messagesNotify") && !pages.contains("NotifyState") && !pages.contains("NotifyOptions"))
        #expect(!ownScreen.contains("memberRef") && !ownScreen.contains("mention_invalid") && !ownScreen.contains("MentionDraft") && !ownScreen.contains("mentionPicker"))
        let calls = ["run(.announce,", "run(.pinMessage,", "run(.unpinMessage,", "run(.listMessagesAround,"]
        let announceFiles = Self.allSources().filter { source in calls.contains { source.text.contains($0) } }.map(\.name)
        #expect(announceFiles == ["EventCampActions.swift", "GroupDetailsScreen.swift", "InboxScreens.swift"])
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func theDetailsScreenInventsNoCopyBeyondTheFrozenR4StringsAndShowsMembersAndArtworkOnlyThroughTheBoundedServerProjectionAndTheAuthorizedFaceHelpers() {
        let details = Self.source("GroupDetailsScreen.swift")
        var literals: [String] = []
        var rest = Substring(details)
        while let start = rest.range(of: "Text(\"") {
            let after = rest[start.upperBound...]
            guard let end = after.firstIndex(of: "\"") else { break }
            literals.append(String(after[..<end]))
            rest = after[end...]
        }
        #expect(literals.isEmpty, "\(literals)")
        #expect(Self.count(of: "ContentUnavailableView(\"Something went wrong\"", in: details) == 1)
        #expect(!details.contains("author.photoUrl") && !details.contains("member.photoUrl") && !details.contains("member.id") && !details.contains("memberRef") && !details.contains("playerId"))
        #expect(Self.count(of: "details.members.enumerated()", in: details) == 1 && Self.count(of: ".members", in: details) == 3 && Self.count(of: "details.members", in: details) == 3)
        #expect(details.contains("ForEach(Array(details.members.enumerated()), id: \\.offset) { index, member in") && details.contains("FaceAvatar(face: member.face, size: 30)") && details.contains("Text(member.label.trimmingCharacters(in: .whitespacesAndNewlines)).fontWeight(.semibold)") && details.contains("Text(member.me ? GroupDetailsCopy.you : GroupDetailsCopy.coach).font(.caption).foregroundStyle(SagePaint.secondaryText)"))
        #expect(details.contains("Text(GroupMembers.heading(details)).accessibilityIdentifier(\"details.members.heading\")") && details.contains("if let footer = GroupMembers.footer(details) { Text(footer).epText(.secondary).accessibilityIdentifier(\"details.members.footer\") }"))
        let faceHelpers = Self.section(of: details, from: "struct RecordAvatar: View {", to: "struct PinnedMessageScreen: View {")
        #expect(faceHelpers.contains("FaceAvatar(face: author.face, size: size)") && faceHelpers.contains("case .generated(let name): Avatar(name: name, photoUrl: nil, size: size)") && faceHelpers.contains("case .photo(let name, let url): Avatar(name: name, photoUrl: url, size: size)"))
        #expect(Self.count(of: "Avatar(name:", in: faceHelpers) == 2 && Self.count(of: "case .", in: faceHelpers) == 3 && Self.count(of: "photoUrl: nil", in: faceHelpers) == 1 && !faceHelpers.contains("where "))
        let outsideHelpers = details.replacingOccurrences(of: faceHelpers, with: "").replacingOccurrences(of: "FaceAvatar(", with: "").replacingOccurrences(of: "RecordAvatar(", with: "")
        #expect(!outsideHelpers.contains("Avatar(") && Self.count(of: "RecordAvatar(author:", in: details) == 3 && Self.count(of: "FaceAvatar(", in: details) == 3)
        #expect(!details.contains("AppLink") && !details.contains("profileTap") && !details.contains("ChatProfileTap.destination") && !details.contains(".profile") && !details.contains("session.api.run(.players") && Self.count(of: "userId", in: details) == 2 && Self.count(of: "guard started.userId != nil else { return }", in: details) == 1)
        let open = Self.section(of: details, from: "    private func openMember(_ member: GroupDetailsMember) {", to: "\n    }\n")
        #expect(open.contains("switch GroupMemberTap.action(for: member) {") && Self.count(of: "navigator.open(", in: open) == 3 && Self.count(of: "navigator.open(", in: details) == 4 && !details.contains("member.tap"), "a member opens only what GroupMemberTap allows, the fourth way is the jump to the message")
        #expect(details.contains("Text(record.author.label)") && Self.count(of: "record.author.label", in: details) == 1)
        #expect(details.contains("fact(GroupDetailsCopy.description, details.description ?? GroupDetailsCopy.noDescription)"))
        #expect(!details.contains("details.can.edit") && !details.contains("\"Edit\"") && !details.contains("can.edit"))
    }
}
