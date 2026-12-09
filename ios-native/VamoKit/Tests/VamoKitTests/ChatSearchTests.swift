import Foundation
import Testing
@testable import VamoKit

struct ChatSearchTests {
    private static func decode<T: Decodable>(_ type: T.Type, _ object: [String: Any]) throws -> T {
        try VamoJSON.decoder().decode(type, from: JSONSerialization.data(withJSONObject: object))
    }

    private static func hit(_ id: String, mine: Bool = false, label: String = "Swift Heron") -> [String: Any] {
        ["messageId": id, "text": "Bring the red balls", "sentAt": "2026-12-03T10:00:00.000Z", "sender": ["label": label, "shownAs": "alias", "mine": mine]]
    }

    private static func sample(_ id: String) -> ChatSearchHit {
        ChatSearchHit(messageId: id, text: id, sentAt: Date(timeIntervalSince1970: 0), sender: ChatSearchSender(label: "A", shownAs: "real", mine: false))
    }

    @Test func aPageDecodesOnlyTextDateAndTheAuthorizedSenderLabel() throws {
        let page = try Self.decode(ChatSearchPage.self, ["items": [Self.hit("msg_1"), Self.hit("msg_2", mine: true, label: "Maya Chen")], "next": "2026-12-03T10:00:00.000000Z~msg_2"])
        #expect(page.items.map(\.messageId) == ["msg_1", "msg_2"] && page.items.map(\.id) == ["msg_1", "msg_2"])
        #expect(page.items[0].text == "Bring the red balls" && page.items[0].sender == ChatSearchSender(label: "Swift Heron", shownAs: "alias", mine: false))
        #expect(page.next == "2026-12-03T10:00:00.000000Z~msg_2")
        let last = try Self.decode(ChatSearchPage.self, ["items": [], "next": NSNull()])
        #expect(last.items.isEmpty && last.next == nil)
        #expect(ChatSearchCopy.line(for: page.items[0], when: "Dec 3") == "Swift Heron · Dec 3")
        #expect(ChatSearchCopy.line(for: page.items[1], when: "Dec 3") == "Me · Dec 3")
    }

    @Test func aHitShowsTheServerAuthorizedMentionLabelOnlyWhereTheSpanLinesUpWithTheSnippet() throws {
        var withSpan = Self.hit("msg_1")
        withSpan["text"] = "Sarah, are you coming to clinic? @member"
        withSpan["mentionSpans"] = [["start": 33, "end": 40, "label": "Sarah Patel"]]
        let page = try Self.decode(ChatSearchPage.self, ["items": [withSpan], "next": NSNull()])
        #expect(page.items[0].displayString == "Sarah, are you coming to clinic? @Sarah Patel")
        #expect(page.items[0].text == "Sarah, are you coming to clinic? @member")

        var shifted = withSpan
        shifted["mentionSpans"] = [["start": 32, "end": 39, "label": "Sarah Patel"]]
        var unlabelled = withSpan
        unlabelled["mentionSpans"] = [["start": 33, "end": 40, "label": ""]]
        var malformed = withSpan
        malformed["mentionSpans"] = "oops"
        var absent = withSpan
        absent.removeValue(forKey: "mentionSpans")
        for object in [shifted, unlabelled, malformed, absent] {
            let hit = try Self.decode(ChatSearchPage.self, ["items": [object], "next": NSNull()]).items[0]
            #expect(hit.mentionSpans == nil && hit.displayString == "Sarah, are you coming to clinic? @member")
        }

        var clipped = Self.hit("msg_2")
        clipped["text"] = "…and then @member said yes…"
        clipped["mentionSpans"] = [["start": 10, "end": 17, "label": "Me"]]
        #expect(try Self.decode(ChatSearchPage.self, ["items": [clipped], "next": NSNull()]).items[0].displayString == "…and then @Me said yes…")
    }

    @Test func theInputsCarryOnlyTheThreadTheQueryAndTheExactMessageId() throws {
        func object<T: Encodable>(_ value: T) throws -> [String: Any] {
            try #require(try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(value)) as? [String: Any])
        }
        let first = try object(ChatThreadSearchInput(threadId: "cnv_1", q: "red"))
        #expect(Set(first.keys) == ["threadId", "q"] && first["q"] as? String == "red")
        let more = try object(ChatThreadSearchInput(threadId: "cnv_1", q: "red", after: "c", limit: 20))
        #expect(Set(more.keys) == ["threadId", "q", "after", "limit"])
        let openInput = try object(OpenSearchHitInput(threadId: "cnv_1", messageId: "msg_9"))
        #expect(Set(openInput.keys) == ["threadId", "messageId"])
        let search: Command<ChatThreadSearchInput, ChatSearchPage> = .messagesSearchThread
        let open: Command<OpenSearchHitInput, AnchoredWindow> = .messagesOpenSearchHit
        #expect(search.name == "messages.searchThread" && open.name == "messages.openSearchHit")
    }

    @Test func aBlankOrTooLongQueryIsNeverSent() {
        #expect(ChatSearch.query("   ") == nil && ChatSearch.query("") == nil)
        #expect(ChatSearch.query("  red  ") == "red")
        #expect(ChatSearch.query(String(repeating: "x", count: 80)) != nil && ChatSearch.query(String(repeating: "x", count: 81)) == nil)
    }

