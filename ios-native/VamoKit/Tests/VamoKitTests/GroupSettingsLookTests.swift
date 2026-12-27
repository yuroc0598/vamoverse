import Foundation
import Testing
@testable import VamoKit

struct GroupSettingsLookTests {
    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func filesContaining(_ token: String) -> [String] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") && source($0).contains(token) }.sorted()
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func aLeadingMarkShowsOnlyInLightOnGenuineChoicesAndNeverOnADisclosureRowOrInDark() {
        for hasChoice in [true, false] {
            for selected in [true, false] {
                #expect(GroupSettingsLook.mark(light: false, hasChoice: hasChoice, selected: selected) == .none)
            }
        }
        #expect(GroupSettingsLook.mark(light: true, hasChoice: false, selected: true) == .none)
        #expect(GroupSettingsLook.mark(light: true, hasChoice: false, selected: false) == .none)
        #expect(GroupSettingsLook.mark(light: true, hasChoice: true, selected: true) == .selected)
        #expect(GroupSettingsLook.mark(light: true, hasChoice: true, selected: false) == .empty)
    }

    @Test func theTrailingCheckKeepsEveryExistingCaseAndIsOnlyReplacedByTheLeadingMarkOnLightChoices() {
        #expect(GroupSettingsLook.trailingCheck(light: false, hasChoice: true, selected: true))
        #expect(GroupSettingsLook.trailingCheck(light: false, hasChoice: false, selected: true))
        #expect(GroupSettingsLook.trailingCheck(light: true, hasChoice: false, selected: true), "a selected Mute disclosure row keeps its existing trailing check")
        #expect(!GroupSettingsLook.trailingCheck(light: true, hasChoice: true, selected: true))
        for light in [true, false] {
            for hasChoice in [true, false] { #expect(!GroupSettingsLook.trailingCheck(light: light, hasChoice: hasChoice, selected: false)) }
        }
    }

    @Test func theWarmHighlightIsOnlyTheGenuinelySelectedRowInLightAndSummariesGoBelowLabelsOnlyInLight() {
        #expect(GroupSettingsLook.highlighted(light: true, selected: true))
        #expect(!GroupSettingsLook.highlighted(light: true, selected: false))
        #expect(!GroupSettingsLook.highlighted(light: false, selected: true))
        #expect(!GroupSettingsLook.highlighted(light: false, selected: false))
        #expect(GroupSettingsLook.summaryBelow(light: true) && !GroupSettingsLook.summaryBelow(light: false))
    }

    @Test func theSubtitleIsTheTrimmedActualGroupTitleOnlyInLightAndNeverEmpty() {
        #expect(GroupSettingsLook.subtitle(title: "3.5 Doubles Clinic", light: true) == "3.5 Doubles Clinic")
        #expect(GroupSettingsLook.subtitle(title: "  Tuesday clinic \n", light: true) == "Tuesday clinic")
        #expect(GroupSettingsLook.subtitle(title: "3.5 Doubles Clinic", light: false) == nil)
        #expect(GroupSettingsLook.subtitle(title: "", light: true) == nil && GroupSettingsLook.subtitle(title: " \n ", light: true) == nil)
    }

    @Test func theTokensAreTheMintTintSelectionAndEveryMarkAndTextIsReadable() {
        #expect(GroupSettingsLook.selectedFill == EmeraldPearl.tintMint && GroupSettingsLook.selectedBorder == EmeraldPearl.green && GroupSettingsLook.selectedBorderWidth == 1.5)
        #expect(GroupSettingsLook.markSize == 20 && GroupSettingsLook.markStroke == 1.5 && GroupSettingsLook.markEmptyStroke == EmeraldPearl.sage && GroupSettingsLook.markSelectedFill == EmeraldPearl.green && GroupSettingsLook.markInk == 0xFFFFFF)
        #expect(GroupSettingsLook.rowMinHeight >= 44 && GroupSettingsLook.rowGap == 12 && GroupSettingsLook.summaryGap == 2 && GroupSettingsLook.subtitleHorizontalPadding == 20)
        #expect(GroupLookSpec.contrast(GroupSettingsLook.markInk, GroupSettingsLook.markSelectedFill) >= 4.5)
        #expect(GroupLookSpec.contrast(EmeraldPearl.ink, GroupSettingsLook.selectedFill) >= 7)
        #expect(GroupLookSpec.contrast(GroupSettingsLook.markEmptyStroke, EmeraldPearl.white) >= 3.0, "the empty mark is Sage and is only valid against the white row")
    }

    @Test(.enabled(if: GroupSettingsLookTests.appSources != nil)) func postingKeepsItsChoicesOrderTraitIdentifierDisabledStateAndHandlerAndOnlyGainsTheLightLook() {
        let inbox = Self.source("InboxScreens.swift")
        let posting = Self.section(of: inbox, from: "private struct PostingScreen: View {", to: "struct NotificationsScreen: View {")
        #expect(!posting.isEmpty)
        for token in ["ForEach([(\"chat\", GroupChatCopy.everyone), (\"announcement\", GroupChatCopy.onlyMe)], id: \\.0) { value, title in", "Button { tap(value) } label: {",
                      ".disabled(busy)", ".accessibilityIdentifier(\"group.settings.mode.\\(value)\")", ".accessibilityAddTraits(shown == value ? .isSelected : [])",
                      "GroupSettingsShell(title: GroupChatCopy.whoCanPost, groupTitle: nil) { listBody }", ".onChange(of: allowed) { _, stillAllowed in if !stillAllowed { dismiss() } }",
                      "GroupChoiceLightLabel(title: title, selected: shown == value, hasChoice: true)", ".buttonStyle(.plain)", ".modifier(GroupChoiceRowLook(selected: shown == value))",
                      "private func tap(_ value: String) {",
                      "guard mayDispatch(value) else { return }", "await choose(value, opened)"] {
            #expect(posting.contains(token), "\(token)")
        }
        #expect(posting.components(separatedBy: "await choose(value, opened)").count - 1 == 1 && !posting.contains("Subtitle") && !posting.contains("GroupContext.live("))
        #expect(!posting.contains("navigationTitle") && !posting.contains("colorScheme") && !posting.contains("scheme == .light"), "the shell owns the title and the screen never branches on the system scheme")
        for token in ["navigationBarBackButtonHidden", "toolbar", "Add people", "Remove people", "Report"] { #expect(!posting.contains(token), "\(token)") }
    }

    @Test(.enabled(if: GroupSettingsLookTests.appSources != nil)) func notificationsKeepEveryTierMuteRowDisclosureAndRoutingAndOnlyGainTheLightLook() {
        let inbox = Self.source("InboxScreens.swift")
        let notifications = Self.section(of: inbox, from: "struct NotificationsScreen: View {", to: "private struct DirectMenuButton: View {")
        #expect(!notifications.isEmpty)
        for token in ["optionsCard(NotifyOptions.tierRows(setting))", "if choosingMute || setting.tier == .mute {", "optionsCard(NotifyOptions.muteRows(setting))",
                      "ForEach(Array(options.enumerated()), id: \\.element.id) { index, option in",
                      "Button { select(option) } label: {", ".disabled(pending)", ".accessibilityIdentifier(\"group.notify.\\(option.id)\")",
                      ".background(EP.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))", ".strokeBorder(EP.hairline, lineWidth: 1)", "Rectangle().fill(EP.hairline).frame(height: 1)",
                      ".accessibilityAddTraits(option.selected ? .isSelected : [])", "GroupChoiceLightLabel(title: option.label, selected: option.selected, hasChoice: option.choice != nil, detail: option.detail)",
                      ".buttonStyle(.plain)", ".modifier(GroupChoiceRowLook(selected: option.selected))",
                      "guard let choice = option.choice else {", "choosingMute.toggle()", "guard !option.selected, !pending else { return }", ".onAppear { choosingMute = notify.value?.tier == .mute }",
                      "GroupSettingsShell(title: NotifyCopy.title, groupTitle: nil) { listBody }", "let result = try await session.api.run(.updateThreadNotifications, NotifyInput(threadId: threadId, choice: choice))"] {
            #expect(notifications.contains(token), "\(token)")
        }
        #expect(!notifications.contains("Subtitle") && !notifications.contains("GroupContext.live(") && !notifications.contains("navigationTitle") && !notifications.contains("scheme == .light"))
    }

    @Test(.enabled(if: GroupSettingsLookTests.appSources != nil)) func theSettingsRowsKeepTheirGatesDisclosureIdentifiersAndHandlersAndOnlyTheSubtitleAndSummaryLayoutAreNew() {
        let inbox = Self.source("InboxScreens.swift")
        let settings = Self.section(of: inbox, from: "private struct GroupSettingsScreen: View {", to: "private struct PostingScreen: View {")
        #expect(!settings.isEmpty)
        for token in ["if let setting, NotifyOptions.available(oneToOne: false, setting: setting) {", "GroupSettingsRowLabel(title: NotifyCopy.title, summary: NotifyOptions.summary(setting))",
                      ".accessibilityIdentifier(\"group.settings.notifications\")", "SwitchButton(on: muteFlip.shown, action: { setMute(!muteFlip.shown) }, label: \"Mute\")", ".accessibilityIdentifier(\"group.settings.mute\")",
                      "if thread.coach == true, denied { recoveryRows }", "if thread.coach == false { showNameRow }", "if thread.coach == false { memberTail }", "SageHeader(\"Just for you\")", "SageHeader(\"For the whole group\")", "ClassChatModeSection(mode: mode, weeks:", "if PostingGate.capable(canSetMode: GroupChat.canSetMode(thread), accepted: accepted), !denied { postingRow }",
                      "GroupSettingsRowLabel(title: GroupChatCopy.whoCanPost, summary: shownMode.map { GroupChatCopy.postingValue($0) })", ".accessibilityIdentifier(\"group.settings.posting\")",
                      "GroupSettingsShell(title: GroupChatCopy.settings, groupTitle: ClassChats.settingsTitle(thread: thread, chatMode: chatInfo?.chat)) { listBody }",
                      "SwitchButton(on: showFlip.shown, action: { flipShowName(!showFlip.shown, loaded) }, label: GroupChatCopy.showName)", ".accessibilityIdentifier(\"group.settings.showName\")",
                      ".accessibilityIdentifier(\"group.settings.leave\")", ".accessibilityIdentifier(\"group.settings.leaveNote\")", ".accessibilityIdentifier(\"group.settings.membershipFailed\")",
                      ".accessibilityIdentifier(\"group.settings.recoveryFailed\")", ".accessibilityIdentifier(\"group.settings.loading\")", ".accessibilityIdentifier(\"group.settings.recovering\")"] {
            #expect(settings.contains(token), "\(token)")
        }
        #expect(!settings.contains("navigationTitle") && !inbox.contains("GroupSettingsSubtitleLook") && inbox.components(separatedBy: "GroupSettingsShell(").count - 1 == 3, "one Emerald shell per screen: Settings, Who can post and Notifications")
        #expect(settings.components(separatedBy: "GroupContext.live(").count - 1 == 0 && inbox.components(separatedBy: "GroupContext.live(").count - 1 == 2)
        for token in ["Add people", "Remove people", "Edit"] { #expect(!settings.contains(token), "\(token)") }
        let direct = Self.section(of: inbox, from: "private struct DirectSettingsScreen: View {", to: "private struct GroupTitleView: View {")
        #expect(!direct.isEmpty)
        for token in ["GroupSettingsRowLabel", "GroupChoiceLightLabel", "GroupChoiceRowLook", "GroupSettingsShell", "GroupSettingsLook"] { #expect(!direct.contains(token), "\(token)") }
    }

    @Test(.enabled(if: GroupSettingsLookTests.appSources != nil)) func theThreeGroupSettingsScreensSitInTheEmeraldShellWithTheGroupTitleInTheHeaderAndReadableRows() {
        let views = Self.source("GroupSettingsLookViews.swift")
        let shell = Self.section(of: views, from: "struct GroupSettingsShell<Content: View>: View {", to: "\n}\n")
        #expect(shell.contains("EPPageHeader(title: title, back: { dismiss() }, subtitle: subtitle)") && shell.contains("EPPageHeader(title: title, back: { dismiss() })"), "the group title sits under the screen title on the green header; the pushed screens have only the title")
        #expect(shell.contains("GroupSettingsLook.subtitle(title: groupTitle, light: true)"), "the subtitle is still the trimmed real group title and never empty")
        let inbox = Self.source("InboxScreens.swift")
        let screens = Self.section(of: inbox, from: "private struct GroupSettingsScreen: View {", to: "private struct DirectMenuButton: View {")
        #expect(!screens.contains("scheme == .light") && !screens.contains("colorScheme") && !screens.contains("foregroundStyle(.secondary)") && !screens.contains("navigationBarTitleDisplayMode"), "the one light palette: no system-scheme branch and no system gray text")
        for id in ["notifications", "mute", "showName", "posting", "leave", "leaveNote", "membershipFailed", "recoveryFailed", "loading", "recovering"] {
            #expect(screens.contains("\"group.settings.\(id)\"") , "group.settings.\(id)")
        }
        let rowLook = Self.section(of: views, from: "struct GroupChoiceRowLook: ViewModifier {", to: "struct GroupSettingsRowLabel: View {")
        #expect(rowLook.contains("content.epRow().listRowBackground(") && rowLook.contains(".fill(EP.tintMint)") && rowLook.contains(".strokeBorder(EP.green"), "the chosen option is a Mint Tint row with a Deep Sage rim; the other rows are hairline rows")
        let chevron = Self.source("LocalPushLabel.swift")
        #expect(chevron.contains("@Environment(\\.epActive) private var epActive") && chevron.contains("(epActive && epSurface == .white) ? AnyShapeStyle(EP.mint)"), "the disclosure chevron keeps 3:1 on the white sheet and is unchanged elsewhere")
    }

    @Test(.enabled(if: GroupSettingsLookTests.appSources != nil)) func theLookViewsAreInertDecorativeMarksAndLabelsAndOnlySettingsPostingAndNotificationsUseThem() {
        let views = Self.source("GroupSettingsLookViews.swift")
        #expect(!views.isEmpty)
        let mark = Self.section(of: views, from: "struct GroupChoiceMarkView: View {", to: "struct GroupChoiceLightLabel: View {")
        #expect(mark.contains(".accessibilityHidden(true)") && mark.contains("if selected { Image(systemName: \"checkmark\")"))
        for token in ["Button", "NavigationLink", "onTapGesture", "session", "navigator", "disabled", "accessibilityAddTraits", "accessibilityIdentifier"] {
            #expect(!Self.section(of: views, from: "struct GroupChoiceMarkView: View {", to: "struct GroupChoiceRowLook: ViewModifier {").contains(token), "\(token)")
        }
        #expect(views.contains("} else {\n            content\n        }"))
        #expect(Self.filesContaining("GroupChoiceLightLabel") == ["GroupSettingsLookViews.swift", "InboxScreens.swift"])
        #expect(Self.filesContaining("GroupSettingsRowLabel") == ["GroupDetailsScreen.swift", "GroupSettingsLookViews.swift", "InboxScreens.swift"])
        #expect(Self.source("GroupDetailsScreen.swift").components(separatedBy: "GroupSettingsRowLabel").count - 1 == 1 && Self.source("GroupDetailsScreen.swift").contains("LocalPushLabel { GroupSettingsRowLabel(title: NotifyCopy.title, summary: NotifyOptions.summary(setting)) }"))
        #expect(Self.filesContaining("GroupSettingsLook.") == ["GroupSettingsLookViews.swift"])
        #expect(!Self.source("GroupDetailsScreen.swift").contains("GroupSettingsLook") && !Self.source("GroupDetailsScreen.swift").contains("GroupChoice"))
    }
}

extension GroupSettingsLookTests {
    @Test(.enabled(if: GroupSettingsLookTests.appSources != nil)) func settingsShellHidesTheSystemBar() {
        let shell = Self.source("GroupSettingsLookViews.swift")
        #expect(shell.components(separatedBy: ".toolbar(.hidden, for: .navigationBar)").count - 1 == 2, "both shell branches draw one header")
    }
}
