import Foundation
import Testing
@testable import VamoKit

struct ChatRowSpecTests {
    @Test func theFrozenR4TokensAreExact() {
        #expect(ChatRowSpec.stripFill == 0xF2F4F6 && ChatRowSpec.stripInk == 0x475569 && ChatRowSpec.stripStrong == 0x1F2937)
        #expect(ChatRowSpec.stripRadius == 10 && ChatRowSpec.stripPaddingHorizontal == 12 && ChatRowSpec.stripPaddingVertical == 8)
        #expect(ChatRowSpec.stripFraction == 0.92 && ChatRowSpec.rowFraction == 0.94)
        #expect(ChatRowSpec.authorIncoming == 0x6B7280 && ChatRowSpec.authorMine == 0xFFEDDC)
        #expect(ChatRowSpec.stripFill != CalendarPaletteSpec.quiet, "the strip fill is the frozen token, not the thread background")
    }

    @Test func widthsAreFractionsOfTheActualContainerAndNeverExceedIt() {
        #expect(ChatRowGeometry.childWidth(container: 400, fraction: 0.92) == 368)
        #expect(abs(ChatRowGeometry.childWidth(container: 343, fraction: 0.94) - 322.42) < 0.001)
        #expect(ChatRowGeometry.childWidth(container: 200, fraction: 1) == 200 && ChatRowGeometry.childWidth(container: 200, fraction: 1.5) == 200)
        for bad in [0.0, -10, .infinity, .nan] { #expect(ChatRowGeometry.childWidth(container: bad, fraction: 0.92) == 0) }
        for fraction in [0.0, -1, .nan, .infinity] { #expect(ChatRowGeometry.childWidth(container: 300, fraction: fraction) == 0) }
        for width in stride(from: 120.0, through: 1_200, by: 37) {
            #expect(ChatRowGeometry.childWidth(container: width, fraction: ChatRowSpec.stripFraction) <= width)
            #expect(ChatRowGeometry.childWidth(container: width, fraction: ChatRowSpec.rowFraction) <= width)
        }
    }

    @Test func theStripIsCenteredAndAMessageRowIsAnchoredToItsEdgeWithoutForcingWidth() {
        #expect(ChatRowGeometry.originX(container: 400, width: 368, edge: .center) == 16)
        #expect(ChatRowGeometry.originX(container: 400, width: 300, edge: .leading) == 0)
        #expect(ChatRowGeometry.originX(container: 400, width: 300, edge: .trailing) == 100)
        #expect(ChatRowGeometry.originX(container: 400, width: 500, edge: .trailing) == 0 && ChatRowGeometry.originX(container: 400, width: 500, edge: .center) == 0)
        #expect(ChatRowGeometry.originX(container: .nan, width: 10, edge: .center) == 0)
        #expect(ChatRowGeometry.placedWidth(natural: 120, allowed: 322, exact: false) == 120, "a short message keeps its natural width")
        #expect(ChatRowGeometry.placedWidth(natural: 500, allowed: 322, exact: false) == 322, "a long message is capped, never compounded")
        #expect(ChatRowGeometry.placedWidth(natural: 40, allowed: 368, exact: true) == 368, "the strip fills its 92 percent")
        #expect(ChatRowGeometry.placedWidth(natural: .nan, allowed: 300, exact: false) == 0 && ChatRowGeometry.placedWidth(natural: 10, allowed: -1, exact: true) == 0)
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

    @Test(.enabled(if: !ChatRowSpecTests.source("ChatLook.swift").isEmpty)) func theLooksAreLightOnlyKeepDarkAndLiveOnlyInChatLook() {
        let look = Self.source("ChatLook.swift")
        let strip = Self.section(of: look, from: "struct ChatUpdateStripLook: ViewModifier {", to: "struct ChatAuthorLook: ViewModifier {")
        #expect(strip.contains("if scheme == .light {\n            content\n                .foregroundStyle(Color(hex: ChatRowSpec.stripInk))\n                .background(Color(hex: ChatRowSpec.stripFill), in: RoundedRectangle(cornerRadius: ChatRowSpec.stripRadius))\n        } else {\n            content\n        }"))
        let author = Self.section(of: look, from: "struct ChatAuthorLook: ViewModifier {", to: "struct ChatBubbleLook: ViewModifier {")
        #expect(author.contains("content.font(.caption2.weight(.semibold)).foregroundStyle(Color(hex: mine ? ChatRowSpec.authorMine : ChatRowSpec.authorIncoming))"))
        #expect(author.contains("} else {\n            content.font(.caption2.weight(.semibold)).opacity(0.85)\n        }"))
        let width = Self.section(of: look, from: "struct ChatRowWidth<Content: View>: View {", to: "struct ChatUpdateStripLook: ViewModifier {")
        #expect(width.contains("fraction: light ? ChatRowSpec.stripFraction : 1, mode: .exact, edge: .center") && width.contains("fraction: light ? ChatRowSpec.rowFraction : 1, mode: .cap, edge: mine ? .trailing : .leading"))
        let layout = Self.section(of: look, from: "struct ChatFractionalWidth: Layout {", to: "struct ChatRowWidth<Content: View>: View {")
        #expect(layout.contains("ChatRowGeometry.childWidth(container:") && layout.contains("ChatRowGeometry.placedWidth(") && layout.contains("ChatRowGeometry.originX("))
        #expect(!layout.contains("UIScreen") && !layout.contains("UIDevice") && !layout.contains("UIApplication"), "sizes come from the proposed container, never a device constant")
        for name in ["GroupDetailsScreen.swift", "ChatSearchScreen.swift", "ChatThumb.swift", "MainTabs.swift", "CalendarDayGrid.swift"] {
            let text = Self.source(name)
            for token in ["ChatRowWidth", "ChatUpdateStripLook", "ChatAuthorLook", "ChatFractionalWidth"] { #expect(!text.contains(token), "\(name) \(token)") }
        }
    }

    @Test(.enabled(if: !ChatRowSpecTests.source("InboxScreens.swift").isEmpty)) func onlyTheNativeDirectRowsUseTheStripAndWidthLooksAndTheGroupBubbleIsUntouched() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.components(separatedBy: "ChatRowWidth(kind: .strip) {").count - 1 == 1 && inbox.components(separatedBy: "ChatRowWidth(kind: .message(mine: message.mine)) {").count - 1 == 1)
        let direct = Self.section(of: inbox, from: "    private func directRows(_ conversation: Conversation) -> [ChatRow] {", to: "    @ViewBuilder\n    private func bubbleContent(_ message: ChatMessage) -> some View {")
        #expect(direct.contains("stripText(run).multilineTextAlignment(.leading)") && direct.contains(".padding(.horizontal, ChatRowSpec.stripPaddingHorizontal)\n                        .padding(.vertical, ChatRowSpec.stripPaddingVertical)\n                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)\n                        .chatUpdateStripLook()\n                        .contentShape(Rectangle())"))
        #expect(direct.contains(".accessibilityValue(open ? \"Expanded\" : \"Collapsed\")") && direct.contains(".accessibilityIdentifier(\"conversation.updates\")") && direct.contains("if open { ForEach(run.messages) { directSystemLine($0) } }"))
        #expect(direct.contains("count.foregroundColor = Color(hex: ChatRowSpec.stripStrong)") && direct.contains("summary.foregroundColor = Color(hex: ChatRowSpec.stripInk)") && direct.contains("count.font = .footnote.weight(.semibold)"))
        #expect(direct.contains("Text(ChatRowCopy.author(message)).chatAuthorLook(mine: message.mine)") && !direct.contains(".caption.weight(.semibold)"))
        #expect(!direct.contains("session.api") && !direct.contains("Task {") && !direct.contains("navigator.open(.") )
        let group = Self.section(of: inbox, from: "    private func bubble(_ message: ChatMessage, threadKind: String) -> some View {", to: "    private func directRows(_ conversation: Conversation) -> [ChatRow] {")
        #expect(!group.contains("ChatRowWidth") && !group.contains("chatAuthorLook") && group.contains("if !message.mine { Text(message.senderName).font(.caption).foregroundStyle(ChatMutedStyle()) }"))
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 6)
        #expect(inbox.contains("struct ConversationScreen: View {\n    let threadId: String\n    @Environment(SessionStore.self) private var session\n    @Environment(Toasts.self) private var toasts\n    @Environment(Navigator.self) private var navigator\n    @Environment(\\.colorScheme) private var scheme"))
    }
}
