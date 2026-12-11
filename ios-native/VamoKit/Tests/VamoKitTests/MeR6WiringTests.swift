import Foundation
import Testing
@testable import VamoKit

struct MeR6WiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: MeR6WiringTests.appSources != nil)) func theMeRootIsTheFoundationShellWithTheMeTitleAndNoOwnBackgroundOrSchemeBranch() {
        let me = Self.source("MeScreen.swift")
        let screen = Self.section(of: me, from: "struct MeScreen: View {", to: "@MainActor\n    static func load")
        #expect(screen.contains("EPTabRootScreen(title: \"Me\", titleSize: 22, topPadding: 22, bottomPadding: 19,") && screen.contains("Loaded(load: { () async throws(APIError) in"))
        #expect(!screen.contains(".navigationTitle(") && !screen.contains("preferredColorScheme"), "EPScreen owns the inline Me title; the screen does not set a second one")
        let list = Self.section(of: me, from: "private struct MeList: View {", to: "struct MeShareScreen: View {")
        #expect(!list.contains(".meListStyle()") && !list.contains("CalendarPalette") && !list.contains("CalendarInkStyle") && !list.contains("CalendarMutedStyle"))
        #expect(!list.replacingOccurrences(of: "MeHubLabel(", with: "").contains("HubLabel("), "the Me root rows use the Me-only label, not the shared HubLabel")
    }

    @Test(.enabled(if: MeR6WiringTests.appSources != nil)) func everyMeRootRowIsSeparatedByAFullWidthHairlineWithNoChevronAndNoRuleAtTheEdges() {
        let me = Self.source("MeScreen.swift")
        let list = Self.section(of: me, from: "private struct MeList: View {", to: "struct MeShareScreen: View {")
        #expect(list.contains("ScrollView {\n            VStack(spacing: 0) {\n                header\n                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)\n                    .padding(.top, 13)"))
        #expect(list.contains("MeRow(row: row, hub: true, hittingAlone: hittingAlone)") && list.contains("ForEach(Array(entries.enumerated()), id: \\.element.id) { index, entry in\n                    if index > 0 { EPCardDivider().padding(.horizontal, EmeraldPearl.Geometry.sheetPadding) }\n                    entryRow(entry)\n                        .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)\n                }\n            }\n            .buttonStyle(.plain)"))
        #expect(!list.contains(".epRow()") && !list.contains("List {") && !list.contains("EPChevron()"), "no system disclosure indicator and no list insets: dividers run the full row width")
        #expect(!list.contains(".meBlockSeparators("))
        let look = Self.source("MeLook.swift")
        let separators = Self.section(of: look, from: "struct MeBlockSeparators: ViewModifier {", to: "struct MeHubLabel")
        #expect(separators.contains(".listRowSeparator(first ? .hidden : .automatic, edges: .top)") && separators.contains(".listRowSeparator(last ? .hidden : .automatic, edges: .bottom)"))
    }

    @Test(.enabled(if: MeR6WiringTests.appSources != nil)) func theMeRowLabelReadsInkAndEmeraldFromTheFoundationAndKeepsA44ptTarget() {
        let look = Self.source("MeLook.swift")
        let label = Self.section(of: look, from: "struct MeHubLabel: View {", to: "extension View {")
        #expect(label.contains("EPRowLabel(title: title, symbol: symbol, iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.avatarColumn, emphasis: true, minHeight: EmeraldPearl.Geometry.rowHeight - EmeraldPearl.Geometry.hairline)"))
        #expect(look.contains("static let rowMinHeight: CGFloat = 52"))
        let hub = Self.section(of: look, from: "struct HubLabel: View {", to: "enum HubSymbol")
        #expect(hub.contains("Image(systemName: symbol).foregroundStyle(Color.accentColor).frame(width: 24)"), "the shared HubLabel used by Settings, Family and Add a child is unchanged")
        let me = Self.source("MeScreen.swift")
        let row = Self.section(of: me, from: "private struct MeRow: View {", to: "extension FindVisibility")
        #expect(row.contains("MeHubLabel(title: row.title, symbol: symbol)") && row.contains("MeHubLabel(title: \"Lessons\", symbol: HubSymbol.lessons)") && row.contains("NavigationLink(value: AppLink.parse(path)) { label.foregroundStyle(Color.primary) }"))
    }

    @Test(.enabled(if: MeR6WiringTests.appSources != nil)) func theHeaderKeepsEveryDestinationIdentifierAndHintAndTheQRIsMaskedByNothingNewlyRendered() {
        let me = Self.source("MeScreen.swift")
        let header = Self.section(of: me, from: "private var header: some View {", to: "@ViewBuilder\n    private func sectioned")
        for token in ["PhotoButton(playerId: nil, name: data.details.displayName, photoUrl: data.details.photoUrl, size: EmeraldPearl.Geometry.avatarColumn, saved: reload)", "NavigationLink(value: AppLink.myPage) { nameBlock }", "NavigationLink(value: link) { nameBlock }", "NavigationLink(value: AppLink.account) { nameBlock }", ".accessibilityIdentifier(\"me.name\")", ".accessibilityIdentifier(\"me.share\")", ".accessibilityIdentifier(\"me.adultQR\")", ".accessibilityLabel(\"Share my page\")", ".accessibilityLabel(\"Share my QR\")", ".accessibilityIdentifier(\"me.header\")", ".meQRLook()", ".padding(.vertical, 14)"] {
            #expect(header.contains(token), "\(token)")
        }
        #expect(me.contains("Image(systemName: \"qrcode\").font(.title3).frame(width: 44, height: 44).contentShape(Rectangle())"))
        #expect(!header.contains("UIPasteboard") && !header.contains("share.url"), "the root renders only the QR glyph; the code and link stay on the share screen")
    }

    @Test func theRoleRowsAreTheServersAndPaidHittingKeepsItsLabelAndHittingRoute() throws {
        let json = #"""
        {"groups":[
          {"key":"you","title":"You","rows":[{"key":"profile","title":"Sam Okafor","detail":null,"path":"/settings/account#profile","action":null}]},
          {"key":"money","title":"Money","rows":[{"key":"money","title":"Money","detail":null,"path":"/money","action":null}]},
          {"key":"coaching","title":"Coaching","rows":[
            {"key":"hitting","title":"Paid hitting","detail":null,"path":"/hitting","action":null},
            {"key":"students","title":"Players · 2","detail":null,"path":"/students","action":null},
            {"key":"packages","title":"Packages","detail":null,"path":"/settings/payouts","action":null}]},
          {"key":"settings","title":"Settings","rows":[]}
        ]}
        """#
        let layout = MeLayout(try VamoJSON.decoder().decode(MePage.self, from: Data(json.utf8)))
        #expect(layout.rootBlocks.map(\.key) == ["money", "coaching"])
        let coaching = try #require(layout.rootBlocks.last)
        #expect(coaching.rows.map(\.title) == ["Paid hitting", "Players · 2", "Packages"])
        let hitting = try #require(coaching.rows.first)
        if case .hitting = AppLink.parse(try #require(hitting.path)) {} else { Issue.record("Paid hitting must open the existing hitting-only route") }
    }
}
