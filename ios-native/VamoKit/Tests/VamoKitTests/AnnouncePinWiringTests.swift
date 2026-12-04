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

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("ANNOUNCE PIN gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func theNewCommandsAreUsedOnlyByTheDetailsAndThreadSurfacesAndEveryResponseIsAppliedOnlyForTheContextThatAskedForIt() {
        var users: [String: [String]] = [:]
        for token in ["messagesAnnounce", "messagesPin", "messagesUnpin", "messagesGroupDetails", "messagesGroupPins", "messagesGroupAnnouncements", "messagesReadAround"] {
            for (name, text) in Self.allSources() where text.contains(".\(token)") { users[token, default: []].append(name) }
        }
        #expect(users["messagesAnnounce"] == ["GroupDetailsScreen.swift"])
        #expect(users["messagesPin"] == ["InboxScreens.swift"] && users["messagesUnpin"] == ["InboxScreens.swift"])
        #expect(users["messagesReadAround"] == ["GroupDetailsScreen.swift"])
        #expect(Set(users["messagesGroupDetails"] ?? []) == ["GroupDetailsScreen.swift", "InboxScreens.swift"])
        let details = Self.source("GroupDetailsScreen.swift")
        let inbox = Self.source("InboxScreens.swift")
        #expect(Self.count(of: ".messagesAnnounce", in: details) == 1)
        let applies = Self.count(of: "started.accepts(context())", in: details)
        #expect(applies >= 9)
        for load in ["private func load() async {", "private func more() async {", "private func send() async {"] {
            let body = Self.section(of: details, from: load, to: "\n    }\n")
            #expect(body.contains("started.accepts(context())"), "\(load)")
        }
        for action in ["private func loadPins() async {", "private func pin(_ messageId: String) async {", "private func unpin(_ pinId: String) async {"] {
            let body = Self.section(of: inbox, from: action, to: "\n    }\n")
            #expect(body.contains("started.accepts(currentContext())"), "\(action)")
        }
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func announceShowsOnlyForTheServerFlagSendsExactlyOncePerTapKeepsTheDraftOnFailureAndNeverRetries() {
        let details = Self.source("GroupDetailsScreen.swift")
        #expect(details.contains("if GroupRecords.canAnnounce(details) {") && Self.count(of: "AnnounceScreen(", in: details) == 1)
        let send = Self.section(of: details, from: "    private func send() async {", to: "\nstruct PinnedMessageScreen")
        #expect(send.contains("guard let body = GroupRecords.announceBody(draft) else {") && send.contains("guard !busy else { return }") && send.contains("busy = true\n        defer { busy = false }"))
        let success = Self.section(of: send, from: "let change = try await", to: "} catch {")
        #expect(success.contains("draft = \"\"") && success.contains("toasts.success(GroupAnnounceCopy.success)") && success.contains("await posted(change)") && success.contains("dismiss()"))
        let failure = String(send[(send.range(of: "} catch {")?.lowerBound ?? send.startIndex)...])
        #expect(!failure.contains("draft = \"\"") && !failure.contains(".messagesAnnounce") && !failure.contains("dismiss()"))
        #expect(failure.contains("GroupRecords.outcomeUnknown(error)") && failure.contains(".messagesGroupPins"))
        #expect(!details.contains("while ") && !details.contains("retry") && !details.contains("Task.sleep") && !details.contains("Timer"))
        #expect(details.contains("Text(GroupAnnounceCopy.helper)") && !details.contains("Everyone is notified"))
        #expect(details.contains("MultilineField(label: GroupDetailsCopy.messageLabel, placeholder: GroupDetailsCopy.announcementPlaceholder"))
        #expect(details.contains("Button(GroupDetailsCopy.announce) { endEditingThen { Task { await send() } } }") && details.contains(".disabled(busy)"))
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func theJumpIsAReadOnlyBoundedWindowThatNeverMarksReadNeverWritesAndExistsOnlyForAServerJumpTarget() {
        let details = Self.source("GroupDetailsScreen.swift")
        let window = Self.section(of: details, from: "struct AnchoredMessagesScreen: View {", to: "\nstruct PinBarView")
        #expect(!window.isEmpty && window.contains(".messagesReadAround, ReadAroundInput(threadId: threadId, messageId: messageId)"))
        for forbidden in [".messagesRead,", "messagesMarkUnread", "messagesSend", "MessageComposer", "MultilineField", "while ", "Task.sleep", "markRead", "session.dataChanged()"] {
            #expect(!window.contains(forbidden), "\(forbidden)")
        }
        #expect(details.contains("if let target = GroupRecords.jumpTarget(record.jump) {") && details.contains("AnchoredMessagesScreen(threadId: threadId, messageId: target, context: context)"))
        #expect(Self.count(of: "AnchoredMessagesScreen(", in: details) == 1)
        let inbox = Self.source("InboxScreens.swift")
        #expect(!inbox.contains("AnchoredMessagesScreen") && !Self.section(of: details, from: "struct PinBarView: View {", to: "\n}\n").contains("AnchoredMessagesScreen"))
        #expect(window.contains("proxy.scrollTo(window.anchorId, anchor: .center)"))
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func theThreadShowsThePinBarOnlyForAGroupInTheLiveContextAndOffersPinAndUnpinOnlyToAServerCoachOnPinnableMessages() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("if GroupChat.isGroup(conversation.thread), let pins, pinsFor?.accepts(currentContext()) == true {\n                        PinBarView(pins: pins, index: $pinIndex)"))
        #expect(inbox.contains("if canPin, let pins, pinsFor?.accepts(currentContext()) == true, GroupRecords.pinnable(kind: message.kind, body: message.body) {"))
        #expect(inbox.contains("if let pinId = GroupRecords.pinId(for: message.id, in: pins) {") && inbox.contains("Button(GroupDetailsCopy.unpin) { Task { await unpin(pinId) } }") && inbox.contains("Button(GroupDetailsCopy.pin) { Task { await pin(message.id) } }"))
        #expect(inbox.contains("canPin = GroupRecords.canPin(details)") && inbox.contains(".chatBubbleLook(mine: message.mine)\n                    .contextMenu { pinMenu(message) }"))
        #expect(inbox.contains(".task(id: loadedContext) { await loadPins() }") && inbox.contains(".onChange(of: session.dataVersion) { _, _ in Task { await loadPins() } }"))
        #expect(inbox.contains("toasts.success(GroupDetailsCopy.pinned)") && inbox.contains("toasts.success(GroupDetailsCopy.unpinned)"))
        let clear = Self.section(of: inbox, from: "private func clearConversation() {", to: "    private func dismissStaleAlias()")
        for line in ["showDetails = false", "pins = nil", "pinsFor = nil", "canPin = false", "pinIndex = 0", "conversation = nil", "showSettings = false"] { #expect(clear.contains(line), "\(line)") }
        let bar = Self.source("GroupDetailsScreen.swift")
        let pinbar = Self.section(of: bar, from: "struct PinBarView: View {", to: "\n}\n")
        #expect(pinbar.contains("PinnedMessageScreen(record: pin)") && pinbar.contains("GroupDetailsCopy.nextPin(index: shown, count: count)") && !pinbar.contains("jump"))
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func theGroupMenuKeepsSettingsAndAddsDetailsAndNoNotificationTierSurfaceOrMentionCodeIsPresent() {
        let inbox = Self.source("InboxScreens.swift")
        let menu = Self.section(of: inbox, from: ".popover(isPresented: $menuOpen) {", to: ".presentationCompactAdaptation(.popover)")
        #expect(menu.contains("Text(GroupDetailsCopy.details)") && menu.contains(".accessibilityIdentifier(\"group.menu.details\")"))
        #expect(menu.contains("Button { menuOpen = false; showSettings = true } label: {") && menu.contains("Text(GroupChatCopy.settings)") && menu.contains(".accessibilityIdentifier(\"group.menu.settings\")"))
        #expect(inbox.contains("GroupDetailsScreen(threadId: threadId, context: { currentContext() }) { page in\n                    pins = page\n                    pinsFor = currentContext()"))
        #expect(!Self.source("GroupDetailsScreen.swift").contains("GroupContext.live(") && !Self.source("GroupDetailsScreen.swift").contains("GroupContext("))
        let ownScreen = Self.source("GroupDetailsScreen.swift")
        #expect(!ownScreen.contains("messagesNotify") && !ownScreen.contains("NotifyState") && !ownScreen.contains("NotifyOptions"))
        #expect(!ownScreen.contains("memberRef") && !ownScreen.contains("mention_invalid") && !ownScreen.contains("MentionDraft") && !ownScreen.contains("mentionPicker"))
        let announceFiles = Self.allSources().filter { $0.text.contains("messagesAnnounce") || $0.text.contains("messagesPin") || $0.text.contains("messagesUnpin") || $0.text.contains("messagesReadAround") }.map(\.name)
        #expect(announceFiles == ["GroupDetailsScreen.swift", "InboxScreens.swift"])
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func theDetailsScreenInventsNoCopyBeyondTheFrozenR4StringsAndShowsNoMembersPhotosOrAuthorIdentityBeyondTheServerLabel() {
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
        #expect(Self.count(of: "ContentUnavailableView(\"Something went wrong\"", in: details) == 2)
        #expect(!details.contains("author.photoUrl") && !details.contains(".members") && !details.contains("details.members") && !details.contains("Avatar("))
        #expect(details.contains("Text(record.author.label)") && Self.count(of: "record.author.label", in: details) == 1)
        #expect(details.contains("fact(GroupDetailsCopy.description, details.description ?? GroupDetailsCopy.noDescription)"))
        #expect(!details.contains("details.can.edit") && !details.contains("\"Edit\"") && !details.contains("can.edit"))
    }
}
