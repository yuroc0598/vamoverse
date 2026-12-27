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

    @Test(.enabled(if: MeR6WiringTests.appSources != nil)) func theMeRootIsTheProfileItselfWithNoBarAndNoOwnBackgroundOrSchemeBranch() {
        let me = Self.source("MeScreen.swift")
        let screen = Self.section(of: me, from: "struct MeScreen: View {", to: "@MainActor\n    static func load")
        #expect(screen.contains("Loaded(load: { () async throws(APIError) in") && !screen.contains("EPTabRootScreen(title: \"Me\""))
        #expect(!screen.contains(".navigationTitle(") && !screen.contains("preferredColorScheme"), "the profile owns its chrome; the screen does not set a second title")
        let profile = Self.source("MeProfile.swift")
        #expect(!profile.contains(".meListStyle()") && !profile.contains("CalendarPalette") && !profile.contains("CalendarInkStyle") && !profile.contains("CalendarMutedStyle"))
        #expect(!profile.replacingOccurrences(of: "MeProfileTile(", with: "").contains("HubLabel("), "the Me tiles use the Me-only label, not the shared HubLabel")
    }

    @Test(.enabled(if: MeR6WiringTests.appSources != nil)) func everyMeSheetRowIsSeparatedByAHairlineWithNoChevron() {
        let profile = Self.source("MeProfile.swift")
        let sheet = Self.section(of: profile, from: "private var sheet: some View {", to: "private var moneyLink: AppLink {")
        #expect(sheet.contains("EPCardDivider().padding(.horizontal, 16)"))
        #expect(sheet.contains("MeProfileCardRow(icon: \"clock\", title: \"Past Sessions\", value: nil)") && sheet.contains("MeProfileCardRow(icon: \"creditcard\", title: \"Money\", value: moneyValue)"))
        #expect(!sheet.contains(".epRow()") && !sheet.contains("List {") && !sheet.contains("EPChevron()"), "no system disclosure indicator and no list insets")
        #expect(!sheet.contains(".meBlockSeparators("))
        let look = Self.source("MeLook.swift")
        let separators = Self.section(of: look, from: "struct MeBlockSeparators: ViewModifier {", to: "struct MeHubLabel")
        #expect(separators.contains(".listRowSeparator(first ? .hidden : .automatic, edges: .top)") && separators.contains(".listRowSeparator(last ? .hidden : .automatic, edges: .bottom)"))
    }

    @Test(.enabled(if: MeR6WiringTests.appSources != nil)) func theMeCardRowKeepsA56ptTarget() {
        let profile = Self.source("MeProfile.swift")
        #expect(profile.contains(".frame(minHeight: MeProfileLook.rowHeight)"))
        #expect(profile.contains("static let rowHeight: CGFloat = 56"))
        let hub = Self.section(of: Self.source("MeLook.swift"), from: "struct HubLabel: View {", to: "enum HubSymbol")
        #expect(hub.contains("Image(systemName: symbol).foregroundStyle(Color.accentColor).frame(width: 24)"), "the shared HubLabel used by Settings, Family and Add a child is unchanged")
    }

    @Test(.enabled(if: MeR6WiringTests.appSources != nil)) func theHeaderKeepsEveryDestinationIdentifierAndRendersOnlyThePlainAvatar() {
        let profile = Self.source("MeProfile.swift")
        let header = Self.section(of: profile, from: "private var header: some View {", to: "private func followRow")
        for token in ["NavigationLink(value: AppLink.editProfile)", "NavigationLink(value: AppLink.shareProfile)", ".accessibilityIdentifier(\"me.editProfile\")", ".accessibilityIdentifier(\"me.share\")", ".accessibilityIdentifier(\"me.header\")", ".accessibilityIdentifier(\"me.name\")", ".accessibilityIdentifier(\"me.username\")", "Avatar(name: liveName"] {
            #expect(header.contains(token), "\(token)")
        }
        #expect(!header.contains("UIPasteboard") && !header.contains("share.url"), "the header renders no code or link; those stay on the share screen")
        #expect(!header.contains("PhotoButton("))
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
