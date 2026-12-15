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

    @Test(.enabled(if: SettingsEmeraldWiringTests.appSources != nil)) func theSettingsIndexIsOneEmeraldHeaderOverOneWhiteSheetWithInkHeadingsAndTheSameRows() {
        let me = Self.source("MeScreen.swift")
        let screen = Self.section(of: me, from: "struct SettingsScreen: View {", to: "private struct SettingsContent: View {")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        let heading = Self.section(of: me, from: "private struct SettingsHeading: View {", to: "struct HelpScreen: View {")
        #expect(screen.contains("EPScreen {\n            Group {") && screen.contains(".navigationTitle(\"Settings\")") && screen.contains(".task { await store.refresh(session) }"))
        #expect(!content.isEmpty && !content.contains(".meListStyle()") && !content.contains("preferredColorScheme") && !content.contains("Color(hex"))
        for title in ["Account", "General", "Help"] { #expect(content.contains("Section(header: SettingsHeading(title: \"\(title)\")) {"), "\(title)") }
        #expect(heading.contains(".font(.subheadline.weight(.semibold))") && heading.contains(".epText(.primary)") && heading.contains(".accessibilityAddTraits(.isHeader)"))
        for id in ["me.privacy", "me.password", "me.help", "me.legal"] { #expect(content.contains(".accessibilityIdentifier(\"\(id)\")"), "\(id)") }
        #expect(content.contains("MeRow(row: signOut, centered: true)") && content.contains("MeRow(row: delete, centered: true)") && content.contains(".refreshable { await reload() }"))
    }

    @Test(.enabled(if: SettingsEmeraldWiringTests.appSources != nil)) func theDeliveryTogglesNeverSwallowATap() {
        let settings = Self.source("SettingsScreens.swift")
        let change = Self.section(of: settings, from: "private func change(_ channel: Channel, to value: Bool) {", to: "private func write(_ channel: Channel, _ value: Bool, _ token: Int, _ viewer: String?) async {")
        #expect(change.contains("lines[channel] = .failed(AccountFields.notSaved)") && change.contains("toasts.warn(AccountFields.notSaved)"), "guard rejects surface a failed line + toast, never silence")
        #expect(settings.contains(".toggleStyle(EPToggleStyle(showLabel: false))"), "delivery rows use the Button-based toggle that actuates on every lane")
    }
}