    @Test func aFailureIsNeverNoMatches() {
        #expect(ChatSearch.failure(APIError(code: "not_found", message: "x", status: 404)) == .unavailable)
        #expect(ChatSearch.failure(APIError(code: "forbidden", message: "x", status: 403)) == .unavailable)
        #expect(ChatSearch.failure(APIError(code: "internal", message: "x", status: 500)) == .failed)
        #expect(ChatSearch.failure(APIError(code: "network", message: "x", status: 0)) == .failed)
        let hits = [Self.sample("a")]
        #expect(ChatSearch.moreFailed(hits: hits, next: "c", error: APIError(code: "internal", message: "x", status: 500)) == .results(hits: hits, next: "c", more: .failed))
        #expect(ChatSearch.moreFailed(hits: hits, next: "c", error: APIError(code: "not_found", message: "x", status: 404)) == .unavailable)
        #expect(ChatSearchPhase.results(hits: [], next: nil, more: .idle) != .failed)
    }

    @Test func pagesAppendWithoutRepeatingAMessage() {
        let merged = ChatSearch.appended([Self.sample("a"), Self.sample("b")], ChatSearchPage(items: [Self.sample("b"), Self.sample("c")], next: nil))
        #expect(merged.map(\.messageId) == ["a", "b", "c"])
    }

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("ChatSearchScreen.swift").path) ? candidate : nil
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
        #expect(Self.appSources != nil || !required)
    }

    @Test(.enabled(if: ChatSearchTests.appSources != nil)) func theSearchCommandsAreUsedOnlyByTheSearchScreenAndEveryResponseIsAppliedOnlyForTheContextThatAskedForIt() {
        for token in [".messagesSearchThread", ".messagesOpenSearchHit"] {
            #expect(Self.allSources().filter { $0.text.contains(token) }.map(\.name) == ["ChatSearchScreen.swift"], "\(token)")
        }
        let screen = Self.source("ChatSearchScreen.swift")
        #expect(!screen.contains(".messagesSearch,") && !screen.contains(".messagesReadAround") && !screen.contains(".messagesRead,") && !screen.contains(".messagesMarkUnread"))
        for load in ["private func search() async {", "private func loadMore() async {"] {
            let body = Self.section(of: screen, from: load, to: "\n    }\n")
            #expect(body.contains("started.accepts(context())") && body.contains("gate.isNewest(sequence)"), "\(load)")
        }
        let window = Self.section(of: screen, from: "private func load() async {", to: "\n    }\n")
        #expect(window.contains("started.accepts(context())") && window.contains("OpenSearchHitInput(threadId: threadId, messageId: messageId)"))
        #expect(!screen.contains("Task.sleep") && !screen.contains("Timer") && !screen.contains("while "))
        #expect(!screen.contains("UserDefaults") && !screen.contains("@AppStorage") && !screen.contains("SceneStorage") && !screen.contains("print("))
        #expect(!screen.contains("photoUrl") && !screen.contains("senderProfile") && !screen.contains("Avatar"))
        #expect(screen.contains("ChatSearchCopy.backToChat") && screen.contains("backToChat()"))
    }

    @Test(.enabled(if: ChatSearchTests.appSources != nil)) func searchIsFirstInBothMenusAndTheGroupAndDirectSettingsDestinationsAreKept() {
        let inbox = Self.source("InboxScreens.swift")
        let group = Self.section(of: inbox, from: ".popover(isPresented: $menuOpen) {", to: ".presentationCompactAdaptation(.popover)")
        let search = group.range(of: "group.menu.search"), details = group.range(of: "group.menu.details"), settings = group.range(of: "group.menu.settings")
        #expect(search != nil && details != nil && settings != nil)
        if let search, let details, let settings { #expect(search.lowerBound < details.lowerBound && details.lowerBound < settings.lowerBound) }
        #expect(group.contains("Button { menuOpen = false; showSearch = true } label: {") && group.contains("Label(ChatSearchCopy.menu, systemImage: \"magnifyingglass\")"))
        let direct = Self.section(of: inbox, from: "private struct DirectMenuButton: View {", to: "private struct DirectSettingsScreen")
        let first = direct.range(of: "direct.menu.search"), second = direct.range(of: "direct.menu.settings")
        #expect(first != nil && second != nil)
        if let first, let second { #expect(first.lowerBound < second.lowerBound) }
        #expect(!direct.contains("Details") && !direct.contains("Leave") && !direct.contains("Archive"))
        #expect(inbox.contains("DirectMoreToolbar(openSearch: { showSearch = true }, openSettings: { showSettings = true }, openInvite: openInvite, restingBackingHidden: scheme == .light)") && inbox.contains("ToolbarItem(placement: .topBarTrailing) { DirectMenuButton(openSearch: openSearch, openSettings: openSettings, openInvite: openInvite) }"))
        #expect(inbox.contains("ChatSearchScreen(threadId: threadId, context: { currentContext() }, backToChat: { showSearch = false })"))
        #expect(inbox.contains("        showSearch = false\n        pins = nil"))
        #expect(inbox.contains("DirectSettingsScreen(threadId: threadId, thread: conversation.thread, mute: $muteState)"))
    }
}
