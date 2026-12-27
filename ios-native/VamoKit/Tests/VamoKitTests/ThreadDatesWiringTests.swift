import Foundation
import Testing
@testable import VamoKit

struct ThreadDatesWiringTests {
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

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    @Test func theThreadDateCommandsAreUsedOnlyByTheThreadSurface() throws {
        try #require(Self.appSources != nil)
        var users: [String: [String]] = [:]
        for token in ["threadDates", "hideThreadDate", "restoreThreadDate"] {
            for (name, text) in Self.allSources() where text.contains(".\(token),") || text.contains(".\(token)") { users[token, default: []].append(name) }
        }
        #expect(users["threadDates"] == nil, "threadDates rows arrive on the thread read; no list call yet")
        #expect(users["hideThreadDate"] == ["InboxScreens.swift"])
        #expect(users["restoreThreadDate"] == nil, "restore is API-only until the list surfaces it")
    }

    @Test func theRemoveFlowKeepsContextAndReturnsToChat() throws {
        let root = try #require(Self.appSources)
        let inbox = try String(contentsOf: root.appendingPathComponent("InboxScreens.swift"), encoding: .utf8)
        #expect(inbox.contains("private func hideDate(_ row: ThreadDate) async {"))
        let body = inbox.components(separatedBy: "private func hideDate(_ row: ThreadDate) async {").last ?? ""
        let scoped = body.components(separatedBy: "\n    }\n").first ?? ""
        #expect(scoped.contains("started.accepts(currentContext())"), "the hide applies only for the context that asked for it")
        #expect(scoped.contains("popToRootTab(.chat)"), "a removed date returns to the chat list like the mock")
        #expect(inbox.contains("group.menu.remove-date") && inbox.contains("direct.menu.remove-date"))
        #expect(inbox.contains("thread.datebanner") && inbox.contains("Text(ArchivedChatsScreen.rowTitle(row))") && inbox.contains("Text(ClassChats.generalName)"))
        #expect(inbox.contains("await fullDetailsLink(thread, session: session, coachSide: coachSide, eventDetails: capabilities.enabled(.eventDetails))"))
        #expect(!inbox.contains("thread.dates.all") && !inbox.contains("Text(ThreadDateCopy.allDates)"))
    }

    @Test func thePinBarStepsBothWaysWithPositionAndStopsAtBothEnds() throws {
        try #require(Self.appSources != nil)
        let details = Self.source("GroupDetailsScreen.swift")
        #expect(details.contains("pinbar.prev") && details.contains("pinbar.next"))
        #expect(details.contains("GroupDetailsCopy.pinCounter(index: shown, count: count)"), "the counter reads Pin 1 of 2 between the steppers")
        #expect(details.contains("GroupDetailsCopy.pinPosition(index: shown, count: count)"), "position stays exposed for assistive tech")
        #expect(details.contains(".disabled(shown <= 0)") && details.contains(".disabled(shown >= count - 1)"), "first disables back, last disables forward, no wraparound")
    }
}
