import Foundation
import Testing
@testable import VamoKit

/// Source wiring only: it shows what Settings renders, not how SwiftUI behaves; the native UI test `test74a` covers the screen on a Mac.
struct SettingsLegacyStartCoachingTests {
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

    private static func settingsContent() -> String {
        let me = source("MeScreen.swift")
        guard let start = me.range(of: "private struct SettingsContent"), let end = me.range(of: "struct PrivacyScreen: View {") else { return "" }
        return String(me[start.lowerBound..<end.lowerBound])
    }

    @Test(.enabled(if: SettingsLegacyStartCoachingTests.appSources != nil)) func settingsNoLongerExtractsOrRendersTheLegacyStartCoachingRowAndStillFiltersItFromTheTopRows() {
        let body = Self.settingsContent()
        #expect(!body.isEmpty)
        #expect(!body.contains("startRow") && !body.contains("hub: true") && !body.contains("Start coaching"))
        #expect(body.contains("private var topRows: [MePage.Row] { settings.top.filter { $0.key != \"addChild\" && $0.key != \"start\" } }"))
        #expect(body.contains("ForEach(topRows) { row in MeRow(row: row) }") && !body.contains("ForEach(settings.top)"))
        #expect(body.contains("Section(\"General\") {\n                ForEach(Array(settings.general.enumerated()), id: \\.offset) { _, item in"))
    }

    @Test(.enabled(if: SettingsLegacyStartCoachingTests.appSources != nil)) func theOtherSettingsRowsAndTheMyPageCallToActionAreUntouched() {
        let body = Self.settingsContent()
        #expect(body.contains("Section(\"Account\") {\n                ForEach(settings.account) { entry in SettingsLink(entry: entry) }\n                NavigationLink(value: AppLink.accountPrivacy) { HubLabel(title: \"Privacy\", symbol: \"lock.shield\") }"))
        let me = Self.source("MeScreen.swift")
        let privacyPage: String = {
            guard let start = me.range(of: "private struct PrivacyContent: View {"), let end = me.range(of: "private struct SettingsLink: View {") else { return "" }
            return String(me[start.lowerBound..<end.lowerBound])
        }()
        #expect(!body.contains("FindVisibilityRow("), "the Settings list no longer draws the Who can find me row")
        #expect(privacyPage.contains("case .visibility: FindVisibilityRow(current: data.details.findVisibility)"), "it lives on the dedicated Privacy page")
        #expect(body.contains("HubLabel(title: \"Help & support\", symbol: \"questionmark.circle\")") && body.contains("HubLabel(title: \"Terms & privacy\", symbol: \"lock\")"))
        #expect(body.contains("MeRow(row: signOut, centered: true)") && body.contains("MeRow(row: delete, centered: true)"))
        let screen = Self.source("MyPageScreen.swift")
        #expect(screen.contains("Button { openSetup(key) } label: { Text(\"Start coaching\").frame(maxWidth: .infinity) }") && screen.contains(".accessibilityIdentifier(\"mypage.startCoaching\")"))
        #expect(screen.contains(".navigationDestination(item: $openingSetup) { intended in"))
    }

    @Test func theServerStillSendsTheStartRowAndTheLayoutStillCarriesItFirstSoOnlyTheScreenDropsIt() throws {
        let layout = try String(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Sources/VamoKit/MeLayout.swift"), encoding: .utf8)
        #expect(layout.contains("top = (start.map { [$0] } ?? []) + rest.filter { $0.key == \"addChild\" } + rest.filter { $0.key != \"addChild\" }"))
    }
}
