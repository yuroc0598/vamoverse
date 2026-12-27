import Foundation
import Testing
@testable import VamoKit

struct ChatRowSpecTests {
    @Test func theTokensAreTheSharedPalette1bRoles() {
        #expect(ChatRowSpec.stripFill == EmeraldPearl.tintMint && ChatRowSpec.stripInk == EmeraldPearl.readable && ChatRowSpec.stripStrong == EmeraldPearl.ink)
        #expect(ChatRowSpec.stripRadius == 10 && ChatRowSpec.stripPaddingHorizontal == 12 && ChatRowSpec.stripPaddingVertical == 8)
        #expect(ChatRowSpec.stripFraction == 0.92 && ChatRowSpec.rowFraction == 0.94)
        #expect(ChatRowSpec.authorIncoming == EmeraldPearl.readable && ChatRowSpec.authorMine == EmeraldPearl.white)
        #expect(ChatRowSpec.stripFill != CalendarPaletteSpec.quiet, "the strip fill is Mint Tint, not the white thread canvas")
        #expect(CalendarPaletteSpec.contrast(ChatRowSpec.stripStrong, ChatRowSpec.stripFill) >= 4.5, "Ink on the Mint Tint strip")
        #expect(CalendarPaletteSpec.contrast(ChatRowSpec.stripInk, ChatRowSpec.stripFill) >= 4.5, "Secondary Text on the Mint Tint strip")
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
        #expect(strip.contains("if scheme == .light {\n            content\n                .padding(.horizontal, ChatRowSpec.stripPaddingHorizontal)\n                .padding(.vertical, ChatRowSpec.stripPaddingVertical)\n                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)\n                .foregroundStyle(ep ? EP.ink : Color(hex: ChatRowSpec.stripInk))\n                .background(ep ? EP.tintMint : Color(hex: ChatRowSpec.stripFill), in: RoundedRectangle(cornerRadius: ChatRowSpec.stripRadius))\n        } else {\n            content\n                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)\n                .padding(.horizontal, 12)\n        }"))
        #expect(strip.components(separatedBy: "} else {")[1].contains("ChatRowSpec") == false, "the dark strip path uses none of the new metrics and keeps the previous frame-then-12pt-padding order")
        let author = Self.section(of: look, from: "struct ChatAuthorLook: ViewModifier {", to: "struct ChatBubbleLook: ViewModifier {")
        #expect(author.contains("content.font(.caption2.weight(.semibold)).foregroundStyle(ep ? (mine ? EP.white : EP.readable) : Color(hex: mine ? ChatRowSpec.authorMine : ChatRowSpec.authorIncoming))"))
        #expect(author.contains("} else {\n            content.font(.caption.weight(.semibold)).opacity(0.85)\n        }"), "dark keeps the exact previous caption semibold at 0.85 opacity")
        #expect(author.components(separatedBy: "} else {")[1].contains("caption2") == false)
        let width = Self.section(of: look, from: "struct ChatRowWidth<Content: View>: View {", to: "struct ChatUpdateStripLook: ViewModifier {")
        #expect(width.contains("switch (kind, scheme == .light) {"))
        #expect(width.contains("case (.strip, true):\n            ChatFractionalWidth(fraction: ChatRowSpec.stripFraction, mode: .exact, edge: .center) { content }\n        case (.strip, false):\n            content\n"))
        #expect(width.contains("case (.message(let mine), true):\n            ChatFractionalWidth(fraction: ChatRowSpec.rowFraction, mode: .cap, edge: mine ? .trailing : .leading) { content }\n        case (.message(let mine), false):\n            content.frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)"), "dark rows keep the previous full-width frame with no Layout")
        #expect(!width.contains("fraction: light"), "no dark fraction-1 Layout remains")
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
        #expect(inbox.components(separatedBy: "ChatRowWidth(kind: .strip) {").count - 1 == 0 && inbox.components(separatedBy: "ChatRowWidth(kind: .message(mine: message.mine)) {").count - 1 == 2)
        let direct = Self.section(of: inbox, from: "    private func directRows(_ conversation: Conversation) -> [ChatRow] {", to: "    private func moveBubble(_ message: ChatMessage, threadKind: String) -> some View {")
        #expect(direct.contains("UpdateRuns.label(count: run.messages.count) + \" ›\"") && direct.contains(".accessibilityLabel(\"Needs your answer\")"))
        #expect(UpdateRuns.label(count: 3) == "3 updates")
        #expect(!direct.contains("ChatRowSpec.stripPadding"), "the new strip metrics live only in the light branch of the modifier")
        #expect(direct.contains(".accessibilityValue(open ? \"Expanded\" : \"Collapsed\")") && direct.contains(".accessibilityIdentifier(\"conversation.updates\")") && direct.contains("if open { ForEach(run.messages) { directSystemLine($0) } }"))
        let look = Self.source("ChatLook.swift")
        let strip = Self.section(of: look, from: "struct ChatUpdateStripText: View {", to: "\n}\n")
        #expect(strip.contains("@Environment(\\.colorScheme) private var scheme") && strip.contains("@Environment(\\.epActive) private var ep"), "the treatment reads the environment inside the sheet, not ConversationScreen's outer scheme")
        #expect(strip.contains("if scheme == .light {") && strip.contains("return (Text(when).fontWeight(.semibold) + Text(titles)).font(.footnote)"), "the dark branch is the original value")
        #expect(strip.contains("count.foregroundColor = ep ? EP.ink : Color(hex: ChatRowSpec.stripStrong)") && strip.contains("summary.foregroundColor = ep ? EP.readable : Color(hex: ChatRowSpec.stripInk)") && strip.contains("count.font = .footnote.weight(.semibold)"))
        #expect(direct.contains("Text(open ? \"Hide \\(run.messages.count) updates ⌃\" : UpdateRuns.label(count: run.messages.count) + \" ›\")") && !direct.contains("guard scheme == .light else"))
        #expect(direct.contains("if let author = ChatRowCopy.author(message) { Text(author).chatAuthorLook(mine: message.mine) }") && !direct.contains(".caption.weight(.semibold)"))
        #expect(!direct.contains("session.api") && !direct.contains("Task {") && !direct.contains("navigator.open(.") )
        let group = Self.section(of: inbox, from: "    private func bubble(_ message: ChatMessage, threadKind: String) -> some View {", to: "    private func directRows(_ conversation: Conversation) -> [ChatRow] {")
        #expect(!group.contains("ChatRowWidth") && !group.contains("chatAuthorLook") && group.contains("if !message.mine { Text(ClassChats.authorWithParents(name: message.senderName, parents: message.parentOf)).font(.caption).foregroundStyle(EP.ink) }"))
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 2)
        #expect(inbox.contains("struct ConversationScreen: View {\n    let threadId: String\n    var anchorMessageId: String? = nil\n    @Environment(CapabilitiesStore.self) private var capabilities\n    @Environment(SessionStore.self) private var session\n    @Environment(Toasts.self) private var toasts\n    @Environment(Navigator.self) private var navigator\n    @Environment(\\.colorScheme) private var scheme"))
    }

    @Test(.enabled(if: !ChatRowSpecTests.source("InboxScreens.swift").isEmpty)) func anExpiredInviteReadsExpiredNeverCancelledWithNoButtonsAndADimmedBlock() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("private var inviteExpired: Bool { kind == ChatRowCopy.inviteKind && inviteState == \"expired\" }"))
        #expect(inbox.contains("Text(\"Invite expired\")") && inbox.contains(".accessibilityIdentifier(firstId + \".expired\")"))
        #expect(!inbox.contains("Text(\"Invite expired\", comment:") && inbox.components(separatedBy: "Text(\"Invite expired\")").count - 1 == 1, "exactly one expired label, never beside Cancelled")
        #expect(inbox.contains("cancelled: message.updateInviteState == \"cancelled\" || message.updateInviteState == \"expired\""), "expired dims the lesson block like cancelled")
    }

    @Test(.enabled(if: !ChatRowSpecTests.source("InboxScreens.swift").isEmpty)) func everyConfirmDialogTapsAcrossTheFullButtonBox() {
        let inbox = Self.source("InboxScreens.swift")
        let card = Self.section(of: inbox, from: "struct EPConfirmCard: View {", to: "\n}\n")
        #expect(card.contains(".frame(maxWidth: .infinity, minHeight: 48)") && card.contains(".background(Color.white)") && card.contains(".contentShape(Rectangle())") && card.contains(".buttonStyle(.plain)"))
        #expect(!card.contains("Button(actionLabel)") && !card.contains("Button(\"Back\")"), "frame and hit shape live inside both labels, never on the string-init button")
    }

    @Test(.enabled(if: !ChatRowSpecTests.source("InboxScreens.swift").isEmpty)) func everyFullWidthButtonTapsAcrossTheWholeBox() {
        func box(_ name: String, _ needle: String) {
            let text = Self.source(name)
            let head = text.range(of: needle).map { String(text[..<$0.lowerBound].suffix(1200)) } ?? ""
            #expect(head.contains(".contentShape(Rectangle())"), "\(name) \(needle)")
        }
        func boxFrame(_ name: String, _ needle: String, _ frame: String) {
            let text = Self.source(name)
            let head = text.range(of: needle).map { String(text[..<$0.lowerBound].suffix(1200)) } ?? ""
            #expect(head.contains(frame), "\(name) \(needle)")
        }
        box("ConnectorScreens.swift", "\"connect.disconnect\"")
        box("EventPlayerMenuSheet.swift", "\"event.menu.remove\"")
        box("InboxScreens.swift", "\"direct.reportV3.send\"")
        box("InvitationsScreen.swift", ".accessibilityIdentifier(deleteId)")
        box("CoachingSettings.swift", "\"coaching.courts.rename.cancel\"")
        box("EmeraldPearl.swift", "\"epSheetClose\"")
        box("MeScreen.swift", "\"photo.source.takePhoto\"")
        boxFrame("ProviderScreen.swift", "\"provider.photo.close\"", ".frame(maxWidth: .infinity, minHeight: 48)")
    }
}
