import Foundation
import Testing
@testable import VamoKit

struct DirectPolishTests {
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

    @Test func theFrozenNeutralLineAndWhiteSurfaceAreTheExactTokens() {
        #expect(CalendarPaletteSpec.line == 0xE3E3E6 && CalendarPaletteSpec.surface == 0xFFFFFF && CalendarPaletteSpec.accent == 0x9A3412)
    }

    @Test(.enabled(if: !DirectPolishTests.source("ChatLook.swift").isEmpty)) func theHeaderDividerIsOneHairlineWithTheLightLineAndTheDarkSeparatorAndIsHiddenFromAccessibility() {
        let look = Self.source("ChatLook.swift")
        let divider = Self.section(of: look, from: "struct ChatHeaderDivider: View {", to: "struct ChatBubbleLook: ViewModifier {")
        #expect(divider.contains(".fill(scheme == .light ? CalendarPalette.line : Color(.separator))") && divider.contains(".frame(height: 1)") && divider.contains(".accessibilityHidden(true)"))
        #expect(!divider.contains("Button") && !divider.contains("onTapGesture"))
        #expect(look.components(separatedBy: "struct ChatHeaderDivider").count - 1 == 1)
    }

    @Test(.enabled(if: !DirectPolishTests.source("InboxScreens.swift").isEmpty)) func theDividerSitsFirstUnderTheNavBarForOneToOneAndGroupsAndTheRestOfTheGroupBranchIsUntouched() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.components(separatedBy: "ChatHeaderDivider()").count - 1 == 1)
        let top = "                VStack(spacing: 0) {\n                    if DirectChat.isOneToOne(conversation.thread) || GroupChat.isGroup(conversation.thread) { ChatHeaderDivider() }\n                    if GroupChat.isGroup(conversation.thread), let pins, pinsFor?.accepts(currentContext()) == true {\n                        PinBarView("
        #expect(inbox.contains(top))
        for other in ["GroupDetailsScreen.swift", "ChatSearchScreen.swift", "ChatThumb.swift", "MainTabs.swift"] { #expect(!Self.source(other).contains("ChatHeaderDivider"), "\(other)") }
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 6)
        let group = Self.section(of: inbox, from: "ToolbarItem(placement: .principal) { GroupTitleView(header: header) }", to: "if let identity = DirectChat.identity(conversation.thread) {")
        #expect(!group.contains("ChatHeaderDivider") && !group.contains("DirectTitleView"))
    }

    @Test(.enabled(if: !DirectPolishTests.source("InboxScreens.swift").isEmpty)) func theMoreTriggerStaysABareAccentGlyphWithTheSameTargetAndNoFilledRestingTile() {
        let inbox = Self.source("InboxScreens.swift")
        let more = Self.section(of: inbox, from: "private struct DirectMenuButton: View {", to: "private struct DirectSettingsScreen: View {")
        #expect(more.contains("Button { open = true } label: { Image(systemName: \"ellipsis\").frame(width: 44, height: 44).contentShape(Rectangle()) }"))
        #expect(more.contains(".accessibilityLabel(\"More\").accessibilityIdentifier(\"direct.menu\")"))
        for filled in [".background", ".overlay", ".buttonStyle(.bordered", ".buttonStyle(.borderedProminent", "Capsule", "RoundedRectangle", ".fill("] { #expect(!more.contains(filled), "\(filled)") }
        let look = Self.source("AppTint.swift")
        #expect(look.contains("content.tint(scheme == .light ? Color(hex: CalendarPaletteSpec.accent) : Color.accentColor)"))
    }

    @Test(.enabled(if: !DirectPolishTests.source("InboxScreens.swift").isEmpty)) func theNameHasNoDecorativeChevronAndTheSettingsRowIsOnePortraitSettingsAndPeerRow() {
        let inbox = Self.source("InboxScreens.swift")
        let title = Self.section(of: inbox, from: "private struct DirectTitleView: View {", to: "private struct GroupTitleView: View {")
        #expect(!title.contains("Image(") && !title.contains("chevron") && !title.contains("Label(") && !title.contains("Text(\">\")"))
        #expect(title.contains("Text(identity.name).font(.headline)"))
        let settings = Self.section(of: inbox, from: "private struct DirectSettingsScreen: View {", to: "private struct GroupTitleView: View {")
        #expect(settings.contains("HStack(spacing: 8) {\n                        settingsPortrait\n                        VStack(spacing: 1) {\n                            Text(GroupChatCopy.settings).font(.headline).lineLimit(1)"))
    }

    @Test(.enabled(if: !DirectPolishTests.source("ChatLook.swift").isEmpty)) func theIncomingBubbleIsAlreadyWhiteWithTheThinNeutralBorderInLightAndKeepsTheDarkOriginalAndOutgoingUnchanged() {
        let look = Self.source("ChatLook.swift")
        let bubble = Self.section(of: look, from: "struct ChatBubbleLook: ViewModifier {", to: "struct ChatFieldLook: ViewModifier {")
        #expect(bubble.contains("return scheme == .light ? CalendarPalette.surface : Color(.secondarySystemBackground)"))
        #expect(bubble.contains("if mine { return scheme == .light ? CalendarPalette.accent : Color.accentColor }"))
        #expect(bubble.contains(".overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(scheme == .light && !mine ? CalendarPalette.line : Color.clear, lineWidth: 1))"))
        #expect(bubble.contains(".background(fill, in: RoundedRectangle(cornerRadius: 16))"))
    }
}
