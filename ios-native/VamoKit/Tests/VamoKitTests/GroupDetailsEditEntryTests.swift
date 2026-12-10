import Foundation
import Testing
@testable import VamoKit

struct GroupDetailsEditEntryTests {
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

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    @Test(.enabled(if: GroupDetailsEditEntryTests.appSources != nil)) func editIsOneTrailingNavigationLinkShownOnlyForTheServersCapabilityAndNeverADeadControl() {
        let screen = Self.source("GroupDetailsScreen.swift")
        let toolbar = Self.section(of: screen, from: "        .toolbar {", to: "        .task(id: context())")
        #expect(!toolbar.isEmpty)
        let entry = Self.section(of: screen, from: "            if let details, let opened = loadedFor, GroupDetailsEdit.offered(details, loaded: opened, current: context()) {", to: "        .task(id: context())")
        #expect(entry.contains("ToolbarItem(placement: .topBarTrailing) {") && entry.contains("Button { push = .edit } label: {") && !entry.contains("NavigationLink") && entry.contains("Text(GroupDetailsEditCopy.edit)"))
        #expect(entry.contains(".accessibilityIdentifier(\"details.edit\")"))
        #expect(Self.count(of: "GroupDetailsEditScreen(", in: screen) == 1 && Self.count(of: "GroupDetailsEdit.offered(", in: screen) == 1 && Self.count(of: "GroupDetailsEdit.canEdit(", in: screen) == 0)
        #expect(screen.contains("        case .edit:\n            if let details, let opened = loadedFor {\n                GroupDetailsEditScreen(threadId: threadId, details: details, opened: opened, context: context) { fresh in adopt(fresh) }"))
        #expect(screen.contains(".navigationDestination(item: $push) { destination($0) }") && screen.contains(".onChange(of: context()) { _, _ in push = nil }"))
        for token in ["Button(", "onTapGesture", "disabled", "\"Edit\"", "can.edit", "dismiss"] { #expect(!toolbar.contains(token), "\(token)") }
    }

    @Test(.enabled(if: GroupDetailsEditEntryTests.appSources != nil)) func theParentReplacesItsDetailsOnlyFromTheReadTheEditScreenHandsBackAndKeepsItsOwnContext() {
        let screen = Self.source("GroupDetailsScreen.swift")
        let adopt = Self.section(of: screen, from: "    private func adopt(_ fresh: GroupDetails) {", to: "    private func more() async {")
        #expect(adopt.contains("details = fresh") && adopt.contains("announcements = fresh.announcements") && adopt.contains("loadedFor = context()") && adopt.contains("failed = nil") && adopt.contains("changed(fresh.pins)"))
        #expect(Self.count(of: "adopt(", in: screen) == 2)
        #expect(!adopt.contains("draft") && !adopt.contains("session.api"))
    }

    @Test(.enabled(if: GroupDetailsEditEntryTests.appSources != nil)) func theDetailsHeaderKeepsItsNativeBackTheSubtitleAndAnnounceBesideTheEditEntry() {
        let screen = Self.source("GroupDetailsScreen.swift")
        #expect(screen.contains("ToolbarItem(placement: .principal) { GroupDetailsTitleView("))
        #expect(screen.contains(".frame(maxWidth: GroupDetailsLook.titleMaxWidth)"), "the long title is capped so Edit stays out of the toolbar overflow menu")
        #expect(Self.count(of: "AnnounceScreen(", in: screen) == 1)
        #expect(Self.count(of: ".toolbar {", in: screen) == 1 && Self.count(of: "ToolbarItem(", in: screen) == 4, "one bar; the trailing entry renders per-glass branches")
    }
}
