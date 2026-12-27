import Foundation
import Testing
@testable import VamoKit

struct SettingsEmeraldWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: SettingsEmeraldWiringTests.appSources != nil)) func theSettingsIndexIsOneCenteredTitleOverGreyCardsWithTheSameRows() {
        let me = Self.source("MeScreen.swift")
        let screen = Self.section(of: me, from: "struct SettingsScreen: View {", to: "private struct SettingsContent: View {")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        #expect(screen.contains("VStack(spacing: 0) {") && screen.contains("SettingsHeader(back: { dismiss() })") && screen.contains(".background(EP.syslineCard.ignoresSafeArea())") && screen.contains(".toolbar(.hidden, for: .navigationBar)") && screen.contains(".task { await store.refresh(session) }"))
        #expect(!content.isEmpty && !content.contains(".meListStyle()") && !content.contains("preferredColorScheme") && !content.contains("Color(hex") && !content.contains("EPCardHeading"))
        for id in ["me.privacy", "me.password", "me.help", "me.terms", "me.privacyPolicy"] { #expect(content.contains("identifier: \"\(id)\""), "\(id)") }
        #expect(content.contains("SvgSignOutRow(row: signOut)") && content.contains("MeRow(row: delete)") && content.contains(".refreshable { await reload() }"))
    }

    @Test(.enabled(if: SettingsEmeraldWiringTests.appSources != nil)) func theDeliveryTogglesNeverSwallowATap() {
        let settings = Self.source("SettingsScreens.swift")
        let change = Self.section(of: settings, from: "private func change(_ channel: Channel, to value: Bool) {", to: "private func write(_ channel: Channel, _ value: Bool, _ token: Int, _ viewer: String?) async {")
        #expect(change.contains("lines[channel] = .failed(AccountFields.notSaved)") && change.contains("toasts.warn(AccountFields.notSaved)"), "guard rejects surface a failed line + toast, never silence")
        #expect(settings.contains(".toggleStyle(EPToggleStyle(showLabel: false))"), "delivery rows use the Button-based toggle that actuates on every lane")
    }
}
