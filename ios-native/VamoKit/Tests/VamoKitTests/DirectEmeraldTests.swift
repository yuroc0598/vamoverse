import Foundation
import Testing
@testable import VamoKit

struct DirectEmeraldTests {
    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: !DirectEmeraldTests.source("InboxScreens.swift").isEmpty)) func theDirectHeaderAndMenuUseExplicitGreenSurfaceColorsThatDoNotDependOnTheInheritedScheme() {
        let inbox = Self.source("InboxScreens.swift")
        let title = Self.section(of: inbox, from: "private struct DirectTitleView: View {", to: "private struct GroupTitleView: View {")
        #expect(title.contains("Text(identity.name).font(.system(size: 18, weight: .bold)).foregroundStyle(EP.text(.primary, on: .green))"), "18pt bold peer name on the green header")
        #expect(title.contains("Text(handle).font(.caption).foregroundStyle(EP.text(.secondary, on: .green))"), "soft white handle, never the dark-on-green system secondary")
        #expect(!title.contains(".foregroundStyle(.secondary)"))
        let menu = Self.section(of: inbox, from: "private struct DirectMenuButton: View {", to: "private struct DirectSettingsScreen: View {")
        #expect(menu.contains(".foregroundStyle(EP.ink)") && menu.contains(".presentationBackground(EP.white)") && menu.contains(".tint(EP.green)"), "the popover is a white surface with Ink rows and Emerald tint")
        let settings = Self.section(of: inbox, from: "private struct DirectSettingsScreen: View {", to: "private struct DirectTitleView: View {")
        #expect(settings.contains("Text(confirmName)") && !settings.contains("Text(GroupChatCopy.settings).font(.headline)"), "the bar shows the peer name, not a Settings title")
    }

    @Test(.enabled(if: !DirectEmeraldTests.source("InboxScreens.swift").isEmpty)) func theDirectSettingsScreenIsWrappedOnceByTheSharedShellAndInksBlockReport() {
        let inbox = Self.source("InboxScreens.swift")
        let settings = Self.section(of: inbox, from: "private struct DirectSettingsScreen: View {", to: "private struct DirectTitleView: View {")
        #expect(settings.contains("headerBar\n            chatBody.chatScreen()"), "the F15 bar sits over the shared shell")
        #expect(settings.contains("private var chatBody: some View {"))
        #expect(settings.contains(".foregroundStyle(action == .unblock ? EP.green : EP.ink)"), "Unblock is an Emerald action; Block and Report are ink")
        #expect(!settings.contains("preferredColorScheme") && !settings.contains("func chatScreen"), "the shared wrapper is declared by its owner, not here")
        let look = Self.source("ChatLook.swift")
        #expect(look.components(separatedBy: "func chatScreen() -> some View").count - 1 == 1, "exactly one declaration of the shared wrapper")
        let rows = Self.section(of: look, from: "struct DirectSettingsListLook: ViewModifier {", to: "struct ChatBubbleLook: ViewModifier {")
        #expect(rows.components(separatedBy: "@Environment(\\.epActive) private var ep").count - 1 == 3, "list, row and label style read the foundation flag")
        #expect(rows.contains(".listRowBackground(ep ? Color.clear : CalendarPalette.surface)") && rows.contains(".foregroundStyle(ep ? EP.green : CalendarPalette.accent)"))
    }
}
