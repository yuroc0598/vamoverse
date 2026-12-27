import Foundation
import Testing
@testable import VamoKit

struct DirectSettingsLookTests {
    @Test func theIconsAreTheMutedBellTheShieldAndTheExistingFlagInLightAndTheLegacyGlyphInDark() {
        #expect(DirectSettingsSpec.muteIcon == "bell.slash" && DirectSettingsSpec.blockIcon == "shield" && DirectSettingsSpec.reportIcon == "flag" && DirectSettingsSpec.legacyBlockIcon == "hand.raised")
        #expect(DirectSettingsIcons.name(for: .block, light: true) == "shield" && DirectSettingsIcons.name(for: .unblock, light: true) == "shield" && DirectSettingsIcons.name(for: .report, light: true) == "flag")
        #expect(DirectSettingsIcons.name(for: .block, light: false) == "hand.raised" && DirectSettingsIcons.name(for: .unblock, light: false) == "hand.raised" && DirectSettingsIcons.name(for: .report, light: false) == "flag")
    }

    @Test func theMetricsKeepTheIconAndLabelColumnsAlignedWithTheSeparatorStartingAtTheTextAndAtLeastAFortyFourPointRow() {
        #expect(DirectSettingsSpec.iconColumn == 24 && DirectSettingsSpec.iconGap == 12 && DirectSettingsSpec.rowInset == 16)
        #expect(DirectSettingsSpec.separatorLeading == DirectSettingsSpec.rowInset + DirectSettingsSpec.iconColumn + DirectSettingsSpec.iconGap && DirectSettingsSpec.separatorLeading == 52)
        #expect(DirectSettingsSpec.rowMinHeight == 53 && DirectSettingsSpec.rowMinHeight >= 44)
    }

