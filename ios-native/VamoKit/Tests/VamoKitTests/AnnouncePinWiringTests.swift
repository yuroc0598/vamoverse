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
        #expect(Set(users["messagesGroupDetails"] ?? []) == ["GroupDetailsScreen.swift", "GroupDetailsEditScreen.swift", "InboxScreens.swift"])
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
        #expect(inbox.contains("if GroupChat.isGroup(conversation.thread), let pins, pinsFor?.accepts(currentContext()) == true {\n                        PinBarView(pins: pins, index: $pinIndex, pinsContext: pinsFor, current: { currentContext() }, stillShown: { pinsFor?.accepts(currentContext()) == true })"))
        #expect(Self.count(of: "PinBarView(", in: inbox) == 1 && !inbox.contains("PinBarView(pins: pins, index: $pinIndex)"))
        let loadPins = Self.section(of: inbox, from: "private func loadPins() async {", to: "    private func pin(_ messageId: String) async {")
        #expect(loadPins.contains("guard let conversation, GroupChat.hasRecords(conversation.thread) else { return }") && loadPins.contains("let started = currentContext()\n        guard started.userId != nil else { return }"))
        #expect(loadPins.contains("guard !Task.isCancelled, started.accepts(currentContext()) else { return }\n            pins = details.pins\n            pinsFor = started\n            canPin = GroupRecords.canPin(details)"))
        #expect(loadPins.contains("guard !Task.isCancelled, started.accepts(currentContext()) else { return }\n            session.handle(error)\n            if error.status == 403 || error.status == 404 {\n                pins = nil\n                pinsFor = nil\n                canPin = false\n            }"))
        #expect(Self.count(of: "error.status == 403 || error.status == 404", in: loadPins) == 1 && !loadPins.contains("pinIndex"))
        #expect(inbox.contains("if canPin, let pins, pinsFor?.accepts(currentContext()) == true, GroupRecords.pinnable(kind: message.kind, body: message.body) {"))
        #expect(inbox.contains("if let pinId = GroupRecords.pinId(for: message.id, in: pins) {") && inbox.contains("Button(GroupDetailsCopy.unpin) { Task { await unpin(pinId) } }") && inbox.contains("Button(GroupDetailsCopy.pin) { Task { await pin(message.id) } }"))
        #expect(inbox.contains("canPin = GroupRecords.canPin(details)") && inbox.contains(".chatBubbleOrAnnouncementLook(mine: message.mine, announcement: message.isAnnouncement)\n                    .contextMenu { pinMenu(message) }"))
        #expect(inbox.components(separatedBy: ".contextMenu { pinMenu(message) }").count - 1 == 1 && !inbox.contains(".chatBubbleLook(mine: message.mine)\n                    .contextMenu { pinMenu(message) }"), "the one pin context menu follows the bubble-or-announcement look, never the plain look")
        #expect(inbox.contains(".task(id: loadedContext) { await loadPins() }") && inbox.contains(".onChange(of: session.dataVersion) { _, _ in Task { await loadPins() } }"))
        #expect(inbox.contains("toasts.success(GroupDetailsCopy.pinned)") && inbox.contains("toasts.success(GroupDetailsCopy.unpinned)"))
        let clear = Self.section(of: inbox, from: "private func clearConversation() {", to: "    private func dismissStaleAlias()")
        for line in ["showDetails = false", "pins = nil", "pinsFor = nil", "canPin = false", "pinIndex = 0", "conversation = nil", "showSettings = false"] { #expect(clear.contains(line), "\(line)") }
        let bar = Self.source("GroupDetailsScreen.swift")
        let pinbar = Self.section(of: bar, from: "struct PinBarView: View {", to: "\n}\n")
        #expect(pinbar.contains("let pinsContext: GroupContext?") && pinbar.contains("let current: @MainActor () -> GroupContext") && pinbar.contains("let stillShown: @MainActor () -> Bool"))
        #expect(pinbar.contains("@State private var openedPinId: String?") && pinbar.contains("@State private var openedContext: GroupContext?"))
        #expect(pinbar.contains("Button {\n                    openedPinId = pin.id\n                    openedContext = pinsContext\n                    presented = true\n                }"), "the opening context and the pin id are captured when the bar is tapped")
        #expect(pinbar.contains(".navigationDestination(isPresented: $presented) {\n                if let id = openedPinId, let context = openedContext {\n                    PinnedMessageScreen(record: GroupRecords.pin(withId: id, in: pins), accepts: { context.accepts(current()) && stillShown() })"), "the destination re-looks the pin up by id in the latest page and only under the captured context")
        #expect(!pinbar.contains("PinnedMessageScreen(record: pin)") && !pinbar.contains(".sheet(") && !pinbar.contains(".fullScreenCover") && Self.count(of: "PinnedMessageScreen(", in: pinbar) == 1)
        #expect(pinbar.contains("GroupDetailsCopy.nextPin(index: shown, count: count)") && !pinbar.contains("jump"))
        let pinned = Self.section(of: bar, from: "struct PinnedMessageScreen: View {", to: "    private func content(_ record: PinRecord)")
        #expect(pinned.contains("let record: PinRecord?") && pinned.contains("let accepts: @MainActor () -> Bool") && pinned.contains("if let record, accepts() { content(record) } else { Color.clear.onAppear { dismiss() } }"), "an absent pin or a context the thread no longer accepts dismisses the destination")
    }

    @Test(.enabled(if: AnnouncePinWiringTests.appSources != nil)) func theGroupMenuKeepsSettingsAndAddsDetailsAndNoNotificationTierSurfaceOrMentionCodeIsPresent() {
        let inbox = Self.source("InboxScreens.swift")
        let menu = Self.section(of: inbox, from: ".popover(isPresented: $menuOpen) {", to: ".presentationCompactAdaptation(.popover)")
        #expect(menu.contains("Text(GroupDetailsCopy.details)") && menu.contains(".accessibilityIdentifier(\"group.menu.details\")"))
        #expect(menu.contains("Button { menuOpen = false; showSettings = true } label: {") && menu.contains("Label(GroupChatCopy.settings, systemImage: \"gearshape\")") && menu.contains(".accessibilityIdentifier(\"group.menu.settings\")"))
        #expect(inbox.contains("GroupDetailsScreen(threadId: threadId, subtitle: GroupChat.header(conversation.thread)?.subtitle, context: { currentContext() }) { page in\n                    pins = page\n                    pinsFor = currentContext()"))
        #expect(!Self.source("GroupDetailsScreen.swift").contains("GroupContext.live(") && !Self.source("GroupDetailsScreen.swift").contains("GroupContext("))
        let ownScreen = Self.source("GroupDetailsScreen.swift")
        #expect(!ownScreen.contains("messagesNotify") && !ownScreen.contains("NotifyState") && !ownScreen.contains("NotifyOptions"))
        #expect(!ownScreen.contains("memberRef") && !ownScreen.contains("mention_invalid") && !ownScreen.contains("MentionDraft") && !ownScreen.contains("mentionPicker"))
        let announceFiles = Self.allSources().filter { $0.text.contains("messagesAnnounce") || $0.text.contains("messagesPin") || $0.text.contains("messagesUnpin") || $0.text.contains("messagesReadAround") }.map(\.name)
        #expect(announceFiles == ["GroupDetailsScreen.swift", "InboxScreens.swift"])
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
        #expect(Self.count(of: "ContentUnavailableView(\"Something went wrong\"", in: details) == 2)
        #expect(!details.contains("author.photoUrl") && !details.contains("member.photoUrl") && !details.contains("member.id") && !details.contains("memberRef") && !details.contains("playerId"))
        #expect(Self.count(of: "details.members.enumerated()", in: details) == 1 && Self.count(of: ".members", in: details) == 3 && Self.count(of: "details.members", in: details) == 3)
        #expect(details.contains("ForEach(Array(details.members.enumerated()), id: \\.offset) { index, member in") && details.contains("FaceAvatar(face: member.face, size: 30)") && details.contains("Text(member.label.trimmingCharacters(in: .whitespacesAndNewlines)).fontWeight(.semibold)") && details.contains("Text(member.me ? GroupDetailsCopy.you : GroupDetailsCopy.coach).font(.caption).foregroundStyle(SagePaint.secondaryText)"))
        #expect(details.contains("Text(GroupMembers.heading(details)).accessibilityIdentifier(\"details.members.heading\")") && details.contains("if let footer = GroupMembers.footer(details) { Text(footer).epText(.secondary).accessibilityIdentifier(\"details.members.footer\") }"))
        let faceHelpers = Self.section(of: details, from: "struct RecordAvatar: View {", to: "struct PinnedMessageScreen: View {")
        #expect(faceHelpers.contains("FaceAvatar(face: author.face, size: size)") && faceHelpers.contains("case .generated(let name): Avatar(name: name, photoUrl: nil, size: size)") && faceHelpers.contains("case .photo(let name, let url): Avatar(name: name, photoUrl: url, size: size)"))
        #expect(Self.count(of: "Avatar(name:", in: faceHelpers) == 2 && Self.count(of: "case .", in: faceHelpers) == 3 && Self.count(of: "photoUrl: nil", in: faceHelpers) == 1 && !faceHelpers.contains("where "))
        let outsideHelpers = details.replacingOccurrences(of: faceHelpers, with: "").replacingOccurrences(of: "FaceAvatar(", with: "").replacingOccurrences(of: "RecordAvatar(", with: "")
        #expect(!outsideHelpers.contains("Avatar(") && Self.count(of: "RecordAvatar(author:", in: details) == 3 && Self.count(of: "FaceAvatar(", in: details) == 3)
        #expect(!details.contains("AppLink") && !details.contains("profileTap") && !details.contains("ChatProfileTap.destination") && !details.contains(".profile") && !details.contains("session.api.run(.players") && Self.count(of: "userId", in: details) == 2 && Self.count(of: "guard started.userId != nil else { return }", in: details) == 2)
        #expect(details.contains("Text(record.author.label)") && Self.count(of: "record.author.label", in: details) == 1)
        #expect(details.contains("fact(GroupDetailsCopy.description, details.description ?? GroupDetailsCopy.noDescription)"))
        #expect(!details.contains("details.can.edit") && !details.contains("\"Edit\"") && !details.contains("can.edit"))
    }
}
