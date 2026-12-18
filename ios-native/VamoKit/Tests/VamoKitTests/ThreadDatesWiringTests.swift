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

    @Test func theThreadDateCommandsAreUsedOnlyByTheThreadSurface() {
        guard Self.appSources != nil else { return }
        var users: [String: [String]] = [:]
        for token in ["messagesThreadDates", "messagesHideThreadDate", "messagesRestoreThreadDate"] {
            for (name, text) in Self.allSources() where text.contains(".\(token)") { users[token, default: []].append(name) }
        }
        #expect(users["messagesThreadDates"] == nil, "threadDates rows arrive on the thread read; no list call yet")
        #expect(users["messagesHideThreadDate"] == ["InboxScreens.swift"])
        #expect(users["messagesRestoreThreadDate"] == nil, "restore is API-only until the list surfaces it")
    }

    @Test func theRemoveFlowKeepsContextAndReturnsToChat() {
        guard Self.appSources != nil else { return }
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("private func hideDate(_ row: ThreadDate) async {"))
        let body = inbox.components(separatedBy: "private func hideDate(_ row: ThreadDate) async {").last ?? ""
        let scoped = body.components(separatedBy: "\n    }\n").first ?? ""
        #expect(scoped.contains("started.accepts(currentContext())"), "the hide applies only for the context that asked for it")
        #expect(scoped.contains("popToRootTab(.chat)"), "a removed date returns to the chat list like the mock")
        #expect(inbox.contains("group.menu.remove-date") && inbox.contains("direct.menu.remove-date"))
        #expect(inbox.contains("thread.datebanner") && inbox.contains("thread.dates.all"))
    }

    @Test func thePinBarStepsBothWaysWithPositionAndStopsAtBothEnds() {
        guard Self.appSources != nil else { return }
        let details = Self.source("GroupDetailsScreen.swift")
        #expect(details.contains("pinbar.prev") && details.contains("pinbar.next"))
        #expect(details.contains("GroupDetailsCopy.nextPin(index: shown, count: count)"), "the next pin call stays: position reads through it")
        #expect(details.contains("GroupDetailsCopy.pinPosition(index: shown, count: count)"), "position stays exposed for assistive tech")
        #expect(details.contains(".disabled(shown <= 0)") && details.contains(".disabled(shown >= count - 1)"), "first disables back, last disables forward, no wraparound")
    }
}
