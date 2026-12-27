import Foundation
import Testing
@testable import VamoKit

struct GroupPostingNoticeTests {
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

    private static func conversations() throws -> [(file: String, conversation: Conversation)] {
        try FixtureTests.fixtures.filter { $0.file.hasPrefix("messages.read.") && !$0.isError }.map { fixture in
            (fixture.file, try FixtureTests.decode(fixture.data, as: Conversation.self))
        }
    }

    private func thread(kind: String = "event", mode: String? = "announcement", cantSend: String?, coach: Bool? = false) -> Conversation.Thread {
        Conversation.Thread(id: "cnv_1", title: "Junior Development", kind: kind, subtitle: nil, coach: coach, cantSend: cantSend, mode: mode)
    }

    private static let serverAnnouncement = "Only Alex Rivera can post here. Your reply goes to them privately."

    @Test func theRecordedAnnouncementOnlyGroupReadsShowTheCoachPostingNoticeAndNeverThePrivateReplyPromiseOrTheCoachName() throws {
        let restricted = try Self.conversations().filter { ChatList.isGroup($0.conversation.thread.kind) && $0.conversation.thread.cantSend != nil }
        #expect(restricted.map(\.file).sorted() == ["messages.read.parent.group.json", "messages.read.player.created-group-announcement.json"])
        for item in restricted {
            #expect(item.conversation.thread.mode == "announcement" && item.conversation.thread.cantSend == Self.serverAnnouncement, "\(item.file)")
            #expect(DirectChat.footer(item.conversation.thread) == .restricted("Only the coach can post here."), "\(item.file)")
            let shown = DirectChat.restriction(item.conversation.thread) ?? ""
            #expect(!shown.localizedCaseInsensitiveContains("reply") && !shown.contains("privately") && !shown.contains("Alex") && !shown.contains("Rivera"), "\(item.file)")
            #expect(!item.conversation.messages.isEmpty, "history stays readable in \(item.file)")
        }
    }

    @Test func everyRecordedGroupReadWithoutARestrictionKeepsTheComposerIncludingTheOwnerAndPastGroups() throws {
        let free = try Self.conversations().filter { ChatList.isGroup($0.conversation.thread.kind) && $0.conversation.thread.cantSend == nil }
        #expect(free.count >= 10)
        for item in free { #expect(DirectChat.footer(item.conversation.thread) == .composer, "\(item.file)") }
        let ownerAnnouncement = try #require(free.first { $0.file == "messages.read.coach.group.json" })
        #expect(ownerAnnouncement.conversation.thread.mode == "announcement" && ownerAnnouncement.conversation.thread.coach == true)
        #expect(DirectChat.footer(ownerAnnouncement.conversation.thread) == .composer, "announcement mode alone never restricts the owner")
    }

    @Test func everyRecordedDirectAndPairReadKeepsTheExactFooterItHadBefore() throws {
        let oneToOne = try Self.conversations().filter { DirectChat.isOneToOne($0.conversation.thread) }
        #expect(oneToOne.count >= 20)
        for item in oneToOne {
            let text = item.conversation.thread.cantSend
            let expected: DirectChat.Footer
            if item.conversation.thread.pairBlocked == true {
                expected = .restricted("You reported \(item.conversation.thread.title). You can't message, book or invite each other.")
            } else {
                expected = text.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }.map(DirectChat.Footer.restricted) ?? .composer
            }
            #expect(DirectChat.footer(item.conversation.thread) == expected, "\(item.file)")
        }
        #expect(oneToOne.contains { DirectChat.footer($0.conversation.thread) != .composer })
    }

    @Test func theNoticeIsChosenOnlyByANonblankServerRestrictionAndOtherServerReasonsAreShownAsTheServerWordedThem() {
        #expect(DirectChat.footer(thread(cantSend: Self.serverAnnouncement)) == .restricted("Only the coach can post here."))
        let blocked = "Alex Rivera isn’t taking bookings or messages from you."
        #expect(DirectChat.footer(thread(cantSend: blocked)) == .restricted(blocked), "an announcement-mode group does not relabel a different server reason")
        #expect(DirectChat.footer(thread(mode: "chat", cantSend: blocked)) == .restricted(blocked))
        #expect(DirectChat.footer(thread(mode: "chat", cantSend: Self.serverAnnouncement)) == .restricted(Self.serverAnnouncement), "the coach-posting wording is picked only for announcement mode")
        #expect(DirectChat.footer(thread(mode: nil, cantSend: blocked)) == .restricted(blocked))
        for kind in ["offering", "event", "group"] {
            #expect(DirectChat.footer(thread(kind: kind, cantSend: Self.serverAnnouncement)) == .restricted("Only the coach can post here."), "\(kind)")
        }
        for none in [nil, "", " ", "\n\t  "] as [String?] {
            #expect(DirectChat.footer(thread(cantSend: none)) == .composer, "\(String(describing: none))")
        }
        #expect(DirectChat.footer(thread(mode: "announcement", cantSend: nil, coach: true)) == .composer, "a role or mode alone is never a restriction")
        #expect(DirectChat.footer(thread(mode: "announcement", cantSend: nil, coach: false)) == .composer)
        #expect(DirectChat.footer(thread(cantSend: blocked, coach: true)) == .restricted(blocked), "the server text decides, not the coach flag")
        #expect(DirectChat.footer(thread(kind: "mystery", cantSend: blocked)) == .composer && DirectChat.footer(thread(kind: "", cantSend: blocked)) == .composer, "unsupported kinds are untouched")
    }

