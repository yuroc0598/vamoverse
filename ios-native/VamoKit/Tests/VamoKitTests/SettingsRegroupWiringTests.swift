import Foundation
import Testing
@testable import VamoKit

struct SettingsRegroupWiringTests {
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

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theSettingsIndexIsAccountGeneralHelpThenOneSeparateSignOutAndDeleteGroup() throws {
        let me = Self.source("MeScreen.swift")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        let marks = ["Section(header: SettingsHeading(title: \"Account\"))", "ForEach(settings.account)", "if let addChild = settings.addChild, session.account?.adultConfirmed == true { SettingsLink(entry: addChild) }",
                     "EPRowLabel(title: \"Password\", symbol: HubSymbol.password)", "EPRowLabel(title: \"Privacy\", symbol: HubSymbol.privacy)", "Section(header: SettingsHeading(title: \"General\"))",
                     "Section(header: SettingsHeading(title: \"Help\"))", "EPRowLabel(title: \"Help & support\", symbol: HubSymbol.help)", "EPRowLabel(title: \"Terms & privacy\", symbol: HubSymbol.legal)",
                     "if settings.signOut != nil || settings.delete != nil {", "MeRow(row: signOut, iconed: true).epRow()", "MeRow(row: delete, iconed: true).epRow()"]
        var positions: [String.Index] = []
        for mark in marks { positions.append(try #require(content.range(of: mark), "\(mark)").lowerBound) }
        #expect(positions == positions.sorted())
        #expect(Self.section(of: content, from: "if settings.signOut != nil || settings.delete != nil {", to: "        }\n        .refreshable").components(separatedBy: "Section {").count - 1 == 1, "Sign out and Delete account share exactly one separate group")
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func everyDestinationHasItsOwnGlyphAndSignOutAndDeleteCarryTheirIconsAndAlerts() {
        let look = Self.source("MeLook.swift")
        let symbols = Self.section(of: look, from: "enum HubSymbol {", to: "\n}\n")
        for token in ["case \"settings.profile\": \"person\"", "case \"me.addChild\": \"person.badge.plus\"", "case \"me.notifications\": \"bell\"", "case \"me.calendarSync\": \"calendar\"",
                      "static let password = \"key\"", "static let privacy = \"eye\"", "static let help = \"questionmark.circle\"", "static let legal = \"doc.text\"",
                      "static let signOut = \"rectangle.portrait.and.arrow.right\"", "static let delete = \"trash\"", "static let settings = \"gearshape\"", "case \"lessons\": \"tennis.racket\"", "case \"hitting\": \"figure.tennis\"", "static let lessons = \"tennis.racket\""] {
            #expect(symbols.contains(token), "\(token)")
        }
        #expect(!symbols.contains("\"gearshape\"\n") || symbols.contains("static let settings = \"gearshape\""), "Notifications no longer shares the Settings glyph")
        let me = Self.source("MeScreen.swift")
        let row = Self.section(of: me, from: "private struct MeRow: View {", to: "extension FindVisibility")
        #expect(row.contains("EPRowLabel(title: row.title, symbol: HubSymbol.signOut)") && row.contains("EPRowLabel(title: row.title, symbol: HubSymbol.delete, role: .destructive)"))
        #expect(row.contains(".alert(\"Sign out?\", isPresented: $confirmingSignOut) {") && row.contains("Text(\"End this session on this device.\")") && row.contains("Button(\"Sign out\", role: .destructive) { session.signOut() }"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theDeleteAccountAlertNeedsTheTypedWordAndKeepsTheExistingDeleteCall() {
        let settings = Self.source("SettingsScreens.swift")
        let section = Self.section(of: settings, from: "private struct DeleteAccountSection: View {", to: "struct PublicPageEditScreen: View {")
        #expect(section.contains(".alert(\"Delete my account?\", isPresented: $asking) {") && section.contains("TextField(\"Type DELETE to continue\", text: $typed)"))
        #expect(section.contains("Button(\"Cancel\", role: .cancel) { typed = \"\" }") && section.contains("Button(\"Delete account\", role: .destructive) { Task { await delete() } }\n                        .disabled(typed != \"DELETE\")"))
        #expect(section.contains("Text(\"This permanently deletes your profile and your juniors’ data.\")") && section.contains("Deleting your account permanently removes your profile and your juniors’ data. Cancel upcoming bookings first."))
        #expect(section.contains("guard typed == \"DELETE\" else { return }") && section.contains("session.api.run(.accountDelete, DeleteAccountInput(confirm: typed))") && section.contains("session.signOut()"))
        #expect(!section.contains("ReasonSheet"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theMeRootAlignsEveryLabelToTheProfileNameThroughOneAvatarWidthColumn() {
        let me = Self.source("MeScreen.swift")
        let header = Self.section(of: me, from: "private var header: some View {", to: "@ViewBuilder\n    private func sectioned")
        #expect(header.contains("HStack(spacing: EmeraldPearl.Geometry.avatarColumnGap) {") && header.contains("size: EmeraldPearl.Geometry.avatarColumn"))
        #expect(Self.source("MeLook.swift").contains("EPRowLabel(title: title, symbol: symbol, leadingColumn: EmeraldPearl.Geometry.avatarColumn)"))
        #expect(Self.source("EPControls.swift").contains(".frame(minHeight: EmeraldPearl.Geometry.rowHeight, alignment: .leading)"))
    }
}
