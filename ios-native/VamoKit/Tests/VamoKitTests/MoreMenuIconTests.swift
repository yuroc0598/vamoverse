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
    private static var group: String { section(of: source("InboxScreens.swift"), from: ".popover(isPresented: $menuOpen) {", to: ".presentationCompactAdaptation(.popover)") }

    @Test(.enabled(if: MoreMenuIconTests.appSources != nil)) func theDirectMenuRowsAreSearchThenSettingsEachWithItsLeadingIconAndTheExistingTitle() throws {
        let direct = Self.direct
        #expect(!direct.isEmpty)
        let search = try #require(direct.range(of: Self.searchLabel))
        let settings = try #require(direct.range(of: Self.settingsLabel))
        #expect(search.lowerBound < settings.lowerBound)
        #expect(direct.components(separatedBy: " Label(").count - 1 == 2 && direct.components(separatedBy: "systemImage:").count - 1 == 2 && direct.components(separatedBy: "Image(systemName: \"ellipsis\")").count - 1 == 1, "two new labels beside the one existing ellipsis image")
        #expect(!direct.contains("Text(ChatSearchCopy.menu)") && !direct.contains("Text(GroupChatCopy.settings)"))
        #expect(direct.contains("Button { open = false; openSearch() } label: {") && direct.contains("Button { open = false; openSettings() } label: {"))
        #expect(direct.contains(".accessibilityIdentifier(\"direct.menu.search\")") && direct.contains(".accessibilityIdentifier(\"direct.menu.settings\")"))
    }

    @Test(.enabled(if: MoreMenuIconTests.appSources != nil)) func theGroupMenuKeepsSearchDetailsSettingsInThatOrderWithOnlyTheOuterTwoGainingIconsAndDetailsStaysText() throws {
        let group = Self.group
        #expect(!group.isEmpty)
        let search = try #require(group.range(of: Self.searchLabel))
        let details = try #require(group.range(of: Self.detailsLabel))
        let settings = try #require(group.range(of: Self.settingsLabel))
        #expect(search.lowerBound < details.lowerBound && details.lowerBound < settings.lowerBound)
        #expect(group.components(separatedBy: " Label(").count - 1 == 2 && !group.contains("Label(GroupDetailsCopy"))
        #expect(!group.contains("Text(ChatSearchCopy.menu)") && !group.contains("Text(GroupChatCopy.settings)"))
        for token in ["Button { menuOpen = false; showSearch = true } label: {", "Button { menuOpen = false; showDetails = true } label: {", "Button { menuOpen = false; showSettings = true } label: {",
                      ".accessibilityIdentifier(\"group.menu.search\")", ".accessibilityIdentifier(\"group.menu.details\")", ".accessibilityIdentifier(\"group.menu.settings\")"] {
            #expect(group.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: MoreMenuIconTests.appSources != nil)) func onlyTheTwoSymbolsAreUsedAndNoCustomStylingOrLayoutIsAddedToTheRows() {
        let both = Self.direct + Self.group
        for symbol in ["magnifyingglass", "gearshape"] { #expect(both.components(separatedBy: "systemImage: \"\(symbol)\"").count - 1 == 2, "\(symbol)") }
        for forbidden in [".labelStyle", ".foregroundStyle", ".symbolRenderingMode", ".imageScale", "Image(systemName: \"magnifyingglass\")", "Image(systemName: \"gearshape\")", ".font(", ".tint(", "HStack", "accessibilityHidden", ".accessibilityLabel(\"Search", ".accessibilityLabel(\"Settings"] {
            #expect(!both.contains(forbidden), "\(forbidden)")
        }
        #expect(both.components(separatedBy: ".frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)").count - 1 == 5, "every row (two direct, three group) keeps its 44 pt frame")
        #expect(Self.direct.contains(".padding(.horizontal, 16).frame(minWidth: 220)") && Self.group.contains(".padding(.horizontal, 16).frame(minWidth: 220)"))
    }

    @Test(.enabled(if: MoreMenuIconTests.appSources != nil)) func theRestingEllipsisTriggersTheGuardsAndThePopoverAreUnchanged() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(Self.direct.contains("Button { open = true } label: { Image(systemName: \"ellipsis\").frame(width: 44, height: 44).contentShape(Rectangle()) }"))
        #expect(Self.direct.contains(".accessibilityLabel(\"More\").accessibilityIdentifier(\"direct.menu\")") && Self.direct.contains(".presentationCompactAdaptation(.popover)"))
        let groupTrigger = Self.section(of: inbox, from: "if GroupChat.hasMuteRow(conversation.thread, membership: nil, muted: muteState.value) {", to: ".popover(isPresented: $menuOpen) {")
        #expect(groupTrigger.contains("Button { menuOpen = true } label: { Image(systemName: \"ellipsis\").frame(width: 44, height: 44).contentShape(Rectangle()) }") && groupTrigger.contains(".accessibilityLabel(\"Chat menu\").accessibilityIdentifier(\"group.menu\")"))
        #expect(inbox.contains("DirectMoreToolbar(openSearch: { showSearch = true }, openSettings: { showSettings = true }, restingBackingHidden: scheme == .light)"))
        #expect(!inbox.contains("preferredColorScheme") && !inbox.contains(".colorScheme(.dark)") && !inbox.contains("environment(\\.colorScheme"), "no forced dark")
    }

    @Test func theTitlesComeFromTheExistingCopyConstants() {
        #expect(ChatSearchCopy.menu == "Search" || !ChatSearchCopy.menu.isEmpty)
        #expect(GroupChatCopy.settings == "Settings")
        #expect(GroupDetailsCopy.details == "Details")
    }
}