    @Test func oneToOneRestrictionsAreStillReturnedVerbatimAndNeverRewrittenByTheGroupNotice() {
        for kind in ["direct", "pair"] {
            let t = Conversation.Thread(id: "c", title: "Alex Rivera", kind: kind, cantSend: Self.serverAnnouncement, mode: "announcement")
            #expect(DirectChat.restriction(t) == Self.serverAnnouncement, "\(kind)")
        }
        #expect(GroupChat.postingNotice(Conversation.Thread(id: "c", title: "T", kind: "direct", cantSend: "x")) == nil)
    }

    @Test(.enabled(if: GroupPostingNoticeTests.appSources != nil)) func theRestrictedBranchShowsTheNoticeWithAReplyButtonThatOpensTheCoachChatPrefilled() throws {
        let inbox = Self.source("InboxScreens.swift")
        let footer = Self.section(of: inbox, from: "switch DirectChat.footer(conversation.thread) {", to: ".navigationTitle(DirectChat.isOneToOne")
        #expect(!footer.isEmpty)
        #expect(footer.contains("case .composer:"))
        let restricted = Self.section(of: footer, from: "case .restricted(let text):", to: "\u{1}")
        let branch = restricted.isEmpty ? (footer.components(separatedBy: "case .restricted(let text):").last ?? "") : restricted
        #expect(branch.contains("ReplyPrivatelyFooter(text: text, thread: conversation.thread)"))
        let reply = Self.source("ReplyPrivatelyFooter.swift")
        #expect(!reply.isEmpty)
        for token in ["Text(text)", ".font(.subheadline).foregroundStyle(SagePaint.secondaryText)", ".multilineTextAlignment(.center)", ".frame(maxWidth: .infinity, minHeight: 44)", ".accessibilityIdentifier(\"conversation.restricted\")"] {
            #expect(reply.contains(token), "\(token)")
        }
        #expect(reply.contains("thread.replyPrivately?.providerId") && reply.contains("Button(GroupChatCopy.reply)"))
        #expect(reply.contains(".accessibilityIdentifier(\"conversation.replyPrivately\")"))
        #expect(reply.contains(".startThread, StartThreadInput(providerId: providerId)"))
        #expect(reply.contains("navigator.open(.conversation(id: started.threadId)"))
        #expect(reply.contains("GroupChatCopy.replyPrefill(classTitle: thread.title)"))
        #expect(reply.contains("\"vv.prefillComposer\"") && reply.contains("\"threadId\": started.threadId") && reply.contains("\"text\": prefill"))
        var offenders: [String] = []
        if let root = Self.appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) {
            for name in names where name.hasSuffix(".swift") && Self.source(name).contains("replyPrivately") { offenders.append(name) }
        }
        #expect(Set(offenders) == ["ReplyPrivatelyFooter.swift"], "the private reply lives only in its footer: \(offenders)")
    }

    @Test func theAnnouncementNoticeNamesTheCoachWhenTheServerSendsAReplyTarget() {
        let server = "Only Alex Rivera can post here. Your reply goes to them privately."
        let thread = Conversation.Thread(id: "c", title: "Little Aces", kind: "offering", cantSend: server, replyPrivately: ReplyPrivate(coach: "Alex Rivera", connected: true, providerId: "prv_1"), mode: "announcement")
        #expect(GroupChat.postingNotice(thread) == "Only Alex posts here.")
        #expect(DirectChat.restriction(thread) == "Only Alex posts here.")
        #expect(DirectChat.footer(thread) == .restricted("Only Alex posts here."))
        #expect(GroupChatCopy.replyPrefill(classTitle: "Little Aces (6–9)") == "About Little Aces (6–9): ")
        let silent = Conversation.Thread(id: "c", title: "Little Aces", kind: "offering", cantSend: server, mode: "announcement")
        #expect(GroupChat.postingNotice(silent) == GroupChatCopy.coachPostsHere)
    }
}