    @Test func theFirstRowHidesItsTopSeparatorAndTheLastRowItsBottomOneInTheProjectedOrder() {
        let all = DirectSettingsLayout.positions(hasMute: true, actions: [.block, .report])
        #expect(all.mute == DirectSettingsPosition(isFirst: true, isLast: false))
        #expect(all.actions[.block] == DirectSettingsPosition(isFirst: false, isLast: false))
        #expect(all.actions[.report] == DirectSettingsPosition(isFirst: false, isLast: true))
        let unblock = DirectSettingsLayout.positions(hasMute: true, actions: [.unblock, .report])
        #expect(unblock.actions[.unblock] == DirectSettingsPosition(isFirst: false, isLast: false) && unblock.actions[.report]?.isLast == true)
        let reportOnly = DirectSettingsLayout.positions(hasMute: true, actions: [.report])
        #expect(reportOnly.mute?.isFirst == true && reportOnly.mute?.isLast == false && reportOnly.actions[.report]?.isLast == true)
        let noMute = DirectSettingsLayout.positions(hasMute: false, actions: [.block, .report])
        #expect(noMute.mute == nil && noMute.actions[.block]?.isFirst == true && noMute.actions[.report]?.isLast == true)
        let muteAlone = DirectSettingsLayout.positions(hasMute: true, actions: [])
        #expect(muteAlone.mute == DirectSettingsPosition(isFirst: true, isLast: true) && muteAlone.actions.isEmpty)
        let none = DirectSettingsLayout.positions(hasMute: false, actions: [])
        #expect(none.mute == nil && none.actions.isEmpty)
        let doubled = DirectSettingsLayout.positions(hasMute: true, actions: [.report, .report])
        #expect(doubled.actions.count == 1, "a repeated action never adds a row")
        #expect(doubled.mute == DirectSettingsPosition(isFirst: true, isLast: false))
        #expect(doubled.actions[.report] == DirectSettingsPosition(isFirst: false, isLast: true), "the unique final row is the last row even when the input repeats an action")
        let doubledMiddle = DirectSettingsLayout.positions(hasMute: true, actions: [.block, .block, .report, .report])
        #expect(doubledMiddle.actions[.block] == DirectSettingsPosition(isFirst: false, isLast: false) && doubledMiddle.actions[.report] == DirectSettingsPosition(isFirst: false, isLast: true))
        let doubledNoMute = DirectSettingsLayout.positions(hasMute: false, actions: [.unblock, .unblock])
        #expect(doubledNoMute.actions[.unblock] == DirectSettingsPosition(isFirst: true, isLast: true))
    }

    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) throws -> String {
        let root = try #require(appSources)
        return try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: DirectSettingsLookTests.appSources != nil)) func theLooksApplyOnlyInLightAndDarkReturnsTheContentUnchanged() throws {
        let look = try Self.source("ChatLook.swift")
        let list = Self.section(of: look, from: "struct DirectSettingsListLook: ViewModifier {", to: "struct DirectSettingsRowLook: ViewModifier {")
        #expect(list.contains("if scheme == .light {\n            content\n                .listStyle(.plain)\n                .scrollContentBackground(.hidden)\n                .background(ep ? Color.clear : CalendarPalette.quiet)\n                .listRowSeparatorTint(ep ? EP.line : CalendarPalette.line)\n        } else {\n            content\n        }"))
        let row = Self.section(of: look, from: "struct DirectSettingsRowLook: ViewModifier {", to: "struct DirectSettingsLabelStyle: LabelStyle {")
        #expect(row.contains("if scheme == .light {") && row.hasSuffix("        } else {\n            content\n        }\n    }\n}\n\n"))
        #expect(row.contains(".frame(minHeight: minHeight)") && row.contains("@ScaledMetric(relativeTo: .body) private var minHeight = DirectSettingsSpec.rowMinHeight"))
        #expect(row.contains(".listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 18))") && row.contains(".listRowBackground(ep ? Color.clear : CalendarPalette.surface)"))
        #expect(row.contains(".listRowSeparator(position?.isFirst == true ? .hidden : .automatic, edges: .top)") && row.contains(".listRowSeparator(position?.isLast == true ? .hidden : .automatic, edges: .bottom)"))
        #expect(row.contains(".alignmentGuide(.listRowSeparatorLeading) { _ in ChatLook.separatorLeading }"), "the 16 separators inset 17")
        #expect(row.contains("Image(systemName: icon)\n                        .foregroundStyle(ep ? EP.green : CalendarPalette.accent)\n                        .frame(width: DirectSettingsSpec.iconColumn)\n                        .accessibilityHidden(true)"))
        let style = Self.section(of: look, from: "struct DirectSettingsLabelStyle: LabelStyle {", to: "struct DirectSettingsLabel: ViewModifier {")
        #expect(style.contains("configuration.icon\n                .foregroundStyle(ep ? EP.green : CalendarPalette.accent)\n                .frame(width: DirectSettingsSpec.iconColumn)\n                .accessibilityHidden(true)\n            configuration.title"))
        let label = Self.section(of: look, from: "struct DirectSettingsLabel: ViewModifier {", to: "struct ChatBubbleLook: ViewModifier {")
        #expect(label.contains("if scheme == .light { content.labelStyle(DirectSettingsLabelStyle()) } else { content }"))
        for forbidden in ["Button", "onTapGesture", "session", "navigator", "shadow", "cornerRadius", "RoundedRectangle"] { #expect(!(list + row + style + label).contains(forbidden), "\(forbidden)") }
        for name in ["GroupDetailsScreen.swift", "ChatSearchScreen.swift", "MainTabs.swift", "MeScreen.swift", "FamilyScreen.swift"] {
            let text = try Self.source(name)
            for token in ["directSettingsRow", "directSettingsList", "directSettingsLabel", "DirectSettingsSpec"] { #expect(!text.contains(token), "\(name) \(token)") }
        }
    }

    @Test(.enabled(if: DirectSettingsLookTests.appSources != nil)) func theRowsKeepEveryControlBindingIdRoleAndOrderAndOnlyGainTheLightModifiers() throws {
        let inbox = try Self.source("InboxScreens.swift")
        let direct = Self.section(of: inbox, from: "private struct DirectSettingsScreen: View {", to: "private struct GroupTitleView: View {")
        #expect(direct.contains("SwitchButton(on: muteFlip.shown") && direct.contains(".accessibilityIdentifier(\"direct.settings.mute\")"), "Mute is an icon row with a switch button")
        #expect(direct.contains("Image(systemName: muted ? \"bell.slash.fill\" : \"bell\").font(.system(size: 20))"), "Mute carries the 20pt bell that shows its state")
        #expect(direct.contains("Image(systemName: action == .report ? \"flag\" : \"slash.circle\").font(.system(size: 20))"), "Block and Report carry the 20pt block and flag icons")
        #expect(direct.contains("ForEach(available, id: \\.self) { action in") && direct.contains(".buttonStyle(.borderless)"), "actions are borderless whole-row buttons with no machine gate")
        #expect(!direct.contains(".disabled(machine.activeID") && !direct.contains("directSettingsRow(icon:"), "no machine gate, no legacy row wrapper")
        #expect(direct.contains("@State private var muteFlip = OptimisticToggle(shown: false)") && direct.contains("muteFlip.resolve(ok: false, want: wanted)") && !direct.contains("@Environment(\\.colorScheme)"), "the switch flips at once and goes back when the server says no; no outer scheme is read")
        #expect(!direct.contains("Button { showSearch = true }") && !direct.contains("Text(ChatSearchCopy.title)") && !direct.contains(".accessibilityIdentifier(\"direct.settings.search\")"), "no Search in 1:1 Settings: Mute / Block / Report only")
        #expect(!direct.contains(".navigationDestination(isPresented: $showSearch)") && !direct.contains("ChatSearchScreen"), "no search destination from Settings")
        #expect(!direct.contains("searchPosition"), "no search edge position")
        #expect(!direct.contains("direct.settings.profile"), "no Profile row in 1:1 Settings")
        #expect(!direct.contains("isSafeSlug"), "person peers have no profile route here")
        #expect(direct.contains(".toolbar(.hidden, for: .navigationBar)"), "the custom header replaces the system title")
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 2)
        let group = Self.section(of: inbox, from: "private struct GroupSettingsScreen: View {", to: "private struct DirectSettingsScreen: View {")
        #expect(!group.isEmpty && !group.contains("directSettings") && !group.contains("DirectSettings"))
    }
}
