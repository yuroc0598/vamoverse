import Foundation
import Testing
@testable import VamoKit

struct ThreadPinWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("InboxScreens.swift"), encoding: .utf8)) ?? ""
    }

    private static func text(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, text($0)) }
    }

    @Test func thePinCommandsAreUsedOnlyByTheChatSurfaces() throws {
        try #require(Self.appSources != nil)
        var users: [String: [String]] = [:]
        for token in ["pinThread", "unpinThread", "moveThreadPin"] {
            for (name, text) in Self.allSources() where text.contains(".\(token)") { users[token, default: []].append(name) }
        }
        #expect(users["pinThread"] == ["InboxScreens.swift"])
        #expect(users["unpinThread"] == ["InboxScreens.swift"])
        #expect(users["moveThreadPin"] == ["InboxScreens.swift"])
    }

    @Test func theListHandleMenuAndDragRideTheSameMove() throws {
        try #require(Self.appSources != nil)
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("group.settings.pinTop") && inbox.contains("direct.settings.pinTop"))
        #expect(inbox.contains("chat.pinhandle.") && inbox.contains("chat.pinmenu.up") && inbox.contains("chat.pinmenu.down") && inbox.contains("chat.pinmenu.unpin"))
        #expect(inbox.contains("PinDropDelegate") && inbox.contains(".onDrag") && inbox.contains(".onDrop(of: [.text]"))
        #expect(inbox.contains("ThreadPinOrder.up(") && inbox.contains("ThreadPinOrder.down(") && inbox.contains("ThreadPinOrder.drop("))
    }

    @Test func theSettingsPinTapsRecordIntentSynchronously() throws {
        // 83w: a bare Task{} inside the settings List-row action never fired on
        // device (zero requests, zero toast). Both settings rows record a sync
        // intent and dispatch through .task; the guard warns instead of silent-return.
        try #require(Self.appSources != nil)
        let inbox = Self.source("InboxScreens.swift")
        #expect(!inbox.contains("Task { await togglePin"))
        #expect(inbox.components(separatedBy: "pinWant = !pinned").count == 3)
        #expect(inbox.components(separatedBy: ".task(id: pinWant)").count == 3)
        #expect(inbox.contains(".contentShape(Rectangle())"))
        #expect(inbox.components(separatedBy: "toasts.warn(ThreadPinTopCopy.notReady)").count == 6)
        for load in ["private func runUnblock() async {", "private func applyMode(_ mode: ClassChats.Mode) async {", "private func pickWeeks(_ weeks: Int?) async {"] {
            #expect(inbox.contains(load))
        }
        // The intent clears only after the send: nil-ing first cancels the dispatch task mid-flight (83z).
        #expect(!inbox.contains("pinWant = nil; await togglePin"))
        #expect(inbox.components(separatedBy: "await togglePin(!want); pinWant = nil").count == 3)
    }

    @Test func theRedsFixesHold() throws {
        // (1) membership-once: settings mute row reads the self-loaded membership, never the nil param.
        // (2) Rule A: a date's chat shows that date's own day and time with no All-dates button; Details still opens the date's page.
        try #require(Self.appSources != nil)
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("settingsRows(thread, membership: loadedMembership"))
        #expect(!inbox.contains("settingsRows(thread, membership: membership"))
        #expect(!inbox.contains("Button(ThreadDateCopy.allDates)"))
        #expect(!inbox.contains("thread.dates.all") && !inbox.contains("Text(ThreadDateCopy.allDates)"))
        #expect(inbox.contains("Text(ArchivedChatsScreen.rowTitle(row))"))
        #expect(inbox.contains("await fullDetailsLink(thread, session: session, coachSide: coachSide, eventDetails: capabilities.enabled(.eventDetails))"))
        // membership-once gate matches this literal: the pin load rides a second same-id task.
        #expect(inbox.contains(".task(id: context()) { await loadMembership() }"))
        #expect(!inbox.contains("await loadMembership(); await loadPinned()"))
    }
}