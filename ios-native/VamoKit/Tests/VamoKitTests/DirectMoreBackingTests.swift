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
        let cluster = Self.section(of: inbox, from: "private func trailingCluster(thread:", to: "private func clusterRow(thread:")
        #expect(!cluster.isEmpty)
        #expect(cluster.contains("if #available(iOS 26.0, *), scheme == .light {"))
        #expect(cluster.contains("ToolbarItem(placement: .topBarTrailing) { clusterRow(thread: thread) }\n                .sharedBackgroundVisibility(.hidden)"))
        #expect(cluster.components(separatedBy: "sharedBackgroundVisibility").count - 1 == 1 && cluster.components(separatedBy: ".hidden").count - 1 == 1)
        #expect(cluster.components(separatedBy: "ToolbarItem(placement: .topBarTrailing)").count - 1 == 3, "one trailing item per branch")
        let row = Self.section(of: inbox, from: "private func clusterRow(thread:", to: "private struct DirectMenuButton: View {")
        #expect(row.contains("HStack(spacing: 8) {") && row.contains("if thread.pairBlocked != true, let slug = bookSlug(thread) {") && row.contains("DirectMenuButton(openSearch: { showSearch = true }, openSettings: { showSettings = true }, removeDate:"), "Book and the menu share the single trailing slot, and there is no Book once one of the two has blocked the other")
    }

    @Test(.enabled(if: !DirectMoreBackingTests.inbox.isEmpty)) func onlyTheLightSchemeAsksForTheHiddenBackingAndNothingElseInTheAppGainsTheModifier() {
        let inbox = Self.inbox
        #expect(inbox.contains("trailingCluster(thread: conversation.thread)"))
        #expect(inbox.components(separatedBy: "trailingCluster(thread: conversation.thread").count - 1 == 1 && inbox.components(separatedBy: "leadingCluster(thread: conversation.thread)").count - 1 == 3 && inbox.components(separatedBy: "sharedBackgroundVisibility").count - 1 == 3, "leading, trailing and the lone Back hide the glass; nothing else gains the modifier")
        let alone = Self.section(of: inbox, from: "private var backOnly: some ToolbarContent {", to: "private func leadingCluster(thread:")
        #expect(alone.contains("if #available(iOS 26.0, *), scheme == .light {") && alone.components(separatedBy: "ToolbarItem(placement: .topBarLeading) { backButton }").count - 1 == 3, "the lone Back follows the same rule")
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Vamoverse", isDirectory: true)
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        #expect(!names.isEmpty)
        let details = (try? String(contentsOf: root.appendingPathComponent("GroupDetailsScreen.swift"), encoding: .utf8)) ?? ""
        #expect(details.components(separatedBy: "sharedBackgroundVisibility").count - 1 == 1 && details.contains(".accessibilityIdentifier(\"details.edit\")\n                    }\n                    .sharedBackgroundVisibility(.hidden)"), "a group's Edit button is the only other place")
        for name in names where name.hasSuffix(".swift") && !["InboxScreens.swift", "LessonsScreen.swift", "GroupDetailsScreen.swift"].contains(name) {
            let text = (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
            #expect(!text.contains("sharedBackgroundVisibility") && !text.contains("DirectMoreToolbar"), "\(name)")
        }
    }

    @Test(.enabled(if: !DirectMoreBackingTests.inbox.isEmpty)) func theMenuButtonItsTargetLabelIdsPopoverAndTheGroupAndLeadingItemsAreUnchanged() {
        let inbox = Self.inbox
        let more = Self.section(of: inbox, from: "private struct DirectMenuButton: View {", to: "enum EPConfirmTone {")
        #expect(more.contains("Button { open = true } label: {\n            Image(systemName: \"ellipsis\")\n                .font(.body.weight(.semibold))\n                .foregroundStyle(EP.green)\n                .frame(width: 42, height: 42)\n                .background(EP.white, in: Circle())"))
        #expect(more.contains(".accessibilityLabel(\"More\").accessibilityIdentifier(\"direct.menu\")") && more.contains(".popover(isPresented: $open) {") && more.contains(".presentationCompactAdaptation(.popover)"))
        #expect(more.contains("Button { open = false; openSearch() } label: {") && more.contains("Button { open = false; openSettings() } label: {") && more.contains("direct.menu.search") && more.contains("direct.menu.settings"))
        for filled in ["Capsule", "glassEffect", "sharedBackgroundVisibility"] { #expect(!more.contains(filled), "\(filled)") }
        let group = Self.section(of: inbox, from: "ToolbarItem(placement: .principal) { GroupTitleView(header: header) }", to: "if DirectChat.isOneToOne(conversation.thread), !DirectChat.menu(conversation.thread, muted: muteState.value).isEmpty || viewedDate != nil {")
        #expect(!group.isEmpty)
        #expect(group.contains("Button { menuOpen = true } label: { Image(systemName: \"ellipsis\").foregroundStyle(EP.text(.primary, on: .green)).frame(width: 44, height: 44).contentShape(Rectangle()) }") && !group.contains("DirectMoreToolbar") && !group.contains("sharedBackgroundVisibility"))
        #expect(inbox.contains("HStack(spacing: 4) {") && inbox.contains("Button { showSettings = true } label: { DirectTitleView(identity: identity) }.buttonStyle(.plain).accessibilityIdentifier(\"conversation.title.details\")"), "the direct title leads with back and avatar")
        #expect(inbox.contains("VStack(alignment: .leading, spacing: 1) {") && inbox.contains("Text(identity.name).font(.system(size: 18, weight: .bold))"), "the direct title leads under the avatar (frame 15/113)")
        let actions = Self.section(of: inbox, from: "ForEach(available, id: \\.self) { action in", to: ".toolbar(.hidden, for: .navigationBar)")
        #expect(!actions.isEmpty && actions.contains("Button(role: action == .unblock ? nil : .destructive) { startAction(action) }") && actions.contains("Image(systemName: action == .report ? \"flag\" : \"slash.circle\")") && actions.components(separatedBy: ".foregroundStyle(EP.red)").count - 1 == 2 && actions.contains("Text(DirectActionCopy.label(action))"), "Block and Report are red, each with its own symbol and word")
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 2, "the conversation and Direct Settings each read who is signed in, once")
    }
}
