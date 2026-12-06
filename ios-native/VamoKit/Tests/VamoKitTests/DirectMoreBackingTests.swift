import Foundation
import Testing
@testable import VamoKit

struct DirectMoreBackingTests {
    private static let inbox: String = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent("InboxScreens.swift")
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }()

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: !DirectMoreBackingTests.inbox.isEmpty)) func theBackingIsHiddenOnlyOnTheDirectTrailingItemInLightOnIOS26WithOlderToolchainsAndOSAndDarkKeepingTheCurrentItem() {
        let inbox = Self.inbox
        let toolbar = Self.section(of: inbox, from: "private struct DirectMoreToolbar: ToolbarContent {", to: "private struct DirectMenuButton: View {")
        #expect(!toolbar.isEmpty)
        #expect(toolbar.contains("var body: some ToolbarContent {\n        if restingBackingHidden {\n            backingless\n        } else {\n            standard\n        }\n    }"))
        #expect(toolbar.contains("@ToolbarContentBuilder private var standard: some ToolbarContent {\n        ToolbarItem(placement: .topBarTrailing) { DirectMenuButton(openSearch: openSearch, openSettings: openSettings) }\n    }"))
        #expect(toolbar.contains("#if compiler(>=6.2)\n        if #available(iOS 26.0, *) {\n            ToolbarItem(placement: .topBarTrailing) { DirectMenuButton(openSearch: openSearch, openSettings: openSettings) }\n                .sharedBackgroundVisibility(.hidden)\n        } else {\n            standard\n        }\n        #else\n        standard\n        #endif"))
        #expect(toolbar.components(separatedBy: "sharedBackgroundVisibility").count - 1 == 1 && toolbar.components(separatedBy: ".hidden").count - 1 == 1)
        #expect(toolbar.components(separatedBy: "DirectMenuButton(").count - 1 == 2, "the same unchanged menu button is the content of both branches")
    }

    @Test(.enabled(if: !DirectMoreBackingTests.inbox.isEmpty)) func onlyTheLightSchemeAsksForTheHiddenBackingAndNothingElseInTheAppGainsTheModifier() {
        let inbox = Self.inbox
        #expect(inbox.contains("DirectMoreToolbar(openSearch: { showSearch = true }, openSettings: { showSettings = true }, restingBackingHidden: scheme == .light)"))
        #expect(inbox.components(separatedBy: "DirectMoreToolbar(").count - 1 == 1 && inbox.components(separatedBy: "sharedBackgroundVisibility").count - 1 == 1)
        #expect(inbox.contains("struct ConversationScreen: View {\n    let threadId: String\n    @Environment(SessionStore.self) private var session\n    @Environment(Toasts.self) private var toasts\n    @Environment(Navigator.self) private var navigator\n    @Environment(\\.colorScheme) private var scheme"))
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Vamoverse", isDirectory: true)
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        #expect(!names.isEmpty)
        for name in names where name.hasSuffix(".swift") && name != "InboxScreens.swift" {
            let text = (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
            #expect(!text.contains("sharedBackgroundVisibility") && !text.contains("DirectMoreToolbar"), "\(name)")
        }
    }

    @Test(.enabled(if: !DirectMoreBackingTests.inbox.isEmpty)) func theMenuButtonItsTargetLabelIdsPopoverAndTheGroupAndLeadingItemsAreUnchanged() {
        let inbox = Self.inbox
        let more = Self.section(of: inbox, from: "private struct DirectMenuButton: View {", to: "private struct DirectSettingsScreen: View {")
        #expect(more.contains("Button { open = true } label: { Image(systemName: \"ellipsis\").frame(width: 44, height: 44).contentShape(Rectangle()) }"))
        #expect(more.contains(".accessibilityLabel(\"More\").accessibilityIdentifier(\"direct.menu\")") && more.contains(".popover(isPresented: $open) {") && more.contains(".presentationCompactAdaptation(.popover)"))
        #expect(more.contains("Button { open = false; openSearch() } label: {") && more.contains("Button { open = false; openSettings() } label: {") && more.contains("direct.menu.search") && more.contains("direct.menu.settings"))
        for filled in [".background", ".overlay", ".buttonStyle(", "Capsule", "RoundedRectangle", "glassEffect", "sharedBackgroundVisibility"] { #expect(!more.contains(filled), "\(filled)") }
        let group = Self.section(of: inbox, from: "ToolbarItem(placement: .principal) { GroupTitleView(header: header) }", to: "if let identity = DirectChat.identity(conversation.thread) {")
        #expect(group.contains("Button { menuOpen = true } label: { Image(systemName: \"ellipsis\").frame(width: 44, height: 44).contentShape(Rectangle()) }") && !group.contains("DirectMoreToolbar") && !group.contains("sharedBackgroundVisibility"))
        #expect(inbox.contains("ToolbarItem(placement: .topBarLeading) { peerAvatar(conversation.thread) }") && inbox.contains("ToolbarItem(placement: .principal) { DirectTitleView(identity: identity) }"))
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 6)
    }
}
