import Foundation
import Testing
@testable import VamoKit

struct GroupHeaderOnGreenTests {
    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: !GroupHeaderOnGreenTests.source("InboxScreens.swift").isEmpty)) func theGroupThreadTitleAndSubtitleAreWhiteAndSoftWhiteOnTheGreenHeader() {
        let inbox = Self.source("InboxScreens.swift")
        let title = Self.section(of: inbox, from: "private struct GroupTitleView: View {", to: "private struct MessageComposer: View")
        #expect(!title.isEmpty)
        #expect(title.contains("Text(header.title).font(.headline).foregroundStyle(EP.text(.primary, on: .green)).lineLimit(1).truncationMode(Self.datedTitle(header.title) ? .middle : .tail)"))
        #expect(title.contains("static func datedTitle(_ title: String) -> Bool"))
        #expect(title.contains("[\"Mon\", \"Tue\", \"Wed\", \"Thu\", \"Fri\", \"Sat\", \"Sun\"]"))
        #expect(title.contains("Text(subtitle).font(.caption).foregroundStyle(EP.text(.secondary, on: .green)).lineLimit(1).truncationMode(.head).accessibilityIdentifier(\"group.subtitle\")"))
        #expect(!title.contains(".foregroundStyle(.secondary)") && !title.contains(".foregroundStyle(.primary)"))
        #expect(title.contains(".accessibilityElement(children: .combine)") && title.contains(".accessibilityAddTraits(.isHeader)") && title.contains(".accessibilityIdentifier(\"group.title\")"))
    }

    @Test(.enabled(if: !GroupHeaderOnGreenTests.source("InboxScreens.swift").isEmpty)) func theGroupMenuTriggerIsWhiteOnGreenAndTheWhitePopoverKeepsItsOwnInk() {
        let inbox = Self.source("InboxScreens.swift")
        let group = Self.section(of: inbox, from: "ToolbarItem(placement: .principal) { GroupTitleView(header: header) }", to: "if DirectChat.isOneToOne(conversation.thread)")
        #expect(group.contains("Button { menuOpen = true } label: { Image(systemName: \"ellipsis\").foregroundStyle(EP.text(.primary, on: .green)).frame(width: 44, height: 44).contentShape(Rectangle()) }"))
        let popover = Self.section(of: group, from: ".popover(isPresented: $menuOpen) {", to: ".presentationCompactAdaptation(.popover)")
        #expect(!popover.isEmpty && !popover.contains("on: .green") && !popover.contains("EP.text("))
        #expect(group.components(separatedBy: "on: .green").count - 1 == 1)
    }

    @Test(.enabled(if: !GroupHeaderOnGreenTests.source("GroupDetailsScreen.swift").isEmpty)) func theGroupDetailsTitleIsWhiteOnTheGreenHeaderLikeItsSubtitle() {
        let details = Self.source("GroupDetailsScreen.swift")
        let title = Self.section(of: details, from: "private struct GroupDetailsTitleView: View {", to: "\n}\n")
        #expect(title.contains("Text(title).font(.headline).epText(.primary, surface: .green).lineLimit(2).truncationMode(.tail)"))
        #expect(title.contains("Text(subtitle).font(.caption).epText(.secondary, surface: .green)"))
        #expect(!title.contains(".foregroundStyle(.secondary)") && !title.contains(".foregroundStyle(.primary)"))
    }

    @Test(.enabled(if: !GroupHeaderOnGreenTests.source("InboxScreens.swift").isEmpty)) func everyPrincipalHeaderTitleOnTheGreenBarNamesItsForegroundExplicitly() {
        let inbox = Self.source("InboxScreens.swift")
        let direct = Self.section(of: inbox, from: "private struct DirectTitleView: View {", to: "private struct GroupTitleView: View {")
        let group = Self.section(of: inbox, from: "private struct GroupTitleView: View {", to: "private struct MessageComposer: View")
        for view in [direct, group] {
            #expect(view.contains("EP.text(.primary, on: .green)") && view.contains("EP.text(.secondary, on: .green)"))
        }
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 6)
    }
}
