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
        #expect(CalendarPaletteSpec.line == EmeraldPearl.hairline && CalendarPaletteSpec.surface == EmeraldPearl.white && CalendarPaletteSpec.accent == EmeraldPearl.green)
    }

    @Test(.enabled(if: !DirectPolishTests.source("ChatLook.swift").isEmpty)) func theHeaderDividerIsGoneBecauseTheEmeraldHeaderMeetsTheWhiteSheetDirectly() {
        let look = Self.source("ChatLook.swift")
        #expect(!look.contains("ChatHeaderDivider"))
        let inbox = Self.source("InboxScreens.swift")
        #expect(!inbox.contains("ChatHeaderDivider"))
        let top = "                VStack(spacing: 0) {\n                    if GroupChat.isGroup(conversation.thread), let pins, pinsFor?.accepts(currentContext()) == true {\n"
        #expect(inbox.contains(top), "the pinned bar is the first row under the header")
        for other in ["GroupDetailsScreen.swift", "ChatSearchScreen.swift", "ChatThumb.swift", "MainTabs.swift"] { #expect(!Self.source(other).contains("ChatHeaderDivider"), "\(other)") }
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 6)
        let group = Self.section(of: inbox, from: "ToolbarItem(placement: .principal) { GroupTitleView(header: header) }", to: "if let identity = DirectChat.identity(conversation.thread) {")
        #expect(!group.contains("DirectTitleView"))
    }

    @Test(.enabled(if: !DirectPolishTests.source("InboxScreens.swift").isEmpty)) func theMoreTriggerIsTheR6WhiteOutlinedTileWithTheSameTargetAndNoSystemButtonBacking() {
        let inbox = Self.source("InboxScreens.swift")
        let more = Self.section(of: inbox, from: "private struct DirectMenuButton: View {", to: "private struct DirectSettingsScreen: View {")
        #expect(more.contains(".foregroundStyle(EP.green)") && more.contains(".frame(width: 42, height: 42)"), "Deep Sage glyph in a 42pt circle")
        #expect(more.contains(".background(EP.white, in: Circle())"), "white circle")
        #expect(!more.contains("strokeBorder") && more.contains(".buttonStyle(.plain)"), "no decorative rim; the plain style keeps the explicit colors")
        for filled in [".buttonStyle(.bordered", ".buttonStyle(.borderedProminent", "Capsule", ".fill(", "glassEffect"] { #expect(!more.contains(filled), "\(filled)") }
    }

    @Test(.enabled(if: !DirectPolishTests.source("InboxScreens.swift").isEmpty)) func theNameHasNoDecorativeChevronAndTheSettingsRowIsOnePortraitSettingsAndPeerRow() {
        let inbox = Self.source("InboxScreens.swift")
        let title = Self.section(of: inbox, from: "private struct DirectTitleView: View {", to: "private struct GroupTitleView: View {")
        #expect(!title.contains("Image(") && !title.contains("chevron") && !title.contains("Label(") && !title.contains("Text(\">\")"))
        #expect(title.contains("Text(identity.name).font(.system(size: 18, weight: .bold))"))
    }

    @Test(.enabled(if: !DirectPolishTests.source("ChatLook.swift").isEmpty)) func theIncomingBubbleIsAlreadyWhiteWithTheThinNeutralBorderInLightAndKeepsTheDarkOriginalWhileOutgoingIsTintWithInkOnEmerald() {
        let look = Self.source("ChatLook.swift")
        let bubble = Self.section(of: look, from: "struct ChatBubbleLook: ViewModifier {", to: "struct ChatFieldLook: ViewModifier {")
        #expect(bubble.contains("if ep { return EP.tintMint }"), "outgoing and incoming bubbles are tint on Emerald Pearl surfaces")
        #expect(bubble.contains("mine ? (ep ? EP.ink : Color.white)"), "outgoing text is ink on Emerald Pearl surfaces")
        #expect(bubble.contains("if mine { return scheme == .light ? CalendarPalette.accent : Color.accentColor }"))
        #expect(bubble.contains(".overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(scheme == .light && !mine && !ep ? CalendarPalette.line : Color.clear, lineWidth: 1))"))
        #expect(bubble.contains(".background(fill, in: RoundedRectangle(cornerRadius: 16))"))
    }
}
