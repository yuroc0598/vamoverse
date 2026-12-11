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
        let marks = ["private var accountRows: [AnyView] {", "settings.account.map { AnyView(SettingsLink(entry: $0)) }", "if let addChild = settings.addChild, session.account?.adultConfirmed == true { rows.append(AnyView(SettingsLink(entry: addChild))) }",
                     "title: \"Password\", symbol: HubSymbol.password", "title: \"Privacy\", symbol: HubSymbol.privacy", "private var generalRows: [AnyView] {",
                     "private var helpRows: [AnyView] {", "title: \"Help & support\", symbol: HubSymbol.help", "title: \"Terms & privacy\", symbol: HubSymbol.legal",
                     "private var actionRows: [AnyView] {", "MeRow(row: signOut, iconed: true)", "MeRow(row: delete, iconed: true)",
                     "EPCardHeading(title: \"Account\", first: topRows.isEmpty)", "EPCardRows(rows: accountRows)", "EPCardHeading(title: \"General\")", "EPCardHeading(title: \"Help\")", "EPCardRows(rows: helpRows)", "if !actionRows.isEmpty {"]
        var positions: [String.Index] = []
        for mark in marks { positions.append(try #require(content.range(of: mark), "\(mark)").lowerBound) }
        #expect(positions == positions.sorted())
        #expect(Self.section(of: content, from: "if !actionRows.isEmpty {", to: "            }\n            .padding(.bottom, 24)").components(separatedBy: "EPCardRows(").count - 1 == 1, "Sign out and Delete account share exactly one separate card")
        #expect(content.contains("EPCardRows(rows: actionRows).padding(.top, 20)") && content.contains("ScrollView {") && !content.contains("List {"), "the Settings index is boxed cards with a gap before the account actions")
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
        #expect(row.contains("EPRowLabel(title: row.title, symbol: HubSymbol.signOut, iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.cardIconColumn, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight, iconGlyph: EmeraldPearl.Geometry.cardGlyphSize, iconAlignment: .leading) { EPChevron() }") && row.contains("EPRowLabel(title: row.title, symbol: HubSymbol.delete, iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.cardIconColumn, role: .destructive, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight, iconGlyph: EmeraldPearl.Geometry.cardGlyphSize, iconAlignment: .leading) { EPChevron() }"))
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
        #expect(Self.source("MeLook.swift").contains("EPRowLabel(title: title, symbol: symbol, iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.avatarColumn, emphasis: true, minHeight: EmeraldPearl.Geometry.rowHeight - EmeraldPearl.Geometry.hairline)"))
        #expect(Self.source("EPControls.swift").contains(".frame(minHeight: minHeight, alignment: .leading)") && Self.source("EPControls.swift").contains("var minHeight = EmeraldPearl.Geometry.rowHeight"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theDeleteAccountPageActionIsAFullWidthOutlinedRedButtonBelowTheDescription() {
        let settings = Self.source("SettingsScreens.swift")
        let section = Self.section(of: settings, from: "private struct DeleteAccountSection: View {", to: "struct PublicPageEditScreen: View {")
        #expect(section.contains(".frame(maxWidth: .infinity, minHeight: EmeraldPearl.Geometry.cardRowHeight)") && section.contains("RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous).strokeBorder(EP.green, lineWidth: EmeraldPearl.Geometry.hairline)"))
        #expect(section.contains(".foregroundStyle(SagePaint.destructive)") && section.contains(".buttonStyle(.plain)") && section.contains(".accessibilityIdentifier(\"account.delete\")"))
        #expect(section.contains("Payment records are kept for accounting, without your details."))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theMeRootIsOneHairlineSeparatedListOfPlainIconRowsAndTheSettingsIndexIsBoxedCards() {
        let me = Self.source("MeScreen.swift")
        let list = Self.section(of: me, from: "private struct MeList: View {", to: "struct MeShareScreen: View {")
        #expect(list.contains("private var entries: [Entry] {") && list.contains("out.append(.settings)") && !list.contains("ForEach(layout.rootBlocks)") && list.contains("ScrollView {"))
        let control = Self.source("EPControls.swift")
        let cards = Self.section(of: control, from: "struct EPCardRows: View {", to: "struct EPCardDivider: View {")
        #expect(cards.contains("row.padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)") && cards.contains("if index > 0 { EPCardDivider() }") && cards.contains("EPSectionHeading(title, tracking: EmeraldPearl.Geometry.headingTracking)") && cards.contains(".padding(.leading, EmeraldPearl.Geometry.cardHeadingInset)") && cards.contains("strokeBorder(EP.hairline"), "the card rows are padded but the hairlines run to the card edges")
        let nav = Self.section(of: me, from: "private struct SettingsNavRow: View {", to: "private struct SettingsLink: View {")
        #expect(nav.contains("iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.cardIconColumn, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight, iconGlyph: EmeraldPearl.Geometry.cardGlyphSize, iconAlignment: .leading) { EPChevron() }") && nav.contains(".buttonStyle(.plain)"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theAddAChildFormIsOneGroupedCardWithAPrimaryPillAndTheSameFieldsAndSubmit() {
        let family = Self.source("FamilyScreen.swift")
        let section = Self.section(of: family, from: "private struct AddJuniorSection: View {", to: "struct PlayerProfileForm: View {")
        #expect(family.contains("case .add: \"Add your child\""))
        #expect(section.contains("VStack(alignment: .leading, spacing: 12)") && section.contains("FormBoxedDate(label: \"Birth date\", selection: $birthDate, identifier: \"family.birthDate\")"))
        for field in ["FormField(\"Junior’s name\", text: $name, contentType: .name, capitalization: .words, boxed: true)", "FormField(\"Birth year\", text: $year, keyboard: .numberPad, boxed: true)", ".accessibilityIdentifier(\"family.consent\")"] {
            #expect(section.contains(field), "\(field)")
        }
        #expect(!section.contains("FormBoxedDate") && !section.contains("GenderPicker") && !section.contains("LevelFields"), "no birth-date picker, gender, or level controls")
        #expect(section.contains("EPPrimaryButton(title: adding ? \"Adding…\" : \"Continue\", identifier: \"family.addJunior\", enabled: !adding && valid, action: add)"))
        #expect(section.contains("AddJuniorInput(name: name.trimmingCharacters(in: .whitespaces), birthYear: birthYear, guardianConsent: consent)") && section.contains(".familyAddJunior"))
        #expect(section.contains("Juniors don’t get their own login. You book, pay, and receive every message for them."))
        let control = Self.source("EPControls.swift")
        let button = Self.section(of: control, from: "struct EPPrimaryButton: View {", to: "struct EPCardDivider: View {")
        #expect(button.contains(".fill(EP.green)") && button.contains("EP.text(.primary, on: .green)") && button.contains(".disabled(!enabled)") && button.contains("EmeraldPearl.Geometry.cardRowHeight"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theDeletePageUsesTheSameGuttersAsTheSettingsCardsAndATightBodyToActionGap() {
        let settings = Self.source("SettingsScreens.swift")
        let screen = Self.section(of: settings, from: "struct DeleteAccountScreen: View {", to: "private struct DeleteAccountSection: View {")
        #expect(screen.contains("ScrollView {") && screen.contains(".padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)") && screen.contains(".padding(.top, 13)") && !screen.contains("Form {"))
        #expect(screen.contains("EPPageScreen(title: nil, header: {") && screen.contains("EPPageHeader(title: \"Delete account\"") && screen.contains(".navigationBarBackButtonHidden(true)") && screen.contains(".toolbar(.hidden, for: .navigationBar)") && !screen.contains(".navigationTitle("))
        let section = Self.section(of: settings, from: "private struct DeleteAccountSection: View {", to: "struct PublicPageEditScreen: View {")
        #expect(section.contains("VStack(alignment: .leading, spacing: 14) {") && section.contains(".foregroundStyle(EP.text(.primary, on: .white))"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func thePlainRowIconsAreInkWhileDestructiveStaysRed() {
        let control = Self.source("EPControls.swift")
        let label = Self.section(of: control, from: "struct EPRowLabel<Trailing: View>: View {", to: "extension EPRowLabel where Trailing == EmptyView {")
        #expect(label.contains("tint: role == .destructive ? EP.red : (iconStyle == .plain ? EP.iconPlain : EP.green)"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theMeRowHeightFollowsTheRowMinimumNotTheAvatarColumnAndTheAddAChildCardIsCompact() {
        let control = Self.source("EPControls.swift")
        let slot = Self.section(of: control, from: "struct EPIconSlot: View {", to: "struct EPRowLabel<Trailing: View>: View {")
        #expect(slot.contains(".frame(width: size, height: glyphSize ?? EmeraldPearl.Geometry.plainIconSize, alignment: alignment)"), "the plain slot is as tall as its glyph, so the row minimum governs")
        let heading = Self.section(of: control, from: "struct EPCardHeading: View {", to: "struct EPFormRow<Content: View>: View {")
        #expect(heading.contains("EPSectionHeading(title, tracking: EmeraldPearl.Geometry.headingTracking)") && heading.contains("first ? EmeraldPearl.Geometry.firstHeadingTop : EmeraldPearl.Geometry.headingTop") && heading.contains(".padding(.bottom, EmeraldPearl.Geometry.headingBottom)"))
        let formRow = Self.section(of: control, from: "struct EPFormRow<Content: View>: View {", to: "struct EPPrimaryButton: View {")
        #expect(formRow.contains("VStack(alignment: .leading, spacing: 8) { content }") && formRow.contains(".padding(.vertical, 8)"))
        let family = Self.source("FamilyScreen.swift")
        let section = Self.section(of: family, from: "private struct AddJuniorSection: View {", to: "struct PlayerProfileForm: View {")
        #expect(section.contains("VStack(alignment: .leading, spacing: 12) {") && !section.contains("safeAreaInset") && !section.contains("overlay(alignment: .bottom)"), "the primary action stays in the normal scroll flow")
    }
}
