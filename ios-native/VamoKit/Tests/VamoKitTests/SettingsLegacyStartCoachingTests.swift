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
        #expect(body.contains("private var topRows: [MePage.Row] { settings.top.filter { ![\"addChild\", \"parentalControls\", \"start\", \"password\", \"privacy\", \"terms\", \"privacyPolicy\"].contains($0.key) } }"))
        #expect(body.contains("WhiteCard(rows: topRows.map { AnyView(MeRow(row: $0)) })") && !body.contains("ForEach(settings.top)"))
        #expect(body.contains("private var generalRows: [AnyView] {\n        var rows: [AnyView] = settings.general.compactMap { item in\n            switch item {\n            case .link(let entry): AnyView(SvgSettingsRow(link: AppLink.parse(entry.path), title: entry.title, strokes: serverRowArt(for: entry.id), identifier: entry.id, value: entry.detail))\n            case .visibility: nil"))
    }

    @Test(.enabled(if: SettingsLegacyStartCoachingTests.appSources != nil)) func theOtherSettingsRowsAndTheMyPageCallToActionAreUntouched() {
        let body = Self.settingsContent()
        #expect(body.contains("var rows = [\n            AnyView(SvgSettingsRow(link: .accountSecurity, title: \"Password\", strokes: SettingsIconArt.keyRound, fills: SettingsIconArt.keyRoundFill, identifier: \"me.password\")),\n            AnyView(SvgSettingsRow(link: .accountPrivacy, title: \"Privacy\", strokes: SettingsIconArt.shield, identifier: \"me.privacy\")),\n        ]\n        if let parentalControls = settings.parentalControls, session.account?.adultConfirmed == true {\n            rows.append(AnyView(SvgSettingsRow(link: AppLink.parse(parentalControls.path), title: parentalControls.title, strokes: SettingsIconArt.userRoundCog, identifier: parentalControls.id, value: parentalControls.detail)))\n        }"))
        let me = Self.source("MeScreen.swift")
        let privacyPage: String = {
            guard let start = me.range(of: "private struct PrivacyContent: View {"), let end = me.range(of: "struct LegalScreen: View {") else { return "" }
            return String(me[start.lowerBound..<end.lowerBound])
        }()
        #expect(!body.contains("FindVisibilityRow("), "the Settings list no longer draws the Who can find me row")
        #expect(privacyPage.contains("case .visibility:\n                return AnyView(FindVisibilityRow(current: data.details.findVisibility) { choosingVisibility = true })"), "it lives on the dedicated Privacy page")
        #expect(body.contains("SvgSettingsRow(link: .help, title: \"Help & support\", strokes: SettingsIconArt.headset, identifier: \"me.help\")") && body.contains("svgLegalRow(title: \"Terms of Service\", strokes: SettingsIconArt.scrollText, identifier: \"me.terms\", document: terms)") && body.contains("svgLegalRow(title: \"Privacy Policy\", strokes: SettingsIconArt.fileText, identifier: \"me.privacyPolicy\", document: privacy)"))
        #expect(body.contains("SvgSignOutRow(row: signOut)") && body.contains("MeRow(row: delete)"))
    }

    @Test(.enabled(if: SettingsLegacyStartCoachingTests.appSources != nil)) func theServerStillSendsTheStartRowAndTheLayoutStillCarriesItFirstSoOnlyTheScreenDropsIt() throws {
        let layout = try String(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Sources/VamoKit/MeLayout.swift"), encoding: .utf8)
        #expect(layout.contains("top = (start.map { [$0] } ?? []) + rest.filter { $0.key == \"addChild\" } + rest.filter { $0.key != \"addChild\" }"))
    }
}
