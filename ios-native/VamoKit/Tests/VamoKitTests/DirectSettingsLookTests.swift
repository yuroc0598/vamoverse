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

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: !DirectSettingsLookTests.source("ChatLook.swift").isEmpty)) func theLooksApplyOnlyInLightAndDarkReturnsTheContentUnchanged() {
        let look = Self.source("ChatLook.swift")
        let list = Self.section(of: look, from: "struct DirectSettingsListLook: ViewModifier {", to: "struct DirectSettingsRowLook: ViewModifier {")
        #expect(list.contains("if scheme == .light {\n            content\n                .listStyle(.plain)\n                .scrollContentBackground(.hidden)\n                .background(ep ? Color.clear : CalendarPalette.quiet)\n                .listRowSeparatorTint(ep ? EP.line : CalendarPalette.line)\n        } else {\n            content\n        }"))
        let row = Self.section(of: look, from: "struct DirectSettingsRowLook: ViewModifier {", to: "struct DirectSettingsLabelStyle: LabelStyle {")
        #expect(row.contains("if scheme == .light {") && row.hasSuffix("        } else {\n            content\n        }\n    }\n}\n\n"))
        #expect(row.contains(".frame(minHeight: minHeight)") && row.contains("@ScaledMetric(relativeTo: .body) private var minHeight = DirectSettingsSpec.rowMinHeight"))
        #expect(row.contains(".listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: DirectSettingsSpec.rowInset))") && row.contains(".listRowBackground(ep ? Color.clear : CalendarPalette.surface)"))
        #expect(row.contains(".listRowSeparator(position?.isFirst == true ? .hidden : .automatic, edges: .top)") && row.contains(".listRowSeparator(position?.isLast == true ? .hidden : .automatic, edges: .bottom)"))
        #expect(row.contains(".alignmentGuide(.listRowSeparatorLeading) { _ in ChatLook.separatorLeading }"), "the 16 separators inset 17")
        #expect(row.contains("Image(systemName: icon)\n                        .foregroundStyle(ep ? EP.green : CalendarPalette.accent)\n                        .frame(width: DirectSettingsSpec.iconColumn)\n                        .accessibilityHidden(true)"))
        let style = Self.section(of: look, from: "struct DirectSettingsLabelStyle: LabelStyle {", to: "struct DirectSettingsLabel: ViewModifier {")
        #expect(style.contains("configuration.icon\n                .foregroundStyle(ep ? EP.green : CalendarPalette.accent)\n                .frame(width: DirectSettingsSpec.iconColumn)\n                .accessibilityHidden(true)\n            configuration.title"))
        let label = Self.section(of: look, from: "struct DirectSettingsLabel: ViewModifier {", to: "struct ChatBubbleLook: ViewModifier {")
        #expect(label.contains("if scheme == .light { content.labelStyle(DirectSettingsLabelStyle()) } else { content }"))
        for forbidden in ["Button", "onTapGesture", "session", "navigator", "shadow", "cornerRadius", "RoundedRectangle"] { #expect(!(list + row + style + label).contains(forbidden), "\(forbidden)") }
        for name in ["GroupDetailsScreen.swift", "ChatSearchScreen.swift", "MainTabs.swift", "MeScreen.swift", "FamilyScreen.swift"] {
            let text = Self.source(name)
            for token in ["directSettingsRow", "directSettingsList", "directSettingsLabel", "DirectSettingsSpec"] { #expect(!text.contains(token), "\(name) \(token)") }
        }
    }

    @Test(.enabled(if: !DirectSettingsLookTests.source("InboxScreens.swift").isEmpty)) func theRowsKeepEveryControlBindingIdRoleAndOrderAndOnlyGainTheLightModifiers() {
        let inbox = Self.source("InboxScreens.swift")
        let direct = Self.section(of: inbox, from: "private struct DirectSettingsScreen: View {", to: "private struct GroupTitleView: View {")
        #expect(direct.contains("Toggle(\"Mute\", isOn: Binding(get: { muted }, set: { tap($0) }))\n                        .font(.body.bold())\n                        .foregroundStyle(EP.ink)\n                        .frame(minHeight: 44)\n                        .padding(.leading, 18)\n                        .disabled(machine.activeID != nil || actions.busy)\n                        .accessibilityIdentifier(\"direct.settings.mute\")\n                        .directSettingsRow(icon: nil, position: mutePosition)"), "Mute is a bold ink row with no leading icon")
        #expect(direct.contains("Button(role: action == .unblock ? nil : .destructive) { startAction(action) } label: {\n                    Text(DirectActionCopy.label(action))\n                        .font(.body.bold())\n                        .foregroundStyle(action == .unblock ? EP.green : EP.ink)\n                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)\n                        .padding(.leading, 18)\n                }\n                .buttonStyle(.plain)\n                .disabled(machine.activeID != nil || actions.busy)\n                .accessibilityIdentifier(\"direct.settings.\\(action.rawValue)\")\n                .directSettingsRow(icon: nil, position: actionPosition(action))\n            }\n        }\n        .directSettingsList()"), "Block and Report are bold ink rows with no leading icons")
        #expect(direct.contains("private var positions: DirectSettingsLayout.Positions {\n        DirectSettingsLayout.positions(hasMute: !DirectChat.settingsRows(thread, muted: mute.value).isEmpty, actions: available)\n    }"))
        #expect(direct.components(separatedBy: "Button(role:").count - 1 == 1 && direct.components(separatedBy: "Toggle(").count - 1 == 1 && direct.components(separatedBy: "NavigationLink").count - 1 == 0 && direct.components(separatedBy: "Link(").count - 1 == 0)
        #expect(direct.contains("@Environment(Toasts.self) private var toasts\n    @State private var machine = MuteMachine()") && !direct.contains("@Environment(\\.colorScheme)"), "the screen sits in the always-light foundation shell, so the icon variant is the light one and no outer scheme is read")
        #expect(direct.contains("Button { showSearch = true }") && direct.contains("Text(ChatSearchCopy.title)") && direct.contains(".accessibilityIdentifier(\"direct.settings.search\")"), "Search in chat opens the thread search")
        #expect(direct.contains(".navigationDestination(isPresented: $showSearch)") && direct.contains("ChatSearchScreen(threadId: threadId, context: liveContext, backToChat: { dismiss() })"), "the search destination reuses the live thread context")
        #expect(direct.contains("DirectSettingsPosition(isFirst: profileSlug == nil && positions.mute == nil, isLast: available.isEmpty)"), "the search row hides the edge separators it owns")
        #expect(direct.contains("if let slug = profileSlug {") && direct.contains("Text(GroupChatCopy.profile)") && direct.contains(".accessibilityIdentifier(\"direct.settings.profile\")"), "Profile opens a bookable provider peer")
        #expect(direct.contains("case .provider(let slug)? = peer.profile, ChatProfileTap.isSafeSlug(slug) else { return nil }"), "person peers have no profile route")
        #expect(direct.contains(".toolbar(.hidden, for: .navigationBar)") && direct.contains(".onDisappear { actions.reset(); asking = nil }") && direct.contains("Button { navigator.pop() }"), "the F15 bar replaces the system title with a white back circle")
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 6)
        let group = Self.section(of: inbox, from: "private struct GroupSettingsScreen: View {", to: "private struct DirectSettingsScreen: View {")
        #expect(!group.isEmpty && !group.contains("directSettings") && !group.contains("DirectSettings"))
    }
}
