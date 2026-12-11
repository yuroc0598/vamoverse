import Foundation
import Testing
@testable import VamoKit

struct MoreMenuIconTests {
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

    private static let searchLabel = "Label(ChatSearchCopy.menu, systemImage: \"magnifyingglass\").frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)"
    private static let settingsLabel = "Label(GroupChatCopy.settings, systemImage: \"gearshape\").frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)"
    private static let detailsLabel = "Text(GroupDetailsCopy.details).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)"

    private static var direct: String { section(of: source("InboxScreens.swift"), from: "private struct DirectMenuButton: View {", to: "private struct DirectSettingsScreen") }
    private static func rows(of menu: String) -> String { section(of: menu, from: "VStack(spacing: 0) {", to: ".padding(.horizontal, 16).frame(minWidth: 220)") }

    private static var group: String { section(of: source("InboxScreens.swift"), from: ".popover(isPresented: $menuOpen) {", to: ".presentationCompactAdaptation(.popover)") }

    @Test(.enabled(if: MoreMenuIconTests.appSources != nil)) func theDirectMenuRowsAreSearchThenSettingsEachWithItsLeadingIconAndTheExistingTitle() throws {
        let direct = Self.direct
        #expect(!direct.isEmpty)
        let search = try #require(direct.range(of: Self.searchLabel))
        let settings = try #require(direct.range(of: Self.settingsLabel))
        #expect(search.lowerBound < settings.lowerBound)
        #expect(direct.components(separatedBy: "ChatMenuRowLabel(title:").count - 1 == 2 && direct.components(separatedBy: "Image(systemName: \"ellipsis\")").count - 1 == 1, "two shared rows beside the one existing ellipsis image")
        #expect(!direct.contains("Text(ChatSearchCopy.menu)") && !direct.contains("Text(GroupChatCopy.settings)"))
        #expect(direct.contains("Button { open = false; openSearch() } label: {") && direct.contains("Button { open = false; openSettings() } label: {"))
        #expect(direct.contains(".accessibilityIdentifier(\"direct.menu.search\")") && direct.contains(".accessibilityIdentifier(\"direct.menu.settings\")"))
        #expect(!direct.contains("direct.menu.invite"), "Invite left the menu for the header button")
        #expect(Self.source("InboxScreens.swift").contains(".accessibilityIdentifier(\"conversation.invite\")"), "Invite is a header button")
    }

    @Test(.enabled(if: MoreMenuIconTests.appSources != nil)) func theGroupMenuKeepsSearchDetailsSettingsInThatOrderAllWithLeadingIcons() throws {
        let group = Self.group
        #expect(!group.isEmpty)
        let search = try #require(group.range(of: Self.searchLabel))
        let details = try #require(group.range(of: Self.detailsLabel))
        let settings = try #require(group.range(of: Self.settingsLabel))
        #expect(search.lowerBound < details.lowerBound && details.lowerBound < settings.lowerBound)
        #expect(group.components(separatedBy: "ChatMenuRowLabel(title:").count - 1 == 3)
        #expect(!group.contains("Text(ChatSearchCopy.menu)") && !group.contains("Text(GroupChatCopy.settings)"))
        for token in ["Button { menuOpen = false; showSearch = true } label: {", "Button { menuOpen = false; showDetails = true } label: {", "Button { menuOpen = false; showSettings = true } label: {",
                      ".accessibilityIdentifier(\"group.menu.search\")", ".accessibilityIdentifier(\"group.menu.details\")", ".accessibilityIdentifier(\"group.menu.settings\")"] {
            #expect(group.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: MoreMenuIconTests.appSources != nil)) func onlyTheThreeSymbolsAreUsedAndNoCustomStylingOrLayoutIsAddedToTheRows() {
        let both = Self.direct + Self.group
        let rows = Self.rows(of: Self.direct) + Self.rows(of: Self.group)
        #expect(!rows.isEmpty && rows.components(separatedBy: "ChatMenuRowLabel(title:").count - 1 == 5, "the rows region holds exactly the five menu rows")
        for symbol in ["magnifyingglass", "gearshape"] { #expect(both.components(separatedBy: "systemImage: \"\(symbol)\"").count - 1 == 2, "\(symbol)") }
        #expect(both.components(separatedBy: "systemImage: \"info.circle\"").count - 1 == 1, "info.circle")
        #expect(!both.contains("systemImage: \"envelope\""), "envelope left with the menu Invite")
        for forbidden in [".labelStyle", ".foregroundStyle", ".symbolRenderingMode", ".imageScale", "Image(systemName: \"magnifyingglass\")", "Image(systemName: \"gearshape\")", ".font(", ".tint(", "HStack", "accessibilityHidden", ".accessibilityLabel(\"Search", ".accessibilityLabel(\"Settings"] {
            #expect(!rows.contains(forbidden), "\(forbidden)")
        }
        let helper = Self.section(of: Self.source("InboxScreens.swift"), from: "private struct ChatMenuRowLabel: View {", to: "private struct InviteKidsChooser: View {")
        #expect(helper.contains(".frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)") && helper.contains("HStack(spacing: 10)") && helper.contains(".frame(width: 16)") && both.components(separatedBy: "ChatMenuRowLabel(title:").count - 1 == 5, "all five rows share the helper with its 44 pt frame, 10 gap and 16 pt icon column")
        #expect(Self.direct.contains(".padding(.horizontal, 16).frame(minWidth: 220)") && Self.group.contains(".padding(.horizontal, 16).frame(minWidth: 220)"))
    }

    @Test(.enabled(if: MoreMenuIconTests.appSources != nil)) func theRestingEllipsisTriggersTheGuardsAndThePopoverAreUnchanged() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(Self.direct.contains(".accessibilityLabel(\"More\").accessibilityIdentifier(\"direct.menu\")") && Self.direct.contains(".presentationCompactAdaptation(.popover)"))
        let groupTrigger = Self.section(of: inbox, from: "if GroupChat.hasMuteRow(conversation.thread, membership: nil, muted: muteState.value) {", to: ".popover(isPresented: $menuOpen) {")
        #expect(groupTrigger.contains("Button { menuOpen = true } label: { Image(systemName: \"ellipsis\").foregroundStyle(EP.text(.primary, on: .green)).frame(width: 44, height: 44).contentShape(Rectangle()) }") && groupTrigger.contains(".accessibilityLabel(\"Chat menu\").accessibilityIdentifier(\"group.menu\")"))
        #expect(!inbox.contains("preferredColorScheme") && !inbox.contains(".colorScheme(.dark)") && !inbox.contains("environment(\\.colorScheme, .dark)"), "no forced dark")
        #expect(inbox.components(separatedBy: "environment(\\.colorScheme,").count - 1 == 1 && Self.direct.contains(".environment(\\.colorScheme, .light)"), "the only scheme override in the inbox is the Direct menu popover's white surface, forced light")
    }

    @Test func theTitlesComeFromTheExistingCopyConstants() {
        #expect(ChatSearchCopy.menu == "Search" || !ChatSearchCopy.menu.isEmpty)
        #expect(GroupChatCopy.settings == "Settings")
        #expect(GroupDetailsCopy.details == "Details")
    }
}
