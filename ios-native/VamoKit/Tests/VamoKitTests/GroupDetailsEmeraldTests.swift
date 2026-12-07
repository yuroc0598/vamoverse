import Foundation
import Testing
@testable import VamoKit

struct GroupDetailsEmeraldTests {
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

    @Test func theTextRolesGroupDetailsUsesClearTheirRenderedBackgroundsAtTheOrdinaryTextRatio() {
        let stops = EmeraldPearl.greenBackdropStops()
        #expect(stops.count == 3)
        for stop in stops {
            #expect(EmeraldPearl.contrast(EmeraldPearl.text(.primary, on: .green), over: stop) >= 4.5, "title and Edit label on the header gradient \(stop)")
            #expect(EmeraldPearl.contrast(EmeraldPearl.text(.secondary, on: .green), over: stop) >= 4.5, "subtitle on the header gradient \(stop)")
        }
        for role in [EPTextRole.primary, .secondary, .accent, .destructive] {
            #expect(EmeraldPearl.contrast(EmeraldPearl.text(role, on: .white), over: EmeraldPearl.white) >= 4.5, "\(role) on the white sheet")
        }
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.readable), over: EmeraldPearl.pearl) >= 4.5, "Admin marker label on its Pearl capsule")
        let announce = EmeraldPearl.button(.primary, on: .white)
        #expect(announce.fill == EPColor(EmeraldPearl.green) && EmeraldPearl.contrast(announce.foreground, over: EmeraldPearl.green) >= 4.5, "Announce and Save labels on Emerald")
    }

    @Test(.enabled(if: GroupDetailsEmeraldTests.appSources != nil)) func everyDetailsScreenSitsInTheFoundationShellAndTheTextRolesComeFromTheFoundationNotTheSystemGrays() {
        let details = Self.source("GroupDetailsScreen.swift")
        let owned = Self.section(of: details, from: "struct GroupDetailsScreen: View {", to: "struct AnnouncementLabel: View {")
        #expect(!owned.isEmpty)
        #expect(Self.count(of: "var body: some View { chatBody.chatScreen() }", in: owned) == 2, "Details and Announce")
        #expect(Self.count(of: "var body: some View { chatBody.chatScreen() }", in: Self.source("GroupDetailsEditScreen.swift")) == 1)
        #expect(Self.count(of: "var body: some View { chatBody.chatScreen() }", in: Self.source("AdultGroupMounts.swift")) >= 1)
        #expect(!owned.contains(".foregroundStyle(.secondary)") && !owned.contains("Color.secondary"), "no system gray on the white sheet in Details or Announce")
        for token in ["epText(.secondary)", "epRow()", "EPButtonStyle(role: .secondary, surface: .green, fillsWidth: false)"] {
            #expect(owned.contains(token), "\(token)")
        }
        #expect(details.contains("Text(subtitle).font(.caption).epText(.secondary, surface: .green)"), "the header subtitle is the soft white that clears the gradient")
        let edit = Self.source("GroupDetailsEditScreen.swift")
        #expect(!edit.contains(".foregroundStyle(.secondary)") && !edit.contains(".foregroundStyle(.red)") && edit.contains(".epText(.destructive)") && edit.contains("EPButtonStyle(role: .primary)"))
        let adult = Self.source("AdultGroupAdminViews.swift")
        let adultDetails = Self.section(of: adult, from: "private struct AdultGroupMemberRow: View {", to: "struct AdultGroupSettingsAdminSection: View {")
        #expect(!adultDetails.contains("Color.red") && !adultDetails.contains("Color.secondary") && !adultDetails.contains(".quaternary") && !adultDetails.contains(".foregroundStyle(.secondary)"))
        #expect(adultDetails.contains(".epModalSheet()") && adultDetails.contains(".scrollContentBackground(.hidden)"))
    }

    @Test(.enabled(if: GroupDetailsEmeraldTests.appSources != nil)) func theAppearanceChangesNoPermissionGateNavigationOrActionOfDetailsEditRenameOrAnnounce() {
        let details = Self.source("GroupDetailsScreen.swift")
        for token in ["if GroupRecords.canAnnounce(details) {", "if let details, let opened = loadedFor, GroupDetailsEdit.offered(details, loaded: opened, current: context()) {",
                      "Button { push = .edit } label: {", "Button { push = .announce } label: {", "AnnounceScreen(threadId: threadId, context: context) { change in await posted(change) }",
                      ".navigationDestination(item: $push) { destination($0) }", "Button(GroupDetailsCopy.announce) { endEditingThen { Task { await send() } } }"] {
            #expect(details.contains(token), "\(token)")
        }
        #expect(!details.contains("navigationBarBackButtonHidden") && !details.contains("NavigationLink"), "Back stays the system Back")
        #expect(Self.count(of: "AnnounceScreen(", in: details) == 1 && Self.count(of: "GroupDetailsEditScreen(", in: details) == 1)
        let adult = Self.source("AdultGroupAdminViews.swift")
        #expect(adult.contains("if state.canRename {") && adult.contains("} cancel: { renaming = false }") && adult.contains("Button(AdultGroupAdminCopy.cancel) { cancel() }"), "Rename stays admin-only and Cancel only closes the sheet")
        let edit = Self.source("GroupDetailsEditScreen.swift")
        #expect(edit.contains(".disabled(busy || notice == .refreshFailed || !live)") && Self.count(of: "Button(", in: edit) == 2)
    }
}
